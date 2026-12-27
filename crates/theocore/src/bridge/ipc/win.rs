use super::*;
use std::{
    fs::{File, OpenOptions},
    os::windows::{
        fs::OpenOptionsExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
};
use windows::{
    Win32::{
        Foundation::*,
        Security::{Authorization::*, *},
        Storage::FileSystem::*,
        System::{IO::*, Pipes::*, Threading::*},
    },
    core::{HSTRING, PWSTR},
};
pub(super) type Stream = File;
pub(super) struct Stop(OwnedHandle);
impl Stop {
    pub(super) fn new() -> Result<Self> {
        unsafe {
            let h = CreateEventW(None, true, false, None).map_err(|_| Error::Busy)?;
            Ok(Self(OwnedHandle::from_raw_handle(h.0)))
        }
    }
    fn handle(&self) -> HANDLE {
        HANDLE(self.0.as_raw_handle())
    }
    pub(super) fn signal(&self) {
        unsafe {
            let _ = SetEvent(self.handle());
        }
    }
}
fn overlapped(
    file: &File,
    stop: Option<&Stop>,
    end: Option<Instant>,
    begin: impl FnOnce(HANDLE, *mut OVERLAPPED) -> windows::core::Result<()>,
) -> Result<usize> {
    let event = Stop::new()?;
    let h = HANDLE(file.as_raw_handle());
    let mut op = OVERLAPPED {
        hEvent: event.handle(),
        ..Default::default()
    };
    let mut count = 0;
    unsafe {
        if let Err(e) = begin(h, &mut op) {
            if stop.is_some() && e.code() == ERROR_PIPE_CONNECTED.to_hresult() {
                return Ok(0);
            }
            if e.code() != ERROR_IO_PENDING.to_hresult() {
                return Err(Error::Disconnected);
            }
            let result = if let Some(stop) = stop {
                WaitForMultipleObjects(&[event.handle(), stop.handle()], false, INFINITE)
            } else {
                loop {
                    let left = end
                        .unwrap_or_else(Instant::now)
                        .saturating_duration_since(Instant::now());
                    let ms = left
                        .as_nanos()
                        .div_ceil(1_000_000)
                        .min((INFINITE - 1) as u128) as u32;
                    let result = WaitForSingleObject(event.handle(), ms);
                    if result != WAIT_TIMEOUT || end.is_none_or(|t| Instant::now() >= t) {
                        break result;
                    }
                }
            };
            if result != WAIT_OBJECT_0 {
                // 取消要求だけでは、OS がまだ op とバッファを使っている。
                let _ = CancelIoEx(h, Some(&op));
                if GetOverlappedResult(h, &op, &mut count, true).is_ok() {
                    // 取り消す前に終わっていた。
                    return Ok(count as usize);
                }
                return Err(if result == WAIT_TIMEOUT {
                    Error::Timeout
                } else {
                    Error::Disconnected
                });
            }
        }
        GetOverlappedResult(h, &op, &mut count, true).map_err(|_| Error::Disconnected)?;
    }
    Ok(count as usize)
}
pub(super) fn transfer(
    file: &mut File,
    data: &mut [u8],
    end: Instant,
    write: bool,
) -> Result<usize> {
    overlapped(file, None, Some(end), |h, op| unsafe {
        if write {
            WriteFile(h, Some(data), None, Some(op))
        } else {
            ReadFile(h, Some(data), None, Some(op))
        }
    })
}
fn sid(process: HANDLE) -> windows::core::Result<String> {
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(process, TOKEN_QUERY, &mut token)?;
        let _guard = OwnedHandle::from_raw_handle(token.0);
        let mut n = 0;
        let _ = GetTokenInformation(token, TokenUser, None, 0, &mut n);
        let mut buffer = vec![0usize; (n as usize).div_ceil(size_of::<usize>())];
        GetTokenInformation(
            token,
            TokenUser,
            Some(buffer.as_mut_ptr().cast()),
            n,
            &mut n,
        )?;
        let user = &*buffer.as_ptr().cast::<TOKEN_USER>();
        let mut text = PWSTR::null();
        ConvertSidToStringSidW(user.User.Sid, &mut text)?;
        let result = text.to_string();
        let _ = LocalFree(Some(HLOCAL(text.0.cast())));
        Ok(result?)
    }
}
pub(super) fn user() -> Result<String> {
    sid(unsafe { GetCurrentProcess() }).map_err(|_| Error::Denied)
}
fn path(name: &str) -> String {
    format!(r"\\.\pipe\theocore-{name}")
}
pub(super) fn connect(name: &str) -> Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .security_qos_flags(0x100000)
        .custom_flags(FILE_FLAG_OVERLAPPED.0)
        .open(path(name))
        .map_err(|e| match e.raw_os_error() {
            Some(2) => Error::AppRequired,
            Some(231) => Error::Busy,
            _ => Error::Denied,
        })?;
    unsafe {
        let h = HANDLE(file.as_raw_handle());
        let mut pid = 0;
        GetNamedPipeServerProcessId(h, &mut pid).map_err(|_| Error::Denied)?;
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
            .map_err(|_| Error::Denied)?;
        let _guard = OwnedHandle::from_raw_handle(process.0);
        if sid(process).map_err(|_| Error::Denied)? != user()? {
            return Err(Error::Denied);
        }
    }
    Ok(file)
}
fn create(name: &str, first: bool) -> Result<File> {
    let acl = HSTRING::from(format!("D:P(A;;GA;;;{})", user()?));
    unsafe {
        let mut sd = PSECURITY_DESCRIPTOR::default();
        ConvertStringSecurityDescriptorToSecurityDescriptorW(&acl, SDDL_REVISION_1, &mut sd, None)
            .map_err(|_| Error::Denied)?;
        let attrs = SECURITY_ATTRIBUTES {
            nLength: size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: sd.0,
            bInheritHandle: false.into(),
        };
        let mut flags = PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED;
        if first {
            flags |= FILE_FLAG_FIRST_PIPE_INSTANCE
        }
        let h = CreateNamedPipeW(
            &HSTRING::from(path(name)),
            flags,
            PIPE_REJECT_REMOTE_CLIENTS,
            64,
            65536,
            65536,
            0,
            Some(&attrs),
        );
        let _ = LocalFree(Some(HLOCAL(sd.0)));
        if h.is_invalid() {
            return Err(Error::Busy);
        }
        Ok(File::from_raw_handle(h.0))
    }
}
pub(super) struct Listener {
    file: File,
    name: String,
}
impl Listener {
    /// 受け付けを終え、すでにつながっていた相手だけを返す。
    pub(super) fn last(self) -> Option<File> {
        let stop = Stop::new().ok()?;
        stop.signal();
        overlapped(&self.file, Some(&stop), None, |h, op| unsafe {
            ConnectNamedPipe(h, Some(op))
        })
        .is_ok()
        .then_some(self.file)
    }
    pub(super) fn bind(name: &str) -> Result<Self> {
        Ok(Self {
            file: create(name, true)?,
            name: name.into(),
        })
    }
    pub(super) fn accept(&mut self, stop: &Stop) -> Option<File> {
        loop {
            if unsafe { WaitForSingleObject(stop.handle(), 0) } != WAIT_TIMEOUT {
                return None;
            }
            let connected = overlapped(&self.file, Some(stop), None, |h, op| unsafe {
                ConnectNamedPipe(h, Some(op))
            });
            if connected.is_ok() {
                let next = create(&self.name, false).ok()?;
                return Some(std::mem::replace(&mut self.file, next));
            }
            if unsafe { WaitForSingleObject(stop.handle(), 0) } != WAIT_TIMEOUT {
                return None;
            }
            unsafe {
                DisconnectNamedPipe(HANDLE(self.file.as_raw_handle())).ok()?;
            }
        }
    }
}

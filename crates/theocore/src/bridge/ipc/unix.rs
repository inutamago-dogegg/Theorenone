use super::*;
use std::{
    fs::{self, File},
    io::{Read, Write},
    os::{
        fd::AsRawFd,
        unix::{
            fs::{DirBuilderExt, MetadataExt},
            net::{UnixListener, UnixStream},
        },
    },
};
pub(super) type Stream = UnixStream;
#[repr(C)]
struct PollFd {
    fd: i32,
    events: i16,
    returned: i16,
}
#[cfg(any(target_os = "linux", target_os = "android"))]
type Count = usize;
#[cfg(not(any(target_os = "linux", target_os = "android")))]
type Count = u32;
unsafe extern "C" {
    fn poll(fds: *mut PollFd, count: Count, timeout: i32) -> i32;
}
fn wait(fd: i32, events: i16, stop: i32, end: Option<Instant>) -> Result<()> {
    let mut fds = [
        PollFd {
            fd,
            events,
            returned: 0,
        },
        PollFd {
            fd: stop,
            events: 1,
            returned: 0,
        },
    ];
    loop {
        let ms = if let Some(end) = end {
            let left = end
                .checked_duration_since(Instant::now())
                .ok_or(Error::Timeout)?;
            left.as_nanos().div_ceil(1_000_000).min(i32::MAX as u128) as i32
        } else {
            -1
        };
        match unsafe { poll(fds.as_mut_ptr(), 2, ms) } {
            -1 if io::Error::last_os_error().kind() == io::ErrorKind::Interrupted => continue,
            -1 => return Err(Error::Disconnected),
            0 => continue,
            _ if fds[1].returned != 0 => return Err(Error::Disconnected),
            _ => return Ok(()),
        }
    }
}
pub(super) fn transfer(
    s: &mut Stream,
    data: &mut [u8],
    end: Instant,
    write: bool,
) -> Result<usize> {
    loop {
        let result = if write { s.write(data) } else { s.read(data) };
        match result {
            Ok(n) => return Ok(n),
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                wait(s.as_raw_fd(), if write { 4 } else { 1 }, -1, Some(end))?
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted && Instant::now() < end => continue,
            Err(_) => return Err(Error::Disconnected),
        }
    }
}
pub(super) struct Stop(UnixStream, UnixStream);
impl Stop {
    pub(super) fn new() -> Result<Self> {
        UnixStream::pair()
            .map(|(a, b)| Self(a, b))
            .map_err(|_| Error::Busy)
    }
    pub(super) fn signal(&self) {
        let _ = self.0.shutdown(std::net::Shutdown::Write);
    }
}
unsafe extern "C" {
    fn geteuid() -> u32;
}
pub(super) fn user() -> Result<String> {
    Ok(unsafe { geteuid() }.to_string())
}
fn location(name: &str) -> Result<PathBuf> {
    let dir = PathBuf::from(format!("/tmp/theocore-{}", user()?));
    if let Err(e) = fs::DirBuilder::new().mode(0o700).create(&dir)
        && e.kind() != io::ErrorKind::AlreadyExists
    {
        return Err(Error::Denied);
    }
    let m = dir.symlink_metadata().map_err(|_| Error::Denied)?;
    if !m.is_dir() || m.uid() != unsafe { geteuid() } || m.mode() & 0o077 != 0 {
        return Err(Error::Denied);
    }
    Ok(dir.join(name))
}
#[cfg(any(target_os = "linux", target_os = "android"))]
fn same(s: &Stream) -> bool {
    unsafe extern "C" {
        fn getsockopt(fd: i32, level: i32, opt: i32, data: *mut [u32; 3], len: *mut u32) -> i32;
    }
    let mut cred = [0; 3];
    let mut len = 12;
    unsafe {
        getsockopt(s.as_raw_fd(), 1, 17, &mut cred, &mut len) == 0
            && len == 12
            && cred[1] == geteuid()
    }
}
#[cfg(not(any(target_os = "linux", target_os = "android")))]
fn same(s: &Stream) -> bool {
    unsafe extern "C" {
        fn getpeereid(fd: i32, uid: *mut u32, gid: *mut u32) -> i32;
    }
    let (mut uid, mut gid) = (0, 0);
    unsafe { getpeereid(s.as_raw_fd(), &mut uid, &mut gid) == 0 && uid == geteuid() }
}
fn verify(s: Stream) -> Result<Stream> {
    if !same(&s) {
        return Err(Error::Denied);
    }
    s.set_nonblocking(true).map_err(|_| Error::Disconnected)?;
    Ok(s)
}
pub(super) fn connect(name: &str) -> Result<Stream> {
    let path = location(name)?;
    if !path.try_exists().map_err(|_| Error::Busy)? {
        return Err(Error::AppRequired);
    }
    let (tx, rx) = mpsc::channel();
    thread::Builder::new()
        .spawn(move || {
            let _ = tx.send(Stream::connect(path));
        })
        .map_err(|_| Error::Busy)?;
    verify(
        rx.recv_timeout(WAIT)
            .map_err(|_| Error::Timeout)?
            .map_err(|e| match e.kind() {
                io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused => Error::AppRequired,
                _ => Error::Busy,
            })?,
    )
}
pub(super) struct Listener {
    socket: UnixListener,
    path: PathBuf,
    lock: File,
}
impl Listener {
    /// 受け付けを終え、すでにつながっていた相手だけを返す。
    pub(super) fn last(self) -> Vec<Stream> {
        let _ = fs::remove_file(&self.path);
        std::iter::from_fn(|| {
            loop {
                match self.socket.accept() {
                    Ok((s, _)) => {
                        if let Ok(s) = verify(s) {
                            return Some(s);
                        }
                    }
                    Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
                    Err(_) => return None,
                }
            }
        })
        .collect()
    }
    pub(super) fn bind(name: &str) -> Result<Self> {
        let path = location(name)?;
        let lock = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(path.with_extension("lock"))
            .map_err(|_| Error::Denied)?;
        lock.try_lock().map_err(|_| Error::Busy)?;
        if path.exists() {
            fs::remove_file(&path).map_err(|_| Error::Denied)?
        }
        let socket = UnixListener::bind(&path).map_err(|_| Error::Busy)?;
        socket
            .set_nonblocking(true)
            .map_err(|_| Error::Disconnected)?;
        Ok(Self { socket, path, lock })
    }
    pub(super) fn accept(&mut self, stop: &Stop) -> Option<Stream> {
        loop {
            wait(self.socket.as_raw_fd(), 1, stop.1.as_raw_fd(), None).ok()?;
            match self.socket.accept() {
                Ok((s, _)) => {
                    if let Ok(s) = verify(s) {
                        return Some(s);
                    }
                }
                Err(e)
                    if matches!(
                        e.kind(),
                        io::ErrorKind::Interrupted | io::ErrorKind::WouldBlock
                    ) =>
                {
                    continue;
                }
                Err(_) => return None,
            }
        }
    }
}
impl Drop for Listener {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
        // 起動の途中の子が同じ錠を写し持つことがあるので、閉じるだけに任せない。
        let _ = self.lock.unlock();
    }
}

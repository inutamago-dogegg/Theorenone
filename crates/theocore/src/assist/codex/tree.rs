//! 確認用の起動も含め、子孫をまとめて終了する。
#[cfg(unix)]
use std::process::Child;
use std::{
    io,
    path::Path,
    process::{Command, Stdio},
};
#[cfg(windows)]
use win::Child;
pub(super) struct Tree {
    pub(super) child: Child,
    #[cfg(windows)]
    _job: std::os::windows::io::OwnedHandle,
}
impl Tree {
    pub(super) fn spawn(bin: &std::ffi::OsStr, args: &[String], dir: &Path) -> io::Result<Self> {
        #[cfg(windows)]
        let mut cmd = Command::new(bin);
        #[cfg(unix)]
        let mut cmd = {
            use std::os::unix::process::CommandExt;
            // exec 後も監視役を同じプロセスグループに残す。
            let mut c = Command::new("/bin/sh");
            c.process_group(0).arg("-c").arg(r#"owner=$1; shift; group=$$
 (while kill -0 "$owner" 2>/dev/null; do sleep 1; done; kill -KILL -"$group") </dev/null >/dev/null 2>&1 &
 exec "$@""#).arg("worker").arg(std::process::id().to_string()).arg(bin);
            c
        };
        // 作業先を変えても、親の利用者名と作業場所は環境に残る。
        for key in ["USERNAME", "USER", "LOGNAME", "PWD", "OLDPWD", "INIT_CWD"] {
            cmd.env_remove(key);
        }
        #[cfg(test)]
        if std::env::var("TEST_JOB_STAGE").as_deref() == Ok("owner") {
            cmd.env("TEST_JOB_STAGE", "child");
        }
        #[cfg(test)]
        let fake;
        #[cfg(test)]
        let args = if dir.join("test-transport").exists() {
            cmd.env("THEO_FAKE_ARGS", serde_json::to_string(args).unwrap());
            fake = ["--exact", "assist::codex::tests::fake", "--nocapture"].map(String::from);
            &fake[..]
        } else {
            args
        };
        cmd.args(args)
            .current_dir(dir)
            .env_remove("CODEX_THREAD_ID")
            .env_remove("CODEX_INTERNAL_ORIGINATOR_OVERRIDE")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        return win::spawn(cmd);
        #[cfg(unix)]
        Ok(Self {
            child: cmd.spawn()?,
        })
    }
    pub(super) fn stop(&mut self) {
        #[cfg(unix)]
        // SAFETY: process_group(0) created a new group led by this child.
        unsafe {
            unsafe extern "C" {
                fn kill(pid: i32, signal: i32) -> i32;
            }
            kill(-(self.child.id() as i32), 9);
        }
        #[cfg(windows)]
        {
            let _ = self.child.kill();
        }
        let _ = self.child.wait();
    }
}
impl Drop for Tree {
    fn drop(&mut self) {
        self.stop()
    }
}
#[cfg(windows)]
mod win {
    use super::{Command, Path, Tree, io};
    use std::{
        ffi::OsStr,
        fs::File,
        mem::{size_of, size_of_val},
        os::windows::{
            ffi::OsStrExt,
            io::{AsRawHandle, FromRawHandle, OwnedHandle},
            process::ExitStatusExt,
        },
        process::ExitStatus,
    };
    use windows::{
        Win32::{
            Foundation::{
                HANDLE, HANDLE_FLAG_INHERIT, SetHandleInformation, WAIT_OBJECT_0, WAIT_TIMEOUT,
            },
            Globalization::{CSTR_EQUAL, CSTR_LESS_THAN, CompareStringOrdinal},
            System::{JobObjects::*, Pipes::CreatePipe, Threading::*},
        },
        core::{PCWSTR, PWSTR},
    };

    fn os_error(error: windows::core::Error) -> io::Error {
        io::Error::from_raw_os_error(error.code().0 & 0xffff)
    }

    /// ジョブに所属する子と親側の標準入出力。
    pub(in super::super) struct Child {
        pub(in super::super) stdin: Option<File>,
        pub(in super::super) stdout: Option<File>,
        pub(in super::super) stderr: Option<File>,
        process: OwnedHandle,
        #[cfg(test)]
        id: u32,
    }

    impl Child {
        /// 子のプロセス番号を返す。
        #[cfg(test)]
        pub(in super::super) fn id(&self) -> u32 {
            self.id
        }

        fn status(&self, timeout: u32) -> io::Result<Option<ExitStatus>> {
            let process = HANDLE(self.process.as_raw_handle());
            // 終了コード259も有効なので、先にプロセスの終了を確かめる。
            match unsafe { WaitForSingleObject(process, timeout) } {
                WAIT_TIMEOUT => Ok(None),
                WAIT_OBJECT_0 => {
                    let mut code = 0;
                    unsafe { GetExitCodeProcess(process, &mut code) }.map_err(os_error)?;
                    Ok(Some(ExitStatus::from_raw(code)))
                }
                _ => Err(io::Error::last_os_error()),
            }
        }

        /// 待たずに終了を調べる。
        pub(in super::super) fn try_wait(&mut self) -> io::Result<Option<ExitStatus>> {
            self.status(0)
        }

        /// 標準入力を閉じて終了を待つ。
        pub(in super::super) fn wait(&mut self) -> io::Result<ExitStatus> {
            drop(self.stdin.take());
            self.status(INFINITE)?
                .ok_or_else(|| io::ErrorKind::TimedOut.into())
        }

        /// 子を終了させる。
        pub(in super::super) fn kill(&mut self) -> io::Result<()> {
            unsafe { TerminateProcess(HANDLE(self.process.as_raw_handle()), 1) }.or_else(|e| {
                match self.try_wait() {
                    Ok(Some(_)) => Ok(()),
                    _ => Err(os_error(e)),
                }
            })
        }
    }

    fn wide(value: &OsStr) -> io::Result<Vec<u16>> {
        let units: Vec<_> = value.encode_wide().collect();
        if units.contains(&0) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        Ok(units)
    }

    fn terminated(value: &OsStr) -> io::Result<Vec<u16>> {
        let mut units = wide(value)?;
        units.push(0);
        Ok(units)
    }

    fn command_line(cmd: &Command) -> io::Result<Vec<u16>> {
        const QUOTE: u16 = b'"' as u16;
        const SLASH: u16 = b'\\' as u16;
        let mut line = vec![QUOTE];
        line.extend(wide(cmd.get_program())?);
        line.push(QUOTE);
        for arg in cmd.get_args() {
            let arg = wide(arg)?;
            let quoted = arg.is_empty() || arg.iter().any(|&c| matches!(c, 9 | 32));
            line.push(32);
            if quoted {
                line.push(QUOTE);
            }
            let mut slashes = 0;
            for c in arg {
                if c == QUOTE {
                    line.extend(std::iter::repeat_n(SLASH, slashes + 1));
                }
                line.push(c);
                slashes = if c == SLASH { slashes + 1 } else { 0 };
            }
            if quoted {
                line.extend(std::iter::repeat_n(SLASH, slashes));
                line.push(QUOTE);
            }
        }
        line.push(0);
        Ok(line)
    }

    fn environment(cmd: &Command) -> io::Result<Vec<u16>> {
        let mut vars = Vec::new();
        for (key, value) in std::env::vars_os() {
            vars.push((wide(&key)?, wide(&value)?));
        }
        for (key, value) in cmd.get_envs() {
            let key = wide(key)?;
            if key.is_empty() || key[1..].contains(&(b'=' as u16)) {
                return Err(io::ErrorKind::InvalidInput.into());
            }
            vars.retain(
                |(name, _)| unsafe { CompareStringOrdinal(name, &key, true) } != CSTR_EQUAL,
            );
            if let Some(value) = value {
                vars.push((key, wide(value)?));
            }
        }
        vars.sort_by(
            |a, b| match unsafe { CompareStringOrdinal(&a.0, &b.0, true) } {
                CSTR_LESS_THAN => std::cmp::Ordering::Less,
                CSTR_EQUAL => std::cmp::Ordering::Equal,
                _ => std::cmp::Ordering::Greater,
            },
        );
        let mut block = Vec::new();
        for (name, value) in vars {
            block.extend(name);
            block.push(b'=' as u16);
            block.extend(value);
            block.push(0);
        }
        if block.is_empty() {
            block.push(0);
        }
        block.push(0);
        Ok(block)
    }

    fn pipe() -> io::Result<(File, File)> {
        let (mut read, mut write) = (HANDLE::default(), HANDLE::default());
        unsafe {
            CreatePipe(&mut read, &mut write, None, 0).map_err(os_error)?;
            Ok((
                File::from_raw_handle(read.0),
                File::from_raw_handle(write.0),
            ))
        }
    }

    struct Attributes(LPPROC_THREAD_ATTRIBUTE_LIST);
    impl Drop for Attributes {
        fn drop(&mut self) {
            unsafe { DeleteProcThreadAttributeList(self.0) }
        }
    }

    /// 作成時にジョブと継承先を指定して起動する。
    pub(super) fn spawn(cmd: Command) -> io::Result<Tree> {
        let path = Path::new(cmd.get_program());
        if !path.is_absolute()
            || !path
                .extension()
                .is_some_and(|ext| ext.as_encoded_bytes().eq_ignore_ascii_case(b"exe"))
        {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let program = terminated(cmd.get_program())?;
        let mut line = command_line(&cmd)?;
        let dir = cmd
            .get_current_dir()
            .map(|p| terminated(p.as_os_str()))
            .transpose()?;
        let env = environment(&cmd)?;
        let job = unsafe {
            OwnedHandle::from_raw_handle(CreateJobObjectW(None, None).map_err(os_error)?.0)
        };
        let jobs = [HANDLE(job.as_raw_handle())];
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        unsafe {
            SetInformationJobObject(
                jobs[0],
                JobObjectExtendedLimitInformation,
                std::ptr::from_ref(&info).cast(),
                size_of_val(&info) as u32,
            )
            .map_err(os_error)?;
        }
        let (input, stdin) = pipe()?;
        let (stdout, output) = pipe()?;
        let (stderr, error) = pipe()?;
        let handles = [&input, &output, &error].map(|file| HANDLE(file.as_raw_handle()));
        let mut pi = PROCESS_INFORMATION::default();
        unsafe {
            let mut bytes = 0;
            let query = InitializeProcThreadAttributeList(None, 2, None, &mut bytes);
            if bytes == 0 {
                query.map_err(os_error)?;
                return Err(io::ErrorKind::InvalidData.into());
            }
            // 属性の削除まで、整列した領域と両方の配列を保持する。
            let mut storage = vec![0usize; bytes.div_ceil(size_of::<usize>())];
            let list = LPPROC_THREAD_ATTRIBUTE_LIST(storage.as_mut_ptr().cast());
            InitializeProcThreadAttributeList(Some(list), 2, None, &mut bytes).map_err(os_error)?;
            let _attributes = Attributes(list);
            for (key, values) in [
                (PROC_THREAD_ATTRIBUTE_JOB_LIST, jobs.as_slice()),
                (PROC_THREAD_ATTRIBUTE_HANDLE_LIST, handles.as_slice()),
            ] {
                UpdateProcThreadAttribute(
                    list,
                    0,
                    key as usize,
                    Some(values.as_ptr().cast()),
                    size_of_val(values),
                    None,
                    None,
                )
                .map_err(os_error)?;
            }
            let startup = STARTUPINFOEXW {
                StartupInfo: STARTUPINFOW {
                    cb: size_of::<STARTUPINFOEXW>() as u32,
                    dwFlags: STARTF_USESTDHANDLES,
                    hStdInput: handles[0],
                    hStdOutput: handles[1],
                    hStdError: handles[2],
                    ..Default::default()
                },
                lpAttributeList: list,
            };
            for handle in handles {
                SetHandleInformation(handle, HANDLE_FLAG_INHERIT.0, HANDLE_FLAG_INHERIT)
                    .map_err(os_error)?;
            }
            CreateProcessW(
                PCWSTR(program.as_ptr()),
                Some(PWSTR(line.as_mut_ptr())),
                None,
                None,
                true,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW | CREATE_UNICODE_ENVIRONMENT,
                Some(env.as_ptr().cast()),
                dir.as_ref().map_or(PCWSTR::null(), |d| PCWSTR(d.as_ptr())),
                std::ptr::from_ref(&startup).cast(),
                &mut pi,
            )
            .map_err(os_error)?;
            drop((input, output, error));
            drop(OwnedHandle::from_raw_handle(pi.hThread.0));
        }
        Ok(Tree {
            child: Child {
                stdin: Some(stdin),
                stdout: Some(stdout),
                stderr: Some(stderr),
                process: unsafe { OwnedHandle::from_raw_handle(pi.hProcess.0) },
                #[cfg(test)]
                id: pi.dwProcessId,
            },
            _job: job,
        })
    }
}

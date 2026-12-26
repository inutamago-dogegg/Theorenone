use std::{
    env, fs,
    io::{Read, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

static RUNNING: Mutex<()> = Mutex::new(());
static STOP: AtomicBool = AtomicBool::new(false);
static CLOSED: AtomicBool = AtomicBool::new(false);

pub fn shutdown() {
    CLOSED.store(true, Ordering::SeqCst);
    drop(RUNNING.lock());
}

fn fake() -> bool {
    env::var("THEORENONE_TEST_CODEX").as_deref() == Ok("1")
        && env::args().any(|s| s == "--headless")
}
fn command() -> Result<Command, String> {
    if fake() {
        let mut cmd = crate::worker_command("node");
        cmd.arg(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fake-codex.cjs"));
        return Ok(cmd);
    }
    let exe = if cfg!(windows) { "codex.exe" } else { "codex" };
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default()).collect();
    if let Some(home) = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        for sub in [
            ".local/bin",
            ".npm-global/bin",
            "AppData/Local/Programs/OpenAI/Codex/bin",
            "AppData/Local/Microsoft/WindowsApps",
        ] {
            dirs.push(PathBuf::from(&home).join(sub));
        }
    }
    #[cfg(unix)]
    dirs.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/Applications/Codex.app/Contents/Resources",
        ]
        .map(PathBuf::from),
    );
    for dir in dirs.into_iter().filter(|d| d.is_absolute()) {
        let path = dir.join(exe);
        if path.is_file() {
            return Ok(crate::worker_command(path));
        }
        #[cfg(windows)]
        for arch in ["x86_64", "aarch64"] {
            let triple = format!("{arch}-pc-windows-msvc");
            for prefix in [
                "",
                "node_modules/@openai/codex-win32-x64/",
                "node_modules/@openai/codex-win32-arm64/",
            ] {
                let path = dir.join(format!(
                    "node_modules/@openai/codex/{prefix}vendor/{triple}/codex/codex.exe"
                ));
                if path.is_file() {
                    return Ok(crate::worker_command(path));
                }
            }
        }
    }
    Err("missing".into())
}

#[cfg(windows)]
struct Tree(windows::Win32::Foundation::HANDLE);
#[cfg(windows)]
impl Tree {
    fn attach(child: &Child) -> Result<Self, String> {
        use std::os::windows::io::AsRawHandle;
        use windows::Win32::{Foundation::HANDLE, System::JobObjects::*};
        unsafe {
            let job = Self(CreateJobObjectW(None, None).map_err(|_| "launch")?);
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(
                job.0,
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                std::mem::size_of_val(&limits) as u32,
            )
            .map_err(|_| "launch")?;
            AssignProcessToJobObject(job.0, HANDLE(child.as_raw_handle())).map_err(|_| "launch")?;
            Ok(job)
        }
    }
}
#[cfg(windows)]
impl Drop for Tree {
    fn drop(&mut self) {
        unsafe {
            let _ = windows::Win32::Foundation::CloseHandle(self.0);
        }
    }
}
#[cfg(unix)]
struct Tree(i32);
#[cfg(unix)]
impl Tree {
    fn attach(child: &Child) -> Result<Self, String> {
        Ok(Self(child.id() as i32))
    }
}
#[cfg(unix)]
impl Drop for Tree {
    fn drop(&mut self) {
        unsafe extern "C" {
            fn kill(pid: i32, sig: i32) -> i32;
        }
        unsafe {
            kill(-self.0, 9);
        }
    }
}

fn drain(mut pipe: impl Read + Send + 'static) -> thread::JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = pipe.by_ref().take(2_000_000).read_to_end(&mut bytes);
        let _ = std::io::copy(&mut pipe, &mut std::io::sink());
        bytes
    })
}
fn run(data: &[u8], work: &PathBuf) -> Result<Vec<u8>, String> {
    let mut cmd = command()?;
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd
        .current_dir(work)
        .args([
            "exec",
            "--sandbox",
            "read-only",
            "--ephemeral",
            "--skip-git-repo-check",
            "--color",
            "never",
            "-",
        ])
        .env_remove("THEORENONE_SESSION")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "launch")?;
    let tree = Tree::attach(&child).inspect_err(|_| {
        let _ = child.kill();
        let _ = child.wait();
    })?;
    let mut input = child.stdin.take().unwrap();
    let bytes = data.to_vec();
    let writer = thread::spawn(move || input.write_all(&bytes));
    let out = drain(child.stdout.take().unwrap());
    let err = drain(child.stderr.take().unwrap());
    let start = Instant::now();
    let limit = Duration::from_secs(if fake() { 3 } else { 180 });
    let result = loop {
        if STOP.load(Ordering::SeqCst) || CLOSED.load(Ordering::SeqCst) {
            break Err("cancel");
        }
        if start.elapsed() > limit {
            break Err("timeout");
        }
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status.success()),
            Ok(None) => thread::sleep(Duration::from_millis(50)),
            Err(_) => break Err("launch"),
        }
    };
    drop(tree);
    let _ = child.wait();
    let _ = writer.join();
    let output = out.join().unwrap_or_default();
    let errors = err.join().unwrap_or_default();
    if result? {
        return Ok(output);
    }
    let message = String::from_utf8_lossy(&errors).to_lowercase();
    for (code, terms) in [
        (
            "limit",
            &["usage limit", "rate limit", "quota", "429", "usage_limit"][..],
        ),
        (
            "login",
            &[
                "login",
                "log in",
                "sign in",
                "401",
                "unauthorized",
                "authentication",
                "not logged",
            ][..],
        ),
    ] {
        if terms.iter().any(|s| message.contains(s)) {
            return Err(code.into());
        }
    }
    Err("network".into())
}

pub fn handle(action: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    match action {
        "cancel" => {
            STOP.store(true, Ordering::SeqCst);
            Ok(vec![])
        }
        "test" if fake() => Ok(b"fake".to_vec()),
        "ask" => {
            let _lock = RUNNING.try_lock().map_err(|_| "busy")?;
            STOP.store(false, Ordering::SeqCst);
            if CLOSED.load(Ordering::SeqCst) {
                return Err("cancel".into());
            }
            let work = env::temp_dir().join(format!("theorenone-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&work).map_err(|_| "launch")?;
            let result = run(data, &work);
            let _ = fs::remove_dir_all(work);
            result
        }
        _ => Err("invalid".into()),
    }
}

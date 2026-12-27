use crate::desktop;
#[cfg(target_os = "macos")]
use crate::worker_command;
use std::{
    fs,
    io::{Read, Write},
    net::TcpStream,
    path::PathBuf,
    thread,
    time::Duration,
};
use tiny_http::Server;

const DEFAULT: u16 = 17846;
fn port(headless: bool, value: Option<String>) -> Option<u16> {
    if headless && let Some(value) = value {
        return value.parse().ok().filter(|p| *p != 0);
    }
    Some(DEFAULT)
}

fn retry<T, E>(mut attempt: impl FnMut() -> Result<T, E>, mut pause: impl FnMut()) -> Result<T, E> {
    for _ in 0..12 {
        if let Ok(value) = attempt() {
            return Ok(value);
        }
        pause();
    }
    attempt()
}

pub fn open(headless: bool) -> Option<(Server, String)> {
    let Some(port) = port(headless, std::env::var("THEORENONE_PORT").ok()) else {
        eprintln!("THEORENONE_PORTの値を確認してください");
        std::process::exit(1)
    };
    let host = format!("127.0.0.1:{port}");
    if headless {
        let server = Server::http(&host).unwrap_or_else(|e| {
            eprintln!("{host}: {e}");
            std::process::exit(1)
        });
        if port == DEFAULT {
            register();
        }
        return Some((server, host));
    }
    loop {
        let error = match retry(
            || {
                if desktop::activate() {
                    Ok(None)
                } else {
                    Server::http(&host).map(Some)
                }
            },
            || thread::sleep(Duration::from_millis(250)),
        ) {
            Ok(server) => return server.map(|s| (s, host)),
            Err(error) => error,
        };
        let owner = owner(port);
        if desktop::activate() {
            return None;
        }
        let previous = owner.as_ref().and_then(|o| verified(o, port));
        let text = if previous.is_some() {
            "前のTheorenoneがまだ終了していません。少し待って「もう一度試す」を押してください。".into()
        } else if let Some(o) = &owner {
            format!(
                "ほかのアプリ『{}』が、Theorenoneの使う場所を使っています。そのアプリを閉じて、もう一度試してください。",
                o.name
            )
        } else {
            "Theorenoneの使う場所がふさがっています。使っているアプリの名前を確認できませんでした。ほかのアプリを閉じて、もう一度試してください。".into()
        };
        match desktop::conflict(&text, &format!("{host}\n{error}"), previous.is_some()) {
            Action::Close => return None,
            Action::Retry => continue,
            Action::Finish => {
                if desktop::activate() {
                    return None;
                }
                if let Some(id) = previous
                    && let Some(now) = self::owner(port)
                    && verified(&now, port) == Some(id)
                {
                    let _ = fs::write(folder().join(format!("finish-{id}")), []);
                }
            }
        }
    }
}
pub enum Action {
    Retry,
    Finish,
    Close,
}

pub fn watch_parent() {
    if std::env::var_os("THEORENONE_TEST_DIR").is_some() {
        thread::spawn(|| {
            let _ = std::io::stdin().read_exact(&mut [0]);
            crate::codex::shutdown();
            crate::takes::shutdown();
            std::process::exit(0)
        });
    }
}

fn folder() -> PathBuf {
    crate::library::root().parent().unwrap().to_owned()
}
// Only a windowless server registers. It consumes its own unique request;
// even a recycled PID can never direct an OS kill at another process.
static HEADLESS: std::sync::OnceLock<uuid::Uuid> = std::sync::OnceLock::new();
pub fn health() -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    let mut response = tiny_http::Response::from_string("Theorenone").with_header(
        tiny_http::Header::from_bytes("X-Theorenone-Pid", std::process::id().to_string()).unwrap(),
    );
    if let Some(id) = HEADLESS.get() {
        response.add_header(
            tiny_http::Header::from_bytes("X-Theorenone-Headless", id.to_string()).unwrap(),
        );
    }
    response
}
fn register() {
    let dir = folder();
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    let id = *HEADLESS.get_or_init(uuid::Uuid::new_v4);
    thread::spawn(move || {
        let request = dir.join(format!("finish-{id}"));
        loop {
            thread::sleep(Duration::from_millis(150));
            if fs::remove_file(&request).is_ok() {
                crate::codex::shutdown();
                crate::takes::shutdown();
                std::process::exit(0)
            }
        }
    });
}
struct Owner {
    pid: u32,
    name: String,
    exe: Option<PathBuf>,
}
fn verified(o: &Owner, port: u16) -> Option<uuid::Uuid> {
    if o.exe.as_ref()?.canonicalize().ok()? != std::env::current_exe().ok()?.canonicalize().ok()? {
        return None;
    }
    healthy(port, o.pid)
}
fn healthy(port: u16, pid: u32) -> Option<uuid::Uuid> {
    let timeout = Duration::from_millis(600);
    let Ok(mut s) = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), timeout) else {
        return None;
    };
    let mut reply = String::new();
    let ok = s.set_read_timeout(Some(timeout)).is_ok()
        && s.set_write_timeout(Some(timeout)).is_ok()
        && write!(
            s,
            "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
        )
        .is_ok()
        && s.take(4096).read_to_string(&mut reply).is_ok();
    if !ok {
        return None;
    }
    headless_reply(&reply, pid)
}
fn headless_reply(reply: &str, pid: u32) -> Option<uuid::Uuid> {
    let (headers, body) = reply.split_once("\r\n\r\n")?;
    if !headers.starts_with("HTTP/1.1 200 ") || body != "Theorenone" {
        return None;
    }
    let field = |name: &str| {
        headers
            .lines()
            .filter_map(|s| s.split_once(':'))
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.trim())
    };
    if field("X-Theorenone-Pid")?.parse::<u32>().ok()? != pid {
        return None;
    }
    field("X-Theorenone-Headless")?.parse().ok()
}

#[cfg(windows)]
fn owner(port: u16) -> Option<Owner> {
    use windows::{
        Win32::{
            Foundation::CloseHandle, NetworkManagement::IpHelper::*, Networking::WinSock::AF_INET,
            System::Threading::*,
        },
        core::PWSTR,
    };
    // The table starts with a DWORD count, followed by DWORD-aligned rows.
    let mut bytes = 0;
    let query = |ptr, size: &mut u32| unsafe {
        GetExtendedTcpTable(
            ptr,
            size,
            false,
            AF_INET.0.into(),
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        )
    };
    query(None, &mut bytes);
    let mut data = vec![0u32; (bytes as usize).div_ceil(4)];
    if query(Some(data.as_mut_ptr().cast()), &mut bytes) != 0 {
        return None;
    }
    let pid = data[1..]
        .as_chunks::<{ size_of::<MIB_TCPROW_OWNER_PID>() / 4 }>()
        .0
        .iter()
        .take(data[0] as usize)
        .map(|row| unsafe { row.as_ptr().cast::<MIB_TCPROW_OWNER_PID>().read() })
        .find(|row| {
            u16::from_be(row.dwLocalPort as u16) == port
                && matches!(row.dwLocalAddr.to_ne_bytes(), [127, 0, 0, 1] | [0, 0, 0, 0])
        })?
        .dwOwningPid;
    let mut buf = vec![0u16; 32768];
    let mut len = buf.len() as u32;
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let result = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_FORMAT(0),
            PWSTR(buf.as_mut_ptr()),
            &mut len,
        );
        let _ = CloseHandle(process);
        result.ok()?;
    }
    let exe = PathBuf::from(String::from_utf16(&buf[..len as usize]).ok()?);
    Some(Owner {
        pid,
        name: exe.file_stem()?.to_string_lossy().into_owned(),
        exe: Some(exe),
    })
}

#[cfg(target_os = "linux")]
fn owner(port: u16) -> Option<Owner> {
    let table = fs::read_to_string("/proc/net/tcp").ok()?;
    let inode = table.lines().find_map(|line| {
        let mut cols = line.split_whitespace();
        let (ip, p) = cols.nth(1)?.split_once(':')?;
        if !matches!(ip, "0100007F" | "00000000")
            || u16::from_str_radix(p, 16).ok()? != port
            || cols.nth(1)? != "0A"
        {
            return None;
        }
        cols.nth(5)
    })?;
    let socket = PathBuf::from(format!("socket:[{inode}]"));
    for proc in fs::read_dir("/proc").ok()?.flatten() {
        let Ok(pid) = proc.file_name().to_string_lossy().parse::<u32>() else {
            continue;
        };
        let Ok(fds) = fs::read_dir(proc.path().join("fd")) else {
            continue;
        };
        if fds
            .flatten()
            .any(|fd| fs::read_link(fd.path()).as_ref().ok() == Some(&socket))
        {
            let name = fs::read_to_string(proc.path().join("comm"))
                .ok()?
                .trim()
                .to_owned();
            let exe = fs::read_link(proc.path().join("exe")).ok();
            return Some(Owner { pid, name, exe });
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn owner(port: u16) -> Option<Owner> {
    let out = worker_command("/usr/sbin/lsof")
        .args([
            "-nP",
            "-a",
            &format!("-iTCP:{port}"),
            "-sTCP:LISTEN",
            "-Fpcn",
        ])
        .output()
        .ok()?;
    let lines = String::from_utf8(out.stdout).ok()?;
    for entry in lines.split_terminator("\np") {
        if !entry
            .lines()
            .any(|s| s.starts_with("n127.0.0.1:") || s.starts_with("n*:"))
        {
            continue;
        }
        let pid = entry.lines().next()?.trim_start_matches('p');
        let name = entry.lines().find_map(|s| s.strip_prefix('c'))?.to_owned();
        let pid = pid.parse::<u32>().ok()?;
        // lsof also lists mapped libraries as txt. Ask the kernel for the executable.
        use std::os::unix::ffi::OsStrExt;
        #[link(name = "proc")]
        unsafe extern "C" {
            fn proc_pidpath(pid: i32, buffer: *mut u8, size: u32) -> i32;
        }
        let mut path = [0u8; 4096];
        let size = unsafe { proc_pidpath(pid as i32, path.as_mut_ptr(), path.len() as u32) };
        let exe =
            (size > 0).then(|| PathBuf::from(std::ffi::OsStr::from_bytes(&path[..size as usize])));
        return Some(Owner { pid, name, exe });
    }
    None
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn listener_identity() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let o = owner(listener.local_addr().unwrap().port()).unwrap();
        assert_eq!(o.pid, std::process::id());
        assert_eq!(
            o.exe.unwrap().canonicalize().unwrap(),
            std::env::current_exe().unwrap().canonicalize().unwrap()
        );
        assert!(!o.name.is_empty());
    }
    #[test]
    fn only_headless_can_finish() {
        let id = uuid::Uuid::new_v4();
        let base = "HTTP/1.1 200 OK\r\nX-Theorenone-Pid: 45\r\n";
        let reply = format!("{base}X-Theorenone-Headless: {id}\r\n\r\nTheorenone");
        assert_eq!(headless_reply(&reply, 45), Some(id));
        assert_eq!(headless_reply(&reply, 46), None);
        assert_eq!(headless_reply(&format!("{base}\r\nTheorenone"), 45), None);
        assert_eq!(headless_reply(&reply.replace("200", "403"), 45), None);
    }
    #[test]
    fn verify_live_headless() {
        let server = Server::http(("127.0.0.1", 0)).unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let id = uuid::Uuid::new_v4();
        let o = Owner {
            pid: std::process::id(),
            name: "test".into(),
            exe: std::env::current_exe().ok(),
        };
        let task = thread::spawn(move || {
            let req = server
                .recv_timeout(Duration::from_secs(5))
                .unwrap()
                .unwrap();
            assert_eq!(req.url(), "/health");
            let response = health().with_header(
                tiny_http::Header::from_bytes("X-Theorenone-Headless", id.to_string()).unwrap(),
            );
            req.respond(response).unwrap();
        });
        assert_eq!(verified(&o, port), Some(id));
        task.join().unwrap();
        let other = Owner {
            exe: Some("other".into()),
            ..o
        };
        assert_eq!(verified(&other, port), None);
    }
    #[test]
    fn selection() {
        assert_eq!(port(false, Some("17946".into())), Some(DEFAULT));
        assert_eq!(port(true, Some("17946".into())), Some(17946));
        assert_eq!(port(true, Some("0".into())), None);
        assert_eq!(port(true, None), Some(DEFAULT));
    }
    #[test]
    fn retries() {
        let mut calls = 0;
        assert_eq!(
            retry(
                || {
                    calls += 1;
                    if calls == 4 { Ok(()) } else { Err(()) }
                },
                || {}
            ),
            Ok(())
        );
        assert_eq!(calls, 4);
        let mut waits = 0;
        assert_eq!(retry(|| Err::<(), _>(1), || waits += 1), Err(1));
        assert_eq!(waits, 12);
    }
}

use super::*;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
};

/// Epoch milliseconds, the clock node shares.
pub(super) fn now() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis()
}

/// Where the second request spent its time, in milliseconds since it was sent.
fn stages(sent: u128, ready: &Path) -> String {
    let since =
        |at: Option<u128>| at.map_or("none".into(), |t| (t as i128 - sent as i128).to_string());
    let times = fs::read_to_string(ready.with_extension("times")).unwrap_or_default();
    let mut node = times.split_whitespace().map(|t| t.parse().ok());
    format!(
        "process created {}, node started {}, script began {}, now {}",
        since(fake::CREATED.lock().unwrap().get(1).copied()),
        since(node.next().flatten()),
        since(node.next().flatten()),
        since(Some(now()))
    )
}

/// Written past the capture, so a passing run on a build machine shows it too.
fn show(text: String) {
    let _ = writeln!(std::io::stderr(), "shutdown_stops_request_tree: {text}");
}

#[test]
fn shutdown_stops_request_tree() {
    // CLOSED is permanent. Run only this test in a fresh process, passing
    // the headless marker as a libtest skip filter (it matches no test).
    let Some(path) = env::var_os("THEORENONE_TEST_READY") else {
        let ready = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        // A machine's first start of node can take seconds (the system reads and
        // checks the file). That is not what the limits below are about.
        let start = Instant::now();
        assert!(
            crate::worker_command("node")
                .args(["-e", "0"])
                .status()
                .unwrap()
                .success()
        );
        show(format!(
            "first node start {} ms",
            start.elapsed().as_millis()
        ));
        let status = Command::new(env::current_exe().unwrap())
            .args(["shutdown_stops_request_tree", "--skip", "--headless"])
            .env("THEORENONE_TEST_CODEX", "1")
            .env("THEORENONE_TEST_READY", &ready)
            .status()
            .unwrap();
        let started = ready.is_file();
        let _ = fs::remove_file(ready.with_extension("times"));
        let _ = fs::remove_file(ready);
        assert!(status.success() && started);
        return;
    };
    assert!(fake::enabled());
    let ready = PathBuf::from(path);
    let pending = thread::spawn(|| handle("ask", br#"{"request":"timeout"}"#));
    let since = Instant::now();
    while handle("state", b"").unwrap() != b"thinking" {
        assert!(since.elapsed() < Duration::from_secs(4));
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(handle("ask", b"busy").unwrap_err(), "busy");
    handle("cancel", b"").unwrap();
    assert_eq!(pending.join().unwrap().unwrap_err(), "cancel");
    let sent = now();
    let request = thread::spawn(|| handle("ask", br#"{"request":"shutdown"}"#));
    let start = Instant::now();
    let pids = loop {
        if let Ok(ids) = fs::read_to_string(&ready)
            && ids.split_whitespace().count() == 2
        {
            break ids;
        }
        assert!(
            !request.is_finished() && start.elapsed() < Duration::from_secs(6),
            "{}",
            stages(sent, &ready)
        );
        thread::sleep(Duration::from_millis(20));
    };
    show(stages(sent, &ready));
    shutdown();
    assert_eq!(request.join().unwrap().unwrap_err(), "cancel");
    // Signal zero only checks existence. Allow time for OS child reaping.
    let check = r#"
            const ids = process.argv.slice(1).map(Number);
            const alive = id => {
                try { process.kill(id, 0); return true; }
                catch (e) { if (e.code !== 'ESRCH') throw e; return false; }
            };
            let retries = 40;
            function poll() {
                if (!ids.some(alive)) return;
                if (!retries--) process.exit(1);
                setTimeout(poll, 50);
            }
            poll();
        "#;
    let status = crate::worker_command("node")
        .args(["-e", check])
        .args(pids.split_whitespace())
        .status()
        .unwrap();
    assert!(status.success(), "Codex process still alive: {pids}");
}

#[test]
fn limit_and_disconnect() {
    assert_eq!(failure(Failure::Limit(Some(123)), false), "limit:123");
    assert_eq!(failure(Failure::Interrupted, true), "launch");
    assert_eq!(failure(Failure::Interrupted, false), "interrupted");
}

#[test]
fn reuse_and_idle_deadlines() {
    use theocore::assist::{Conversation, Link};
    struct Probe(mpsc::Sender<&'static str>);
    impl Backend for Probe {
        fn warm(&self) -> Result<(), Failure> {
            self.0.send("warm").unwrap();
            Ok(())
        }
        fn close(&self) {
            self.0.send("close").unwrap();
        }
    }
    impl Provider for Probe {
        fn run(&self, r: &Request, l: &Link) -> Result<(), Failure> {
            assert_eq!(r.conversation, Conversation::Once);
            assert!(!r.research && r.keep.is_none() && r.schema.is_none());
            l.send(Event::Delta("partial".into()));
            l.send(Event::Reply(r.prompt.clone()));
            Ok(())
        }
    }
    let (tx, rx) = mpsc::channel();
    let (events, log) = mpsc::channel();
    let worker = thread::spawn(move || {
        serve(
            rx,
            || {
                events.send("create").unwrap();
                Ok(Arc::new(Probe(events.clone())))
            },
            Duration::from_millis(30),
            Duration::from_millis(450),
        )
    });
    let next = || log.recv_timeout(Duration::from_secs(2)).unwrap();
    tx.send(Action::Prepare).unwrap();
    assert_eq!(next(), "create");
    assert_eq!(next(), "warm");
    for text in ["a", "b"] {
        let (out, answer) = mpsc::channel();
        tx.send(Action::Ask(text.into(), out)).unwrap();
        assert_eq!(
            answer
                .recv_timeout(Duration::from_secs(2))
                .unwrap()
                .unwrap(),
            text.as_bytes()
        );
    }
    tx.send(Action::Hide(Instant::now())).unwrap();
    assert_eq!(
        log.recv_timeout(Duration::from_millis(300)).unwrap(),
        "close"
    );
    tx.send(Action::Prepare).unwrap();
    assert_eq!(next(), "create");
    assert_eq!(next(), "warm");
    tx.send(Action::Hide(Instant::now())).unwrap();
    tx.send(Action::Prepare).unwrap();
    assert!(log.recv_timeout(Duration::from_millis(100)).is_err());
    assert_eq!(next(), "close");
    drop(tx);
    worker.join().unwrap();
}

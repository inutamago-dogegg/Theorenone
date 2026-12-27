use super::Event::{Cancelled, Delta, Failed, Finished, NotKept, Reply, Usage};
use super::*;
use std::time::Duration as D;
use std::{
    fs,
    io::{self, Write},
    process::Command,
    sync::atomic::AtomicUsize,
};

struct Dir(PathBuf);
impl Dir {
    fn new() -> Self {
        static N: AtomicUsize = AtomicUsize::new(0);
        let path = std::env::temp_dir().canonicalize().unwrap().join(format!(
            "theo-assist-{}-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn request(&self) -> Request {
        Request {
            keep: Some(self.0.join("log")),
            ..Default::default()
        }
    }
    fn read(&self) -> Kept {
        reopen(&self.0.join("log")).unwrap()
    }
}
impl Drop for Dir {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

fn script(events: Vec<Event>) -> Arc<dyn Provider> {
    Arc::new(Script(events.into_iter().map(|e| (D::ZERO, e)).collect()))
}
fn next(t: &mut Turn) -> Event {
    let start = Instant::now();
    loop {
        if let Some(e) = t.poll() {
            return e;
        }
        assert!(start.elapsed() < D::from_secs(30));
        thread::sleep(D::from_millis(3));
    }
}
fn collect(t: &mut Turn) -> Vec<Event> {
    let mut events = vec![];
    loop {
        let e = next(t);
        let done = e.terminal();
        events.push(e);
        if done {
            assert_eq!(t.poll(), None);
            return events;
        }
    }
}
fn reply(s: &str) -> Event {
    Reply(s.into())
}

#[test]
fn stream_and_reopen() {
    let dir = Dir::new();
    let mut r = dir.request();
    r.prompt = "secret".into();
    r.images.push(Image {
        format: Format::Png,
        bytes: vec![123, 222],
    });
    let debug = format!("{r:?}");
    for s in ["secret", "123", "222"] {
        assert!(!debug.contains(s));
    }
    let mut events = vec![
        Event::Conversation("c".into()),
        Delta("旧".into()),
        reply("全文\n一"),
        reply("二"),
        Delta("続".into()),
        Usage(12),
    ];
    let mut t = start(script(events.clone()), r);
    events.push(Finished);
    assert_eq!(collect(&mut t), events);
    assert!(t.kept());
    assert_eq!(
        dir.read(),
        Kept {
            replies: vec!["全文\n一".into(), "二".into()],
            part: "続".into(),
            conversation: Some("c".into()),
            end: Some(End::Finished),
            ..Default::default()
        }
    );
}

struct Run(fn(&Link) -> Result<(), Failure>);
impl Provider for Run {
    fn run(&self, _: &Request, link: &Link) -> Result<(), Failure> {
        (self.0)(link)
    }
}
#[test]
fn failures_and_json_syntax_only() {
    let mut t = start(Arc::new(Run(|_| panic!())), Request::default());
    assert_eq!(collect(&mut t), [Failed(Failure::Interrupted)]);
    for (events, end) in [
        (vec![], Failed(Failure::InvalidReply)),
        (vec![reply("no")], Failed(Failure::InvalidReply)),
        (vec![reply("123")], Finished),
        (vec![reply("調べます"), reply("{}")], Finished),
        (
            vec![reply("{}"), reply("no")],
            Failed(Failure::InvalidReply),
        ),
        (vec![Failed(Failure::Login)], Failed(Failure::Login)),
    ] {
        let mut t = start(
            script(events),
            Request {
                schema: Some(serde_json::json!({"type":"object"})),
                ..Default::default()
            },
        );
        assert_eq!(collect(&mut t).last(), Some(&end));
    }
}
#[test]
fn separate_works_and_large_reply() {
    let dir = Dir::new();
    let big = "a".repeat(8 * 1024 * 1024 + 1);
    let mut a = start(
        script(vec![Reply(big.clone())]),
        Request {
            work: "a".into(),
            ..dir.request()
        },
    );
    let mut b = start(
        script(vec![reply("b")]),
        Request {
            work: "b".into(),
            ..Default::default()
        },
    );
    assert_eq!(collect(&mut b), [reply("b"), Finished]);
    assert_eq!(collect(&mut a), [Reply(big.clone()), Finished]);
    assert_eq!((a.work(), b.work()), ("a", "b"));
    assert_eq!(dir.read().replies, [big]);
}

struct Stop(Sender<()>);
impl Provider for Stop {
    fn run(&self, _: &Request, link: &Link) -> Result<(), Failure> {
        link.send(reply("one"));
        let at = Instant::now();
        while !link.cancelled() && at.elapsed() < D::from_secs(10) {
            thread::sleep(D::from_millis(5));
        }
        self.0.send(()).unwrap();
        Err(Failure::Offline)
    }
}
#[test]
fn cancel_after_reply_and_drop() {
    for discard in [false, true] {
        let (tx, rx) = mpsc::channel();
        let mut t = start(Arc::new(Stop(tx)), Request::default());
        assert_eq!(next(&mut t), reply("one"));
        if discard {
            drop(t);
        } else {
            t.cancel();
            assert_eq!(collect(&mut t), [Cancelled]);
        }
        rx.recv_timeout(D::from_secs(5)).unwrap();
    }
}
#[test]
fn ignores_cancel() {
    let mut t = start(
        Arc::new(Run(|link| {
            link.send(Usage(1));
            thread::sleep(D::from_secs(9));
            link.send(reply("late"));
            Ok(())
        })),
        Request::default(),
    );
    assert_eq!(next(&mut t), Usage(1));
    let at = Instant::now();
    t.cancel();
    assert_eq!(collect(&mut t), [Cancelled]);
    // 期限は3秒。混んだPCの遅れの分だけ余裕を見る。
    eprintln!("取りやめまで {:?}", at.elapsed());
    assert!(at.elapsed() < D::from_secs(5));
    thread::sleep(D::from_secs(7));
    assert_eq!(t.poll(), None);
}

#[test]
fn completed_before_cancel() {
    let mut t = start(script(vec![reply("ok")]), Request::default());
    let at = Instant::now();
    while t.progress.decision.get().is_none() {
        assert!(at.elapsed() < D::from_secs(10));
        thread::sleep(D::from_millis(2));
    }
    t.cancel();
    assert_eq!(collect(&mut t), [reply("ok"), Finished]);
}

#[test]
fn timed_parts_and_idle_flush() {
    let dir = Dir::new();
    let (tx, _rx) = mpsc::channel();
    let progress = Progress::default();
    let mut log = kept::Log::new(&dir.request(), kept::create, &tx, &progress);
    let at = Instant::now();
    for s in ["a", "b"] {
        log.record(&Delta(s.into()), at);
    }
    log.tick(at + D::from_millis(500));
    assert!(!progress.kept.load(Ordering::Acquire));
    log.tick(at + D::from_secs(1));
    assert_eq!(dir.read().part, "ab");
    log.record(&Delta("c".into()), at + D::from_millis(1500));
    assert_eq!(dir.read().part, "ab");
    log.tick(at + D::from_secs(2));
    assert_eq!(dir.read().part, "abc");
}

#[test]
fn idle_provider_does_not_hold_back_parts() {
    let dir = Dir::new();
    let mut t = start(
        Arc::new(Script(vec![
            (D::ZERO, Delta("途中".into())),
            (D::from_secs(30), reply("全文")),
        ])),
        dir.request(),
    );
    assert_eq!(next(&mut t), Delta("途中".into()));
    let at = Instant::now();
    while !t.kept() {
        assert!(at.elapsed() < D::from_secs(3));
        thread::sleep(D::from_millis(10));
    }
    assert_eq!(dir.read().part, "途中");
    t.cancel();
    assert_eq!(collect(&mut t), [Cancelled]);
    assert_eq!(dir.read().end, Some(End::Cancelled));
}

#[test]
fn missing_existing_and_damaged() {
    let dir = Dir::new();
    let path = dir.0.join("log");
    assert_eq!(reopen(&path), Err(KeptError::Missing));
    for (text, error) in [
        ("bad\n", KeptError::Corrupt),
        ("{\"theo-reply\":2}\n", KeptError::Newer),
    ] {
        fs::write(&path, text).unwrap();
        assert_eq!(reopen(&path), Err(error));
    }
    let text = "{\"theo-reply\":1}\n{\"future\":true}\n{\"part\":\"a\"}\nbad\n{\"reply\":\"b\"}\n";
    fs::write(&path, text).unwrap();
    assert_eq!(
        dir.read(),
        Kept {
            part: "a".into(),
            damaged: true,
            ..Default::default()
        }
    );
    for p in [path.clone(), dir.0.join("missing/log")] {
        let mut t = start(
            script(vec![reply("ok")]),
            Request {
                keep: Some(p),
                ..Default::default()
            },
        );
        assert_eq!(collect(&mut t), [NotKept, reply("ok"), Finished]);
        assert!(!t.kept());
    }
    assert_eq!(fs::read_to_string(path).unwrap(), text);
}

#[cfg(any(unix, windows))]
#[test]
fn refuses_links() {
    let dir = Dir::new();
    let path = dir.0.join("log");
    let other = dir.0.join("link");
    fs::write(&path, "{\"theo-reply\":1}\n").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&path, &other).unwrap();
    #[cfg(windows)]
    if let Err(e) = std::os::windows::fs::symlink_file(&path, &other) {
        if e.raw_os_error() == Some(1314) {
            return;
        }
        panic!("{e}");
    }
    assert_eq!(reopen(&other), Err(KeptError::Io));
}

struct Broken(fs::File, bool);
impl Write for Broken {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if self.1 {
            return Err(io::Error::other("full"));
        }
        if bytes.starts_with(b"{\"reply\"") {
            self.1 = true;
            self.0.write_all(&bytes[..4])?;
            return Ok(4);
        }
        self.0.write(bytes)
    }
    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}
impl kept::Sink for Broken {
    fn sync(&self) -> io::Result<()> {
        self.0.sync_all()
    }
}
#[test]
fn stops_writing_after_error() {
    let dir = Dir::new();
    let mut t = launch(
        script(vec![reply("one"), reply("two")]),
        dir.request(),
        |p| Ok(Box::new(Broken(fs::File::create_new(p)?, false))),
    );
    assert_eq!(
        collect(&mut t),
        [NotKept, reply("one"), reply("two"), Finished]
    );
    assert_eq!(dir.read(), Kept::default());
    assert!(fs::read(dir.0.join("log")).unwrap().ends_with(b"{\"re"));
}

struct Slow(Vec<u8>);
impl Write for Slow {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.write(bytes)
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
impl kept::Sink for Slow {
    fn sync(&self) -> io::Result<()> {
        thread::sleep(D::from_secs(1));
        Ok(())
    }
}
#[test]
fn poll_during_start_and_sync() {
    let dir = Dir::new();
    let mut t = launch(
        Arc::new(Run(|link| {
            thread::sleep(D::from_secs(5));
            link.send(reply("ok"));
            Ok(())
        })),
        dir.request(),
        |_| Ok(Box::new(Slow(vec![]))),
    );
    let start = Instant::now();
    let mut waits = vec![];
    let mut replied = false;
    loop {
        let at = Instant::now();
        let event = t.poll();
        waits.push(at.elapsed());
        match event {
            Some(Reply(_)) => {
                assert!(start.elapsed() >= D::from_secs(6));
                replied = true;
            }
            Some(Finished) => break,
            None => thread::sleep(D::from_millis(16)),
            other => panic!("{other:?}"),
        }
        assert!(start.elapsed() < D::from_secs(30));
    }
    // 一番長い値には、混んだPCで試験自体が止まった分も入る。
    waits.sort();
    let most = waits[waits.len() * 98 / 100];
    eprintln!(
        "poll {}回 98% {most:?} 最長 {:?}",
        waits.len(),
        waits.last().unwrap()
    );
    assert!(replied && most < D::from_millis(50));
}

#[test]
fn crash_child() {
    let Some(root) = std::env::var_os("THEO_ASSIST_CRASH_ROOT") else {
        return;
    };
    let root = PathBuf::from(root);
    let path = root.join("log");
    let (tx, _rx) = mpsc::channel();
    let request = Request {
        keep: Some(path.clone()),
        ..Default::default()
    };
    let progress = Progress::default();
    let mut log = kept::Log::new(&request, kept::create, &tx, &progress);
    let stage = std::env::var("THEO_ASSIST_STAGE").unwrap();
    if stage != "before" {
        log.record(&reply("ok"), Instant::now());
    }
    if stage == "partial" {
        fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap()
            .write_all(b"{\"part\":\"\xe3")
            .unwrap();
    }
    fs::write(root.join("ready"), []).unwrap();
    thread::sleep(D::from_secs(60));
}

#[test]
fn killed_while_writing() {
    for stage in ["before", "after", "partial"] {
        let dir = Dir::new();
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "assist::tests::crash_child"])
            .env("THEO_ASSIST_CRASH_ROOT", &dir.0)
            .env("THEO_ASSIST_STAGE", stage)
            .spawn()
            .unwrap();
        let at = Instant::now();
        while !dir.0.join("ready").exists() && at.elapsed() < D::from_secs(20) {
            assert!(child.try_wait().unwrap().is_none());
            thread::sleep(D::from_millis(10));
        }
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(dir.0.join("ready").exists());
        let replies = if stage == "before" {
            vec![]
        } else {
            vec!["ok".into()]
        };
        assert_eq!(
            dir.read(),
            Kept {
                replies,
                ..Default::default()
            }
        );
    }
}

#[test]
fn wording() {
    fn check(s: &str, limit: bool) {
        assert!(!s.is_empty());
        for bad in [
            "スキーマ",
            "プロセス",
            "通信プロトコル",
            "エラーコード",
            "申し訳",
            "残念",
            "JSON",
        ] {
            assert!(!s.contains(bad));
        }
        assert!(limit || !s.contains("待って"));
    }
    for state in [
        State::Connecting,
        State::Accepted,
        State::Thinking,
        State::Searching,
        State::Opening("example.org".into()),
        State::Writing,
        State::Waiting,
    ] {
        check(&state.words(), true);
    }
    use Failure::*;
    for reason in [
        Missing,
        Outdated,
        Login,
        Limit(None),
        Limit(Some(1)),
        Offline,
        Timeout,
        Interrupted,
        InvalidReply,
        Isolation { sent: false },
        Isolation { sent: true },
        Storage,
        Busy,
        Settings,
    ] {
        let words = reason.words(true, None);
        check(&words.what, false);
        check(words.next.as_deref().unwrap(), matches!(reason, Limit(_)));
        check(&words.kept.unwrap(), false);
        assert!(reason.words(false, None).kept.is_none());
    }
    assert!(
        Limit(Some(1))
            .words(false, Some("12:34"))
            .next
            .unwrap()
            .contains("12:34")
    );
    for w in [cancelled_words(true), not_kept_words()] {
        check(&w.what, false);
        if let Some(next) = &w.next {
            check(next, false);
        }
    }
}

#[test]
fn forget_one() {
    let root = Dir::new();
    let dir = root.0.join("replies");
    fs::create_dir(&dir).unwrap();
    let line = "{\"theo-reply\":1}\n";
    for (name, body) in [("a", line), ("b", line), ("cut", "{\"theo"), ("empty", "")] {
        fs::write(dir.join(name), body).unwrap();
    }
    for name in ["a", "cut", "empty", "a", "missing"] {
        assert_eq!(forget(&dir, name), Ok(()), "{name}");
        assert!(!dir.join(name).exists());
    }
    assert_eq!(forget(&root.0.join("none"), "a"), Ok(()));

    fs::write(root.0.join("outside"), line).unwrap();
    fs::write(dir.join("other"), "{\"title\":1}\n").unwrap();
    fs::create_dir(dir.join("folder")).unwrap();
    let full = root.0.join("outside");
    for name in [
        "",
        ".",
        "..",
        "../outside",
        "./b",
        "b/",
        "b:x",
        "other",
        "folder",
        full.to_str().unwrap(),
    ] {
        assert_eq!(forget(&dir, name), Err(KeptError::Corrupt), "{name}");
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&full, dir.join("link")).unwrap();
        assert_eq!(forget(&dir, "link"), Err(KeptError::Corrupt));
        assert!(dir.join("link").is_symlink());
    }
    assert!(full.exists() && dir.join("b").exists() && dir.join("other").exists());
}

#[test]
fn note_and_file() {
    let finish = |request: Request| {
        let script = Script(vec![(D::ZERO, Reply("a".into()))]);
        let mut turn = start(Arc::new(script), request);
        let begin = Instant::now();
        loop {
            assert!(begin.elapsed() < D::from_secs(10));
            match turn.poll() {
                Some(e) if e.terminal() => return (turn, e),
                Some(_) => {}
                None => thread::sleep(D::from_millis(1)),
            }
        }
    };
    let dir = Dir::new();
    let note = "作品 7\n\"調べる\"";
    let mut request = dir.request();
    request.note = Some(note.into());
    let (turn, end) = finish(request.clone());
    assert_eq!(end, Finished);
    assert_eq!(turn.file(), Some(dir.0.join("log").as_path()));
    assert_eq!(dir.read().note.as_deref(), Some(note));
    assert_eq!(dir.read().replies, ["a"]);

    // 同じ名前がもうある時は、前の控えを自分の物として返さない。
    let (turn, end) = finish(request.clone());
    assert_eq!((turn.file(), end), (None, Finished));
    assert_eq!(forget(&dir.0, "log"), Ok(()));

    request.note = Some("a".repeat(1025));
    let (turn, end) = finish(request.clone());
    assert_eq!((turn.file(), end), (None, Failed(Failure::Settings)));
    assert!(!dir.0.join("log").exists());

    request.note = Some("a".repeat(1024));
    assert_eq!(finish(request).1, Finished);
    assert_eq!(dir.read().note.unwrap().len(), 1024);

    fs::write(dir.0.join("log"), "{\"theo-reply\":1}\n{\"reply\":\"b\"}\n").unwrap();
    assert_eq!(dir.read().note, None);
    assert_eq!(dir.read().replies, ["b"]);
    assert!(finish(Request::default()).0.file().is_none());
}

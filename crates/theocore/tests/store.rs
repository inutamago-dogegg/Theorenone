#![cfg(feature = "store")]
use std::{
    collections::{BTreeMap, BTreeSet},
    fs, io,
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};
use theocore::store::*;
mod store_support;
use store_support::*;

#[test]
fn external() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    fs::write(p.join("unknown"), "残す").unwrap();
    let mut f = data(false);
    f.insert(".theopuzzle/view.json".into(), "視点".into());
    s.save(f.clone()).unwrap();
    assert!(!p.join(".theopuzzle/previous.json").exists());
    fs::write(p.join("cards/1"), "外").unwrap();
    assert!(matches!(s.save(data(true)),Err(Error::Changed(n)) if n=="cards/1"));
    assert_eq!(s.raw(), &f);
    let (disk, n) = s.refresh(["cards/1"]).unwrap();
    assert_eq!(n, ["cards/1"]);
    assert!(s.refresh(["cards/1", "bad"]).is_err());
    assert_eq!(s.raw(), &f);
    s.adopt(disk.clone(), disk).unwrap();
    s.save(data(true)).unwrap();
    assert_eq!(fs::read_to_string(p.join("unknown")).unwrap(), "残す");
    fs::write(p.join(L.head), "未来").unwrap();
    let mut next = data(true);
    next.remove("extra.json");
    assert!(matches!(s.save(next),Err(Error::Changed(n)) if n==L.head));
    assert!(p.join("extra.json").exists());
}
#[test]
fn reject() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    for n in [
        "cards/../out",
        "cards//x",
        "cards/C:x",
        "cards/\\x",
        "cards/COM¹",
        "cards/.",
        "cards/末尾.",
    ] {
        let mut f = data(false);
        f.insert(n.into(), "x".into());
        assert!(matches!(s.save(f), Err(Error::Invalid(_))));
    }
    let mut f = data(false);
    f.insert("cards/A".into(), "a".into());
    f.insert("cards/a".into(), "b".into());
    assert!(matches!(s.save(f), Err(Error::Invalid(_))));
    let dir = p.join(L.workspace);
    let log = dir.join("commit.json");
    let tmp = dir.join("staging");
    fs::write(&tmp, "keep").unwrap();
    fs::write(&log, r#"{"cards/1":null,"zzz":"bad"}"#).unwrap();
    assert!(matches!(open(&p),Err(Error::Unknown(n)) if n=="zzz"));
    assert!(log.exists() && p.join("cards/1").exists());
    fs::write(&log, "{").unwrap();
    assert!(matches!(open(&p), Err(Error::Corrupt(_))));
    assert_eq!(fs::read_to_string(tmp).unwrap(), "keep");
}
#[test]
fn restore_can_keep_a_new_card_and_checks_added_names() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    s.save(data(true)).unwrap();
    assert!(matches!(
        Store::restore(&p, L, |prev, _| {
            prev.insert("cards/../bad".into(), "bad".into());
            Ok(vec![])
        }),
        Err(Error::Invalid(_))
    ));
    assert_eq!(open(&p).unwrap().raw(), &data(true));
    Store::restore(&p, L, |prev, _| {
        prev.insert(
            "cards/3".into(),
            fs::read_to_string(p.join("cards/3")).unwrap(),
        );
        prev.insert("graph.json".into(), "1,2,3".into());
        Ok(data(true).into_keys().collect())
    })
    .unwrap();
    let restored = open(&p).unwrap();
    assert_eq!(restored.raw()["cards/3"], "後");
    assert_eq!(restored.raw()["cards/2"], "前");
}

#[test]
fn recovery() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    s.save(data(true)).unwrap();
    fs::write(p.join("cards/1"), [255, 254]).unwrap();
    assert!(matches!(
        Store::restore(&p, L, |_, _| Err(Error::Newer(L.head.into()))),
        Err(Error::Newer(_))
    ));
    let dir = Store::restore(&p, L, |prev, head| {
        assert_eq!(prev, &data(false));
        assert_eq!(head, Some("後".as_bytes()));
        Ok(data(true).into_keys().collect())
    })
    .unwrap();
    assert_eq!(fs::read(dir.join("cards/1")).unwrap(), [255, 254]);
    assert_eq!(open(&p).unwrap().raw(), &data(false));
    assert!(!p.join("cards/3").exists());
    fs::write(p.join("third.json"), "控えにない").unwrap();
    let dir = Store::restore(&p, L, |_, _| Ok(vec![])).unwrap();
    for at in [&*p, &dir] {
        assert_eq!(
            fs::read_to_string(at.join("third.json")).unwrap(),
            "控えにない"
        );
    }
}
#[test]
fn history_and_writer() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    let (entered, started) = mpsc::channel();
    let (release, blocked) = mpsc::channel();
    s.on_commit(move |b| {
        entered.send(()).unwrap();
        blocked.recv().unwrap();
        assert_eq!(b, &data(true));
        Err(Error::Corrupt("history".into()))
    });
    let w = Writer::start(s).unwrap();
    let (tx, rx) = mpsc::channel();
    let job = w
        .submit(move |_| {
            rx.recv().unwrap();
            Ok(())
        })
        .unwrap();
    let saved = w.save(data(true)).unwrap();
    assert!(saved.poll().unwrap().is_none());
    tx.send(()).unwrap();
    job.wait().unwrap();
    started
        .recv_timeout(std::time::Duration::from_secs(10))
        .unwrap();
    assert_eq!(saved.poll().unwrap(), Some(()));
    release.send(()).unwrap();
    assert!(matches!(
        w.submit(|s| Ok(s.take_warning())).unwrap().wait().unwrap(),
        Some(Error::Corrupt(_))
    ));
    let lost = w.submit::<()>(|_| panic!("停止")).unwrap();
    assert!(matches!(lost.wait(), Err(Error::Stopped)));
    assert!(matches!(
        w.save(data(false)).and_then(Receipt::wait),
        Err(Error::Stopped)
    ));
}
#[test]
fn blobs() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    let put = |b: &[u8]| s.put_blob("bin", b, "png").unwrap();
    let a = put(b"abc");
    assert_eq!(
        a,
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad.png"
    );
    assert_eq!(put(b"abc"), a);
    let b = put(b"b");
    let c = put(b"c");
    let dir = p.join("bin");
    fs::write(dir.join("other"), "x").unwrap();
    fs::create_dir(dir.join(format!("{}.png", "0".repeat(64)))).unwrap();
    let mut f = data(false);
    f.insert("extra.json".into(), a.clone());
    s.save(f).unwrap();
    s.save(data(true)).unwrap();
    let sweep = || {
        s.sweep_blobs("bin", BTreeSet::from([b.clone()]), |f| {
            Ok(BTreeSet::from([f["extra.json"].clone()]))
        })
    };
    assert_eq!(sweep().unwrap(), 1);
    assert!(
        dir.join(a).exists()
            && dir.join(b.clone()).exists()
            && !dir.join(c).exists()
            && dir.join("other").exists()
    );
    let d = s.put_blob("bin", &b"new"[..], "png").unwrap();
    fs::write(p.join(".theopuzzle/previous.json"), "{").unwrap();
    assert!(sweep().is_err());
    fs::write(p.join(".theopuzzle/commit.json"), "{}").unwrap();
    assert_eq!(sweep().unwrap(), 0);
    assert!(dir.join(d).exists());
}
#[test]
fn single() {
    let p = Folder::new();
    let file = p.join("長い名前".repeat(20));
    replace_file(&file, None, b"one").unwrap();
    assert!(matches!(
        replace_file(&file, None, b"bad"),
        Err(Error::Changed(_))
    ));
    assert!(matches!(
        replace_file(&file, Some(b"old"), b"bad"),
        Err(Error::Changed(_))
    ));
    assert_eq!(fs::read(&file).unwrap(), b"one");
    #[cfg(windows)]
    {
        let original = file.metadata().unwrap().permissions();
        let mut ro = original.clone();
        ro.set_readonly(true);
        fs::set_permissions(&file, ro).unwrap();
        let result = replace_file(&file, Some(b"one"), b"bad");
        fs::set_permissions(&file, original).unwrap();
        assert!(matches!(result,Err(Error::Denied(_,e)) if e.raw_os_error().is_some()));
    }
    replace_file(&file, Some(b"one"), b"new").unwrap();
}
#[test]
fn links() {
    let p = Folder::new();
    let outside = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    let link = p.join("cards").join("link");
    #[cfg(windows)]
    assert!(
        std::process::Command::new("cmd")
            .args(["/D", "/C", "mklink", "/J"])
            .arg(&link)
            .arg(&*outside)
            .status()
            .unwrap()
            .success()
    );
    #[cfg(unix)]
    std::os::unix::fs::symlink(&*outside, &link).unwrap();
    let mut f = data(false);
    f.insert("cards/link/x".into(), "bad".into());
    assert!(matches!(s.save(f), Err(Error::Link(_))));
    assert!(matches!(
        s.put_blob("cards/link", &b"x"[..], "bin"),
        Err(Error::Link(_))
    ));
    assert!(!outside.join("x").exists());
    assert!(matches!(
        replace_file(&link, None, b"x"),
        Err(Error::Link(_))
    ));
    replace_file(&link.join("x"), None, b"x").unwrap();
    let root = link.join("work");
    Store::create(&root, L, data(false)).unwrap();
    let mut work = open(&root).unwrap();
    work.save(data(true)).unwrap();
    work.put_blob("bin", &b"x"[..], "bin").unwrap();
    assert_eq!(open(&outside.join("work")).unwrap().raw(), &data(true));
    #[cfg(windows)]
    fs::remove_dir(link).unwrap();
}
#[test]
fn merge() {
    let base = BTreeMap::from([(1, 1), (2, 2)]);
    let mut a = BTreeMap::from([(1, 3)]);
    let mut b = BTreeMap::from([(1, 4), (2, 2)]);
    reconcile(&base, &mut a, &mut b, false);
    assert_eq!(b, BTreeMap::from([(1, 4)]));
    reconcile(&base, &mut a, &mut b, true);
    assert_eq!(a, b);
}
#[test]
fn missing() {
    let p = Folder::new();
    assert!(
        matches!(open(&p.join("none")),Err(Error::Missing(_,e)) if e.kind()==io::ErrorKind::NotFound)
    );
}
#[test]
fn thousand() {
    let p = Folder::new();
    let mut f = data(false);
    for i in 1..=1000 {
        f.insert(format!("cards/{i}"), "本文".repeat(32));
    }
    let mut s = Store::create(&p, L, f.clone()).unwrap();
    let mut times = Vec::new();
    for i in 0..11 {
        f.insert("cards/500".into(), i.to_string());
        let next = f.clone();
        let t = std::time::Instant::now();
        s.save(next).unwrap();
        times.push(t.elapsed());
    }
    times.sort();
    println!("1000枚中1枚の保存 中央値 {:?}", times[5]);
}

#[test]
fn original_bytes_and_readonly_retry() {
    let p = Folder::new();
    let mut raw = data(false);
    raw.insert("cards/1".into(), "原文\r\n".into());
    Store::create(&p, L, raw.clone()).unwrap();
    let mut s = Store::open(&p, L, |_| Ok((raw.clone(), data(false)))).unwrap();
    let mut next = data(false);
    next.insert("extra.json".into(), "追加".into());
    s.save(next).unwrap();
    assert_eq!(Store::previous(&p, L).unwrap(), raw);
    let path = p.join("cards/1");
    assert_eq!(fs::read(&path).unwrap(), "原文\r\n".as_bytes());
    #[cfg(windows)]
    {
        let original = path.metadata().unwrap().permissions();
        let mut ro = original.clone();
        ro.set_readonly(true);
        fs::set_permissions(&path, ro).unwrap();
        let result = s.save(data(true));
        fs::set_permissions(&path, original).unwrap();
        assert!(matches!(result,Err(Error::Denied(_,e)) if e.raw_os_error().is_some()));
        s.save(data(true)).unwrap();
        assert_eq!(open(&p).unwrap().raw(), &data(true));
    }
}

#[test]
fn replay_checks_all_paths_first() {
    let p = Folder::new();
    Store::create(&p, L, data(false)).unwrap();
    let log = p.join(".theopuzzle/commit.json");
    for record in [
        r#"{"cards/1":null,"cards/../escape":"x"}"#,
        r#"{"cards/1":null,"cards/X":"a","cards/x":"b"}"#,
    ] {
        fs::write(&log, record).unwrap();
        assert!(matches!(open(&p), Err(Error::Invalid(_))));
        assert_eq!(fs::read_to_string(&log).unwrap(), record);
        assert!(p.join("cards/1").exists());
    }
}

#[test]
fn dangling_link() {
    let p = Folder::new();
    Store::create(&p, L, data(false)).unwrap();
    let link = p.join("cards/9");
    #[cfg(windows)]
    if let Err(e) = std::os::windows::fs::symlink_file(p.join("missing"), &link) {
        if e.raw_os_error() == Some(1314) {
            eprintln!("シンボリックリンク作成権限なし");
            return;
        }
        panic!("{e}");
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(p.join("missing"), &link).unwrap();
    let log = p.join(".theopuzzle/commit.json");
    fs::write(&log, r#"{"cards/1":null,"cards/9":"a"}"#).unwrap();
    assert!(matches!(open(&p), Err(Error::Link(_))));
    assert!(p.join("cards/1").exists() && log.exists());
}

#[cfg(feature = "fault")]
#[test]
fn fault_resets_and_preserves_os_error() {
    use std::error::Error as _;
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    let (tx, rx) = mpsc::channel();
    s.on_step(move |n| {
        tx.send(n).unwrap();
        if n == 3 {
            return Err(io::Error::from_raw_os_error(5));
        }
        Ok(())
    });
    for after in [true, false] {
        let err = s.save(data(after)).unwrap_err();
        assert_eq!(rx.try_iter().collect::<Vec<_>>(), [1, 2, 3]);
        assert!(err.to_string().contains("commit.json"));
        assert!(err.source().unwrap().is::<io::Error>());
        let cause = err.into_io_error().unwrap();
        assert_eq!(cause.raw_os_error(), Some(5));
        assert_eq!(cause.kind(), io::Error::from_raw_os_error(5).kind());
        assert_eq!(open(&p).unwrap().raw(), &data(after));
    }
}

#[test]
fn coalesce_and_close() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    let (tx, rx) = mpsc::channel();
    s.on_commit(move |raw| {
        tx.send((raw[L.head].clone(), raw as *const Files as usize))
            .unwrap();
        Err(Error::Corrupt("history".into()))
    });
    let w = Writer::start(s).unwrap();
    let (go, gate) = mpsc::channel();
    let first = w
        .submit(move |s| {
            gate.recv().unwrap();
            s.save(data(true))
        })
        .unwrap();
    let second = w.save(data(false)).unwrap();
    let read = w.submit(|s| Ok(s.raw() as *const Files as usize)).unwrap();
    go.send(()).unwrap();
    first.wait().unwrap();
    second.wait().unwrap();
    let address = read.wait().unwrap();
    assert!(matches!(w.close(), Err(Error::Corrupt(_))));
    assert_eq!(rx.into_iter().collect::<Vec<_>>(), [("前".into(), address)]);
}

#[test]
fn busy_queue_and_drop() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    let (tx, rx) = mpsc::channel();
    s.on_commit(move |_| {
        tx.send(()).unwrap();
        Ok(())
    });
    let w = Writer::start(s).unwrap();
    let (go, gate) = mpsc::channel();
    let first = w
        .submit(move |s| {
            gate.recv().unwrap();
            s.save(data(true))
        })
        .unwrap();
    for _ in 0..100 {
        drop(w.submit(|_| Ok(())).unwrap());
    }
    let last = w
        .submit(move |s| {
            rx.try_recv().unwrap();
            s.save(data(true))?;
            s.save(data(false))?;
            Ok(rx)
        })
        .unwrap();
    drop(w);
    go.send(()).unwrap();
    first.wait().unwrap();
    assert_eq!(last.wait().unwrap().into_iter().count(), 1);
}

#[test]
fn unchanged_save_is_silent() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    s.on_commit(|_| Err(Error::Stopped));
    let w = Writer::start(s).unwrap();
    w.save(data(false)).unwrap().wait().unwrap();
    w.close().unwrap();
}

#[test]
fn hook_panic_is_a_warning() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    s.on_commit(|_| panic!("履歴"));
    let w = Writer::start(s).unwrap();
    w.save(data(true)).unwrap().wait().unwrap();
    assert!(matches!(w.close(), Err(Error::Stopped)));
    assert_eq!(open(&p).unwrap().raw(), &data(true));
}

fn paused_writer(store: Store) -> (Writer, mpsc::Sender<()>) {
    let w = Writer::start(store).unwrap();
    let (go, gate) = mpsc::channel();
    drop(
        w.submit(move |_| gate.recv().map_err(|_| Error::Stopped))
            .unwrap(),
    );
    (w, go)
}

fn version(n: usize) -> Files {
    let mut files = data(true);
    files.insert(L.head.into(), n.to_string());
    files
}

fn latest(w: &Writer, n: usize) -> Receipt {
    w.save_latest(move || Ok(version(n))).unwrap()
}

fn hold_lock(p: &std::path::Path) -> fs::File {
    let file = fs::File::options()
        .read(true)
        .write(true)
        .open(p.join(L.workspace).join("lock"))
        .unwrap();
    file.lock().unwrap();
    file
}

fn waiting(w: &Writer) -> Receipt {
    let (tx, rx) = mpsc::channel();
    let r = w
        .save_latest(move || {
            tx.send(()).unwrap();
            Ok(version(1))
        })
        .unwrap();
    rx.recv_timeout(Duration::from_secs(5)).unwrap();
    thread::sleep(Duration::from_millis(350));
    assert_eq!(r.poll().unwrap(), None);
    r
}

#[test]
fn latest_waits_for_short_locks() {
    for seconds in [1, 3] {
        let p = Folder::new();
        let w = Writer::start(Store::create(&p, L, data(false)).unwrap()).unwrap();
        let lock = hold_lock(&p);
        let r = latest(&w, 1);
        thread::sleep(Duration::from_secs(seconds));
        assert_eq!(r.poll().unwrap(), None);
        drop(lock);
        r.wait().unwrap();
        w.close().unwrap();
        assert_eq!(open(&p).unwrap().raw(), &version(1));
    }
}

#[test]
fn latest_times_out_together_and_restarts() {
    let p = Folder::new();
    let w = Writer::start(Store::create(&p, L, data(false)).unwrap()).unwrap();
    let lock = hold_lock(&p);
    let start = Instant::now();
    let first = waiting(&w);
    thread::sleep(Duration::from_secs(3));
    let last = latest(&w, 2);
    for r in [first, last] {
        assert!(
            matches!(r.wait(), Err(Error::Busy(_, e)) if e.kind() == io::ErrorKind::WouldBlock)
        );
        assert!((Duration::from_secs(9)..Duration::from_secs(20)).contains(&start.elapsed()));
    }
    thread::sleep(Duration::from_secs(12).saturating_sub(start.elapsed()));
    drop(lock);
    assert_eq!(open(&p).unwrap().raw(), &data(false));
    latest(&w, 3).wait().unwrap();
    w.close().unwrap();
    assert_eq!(open(&p).unwrap().raw(), &version(3));
}

#[test]
fn latest_merges_during_lock_wait() {
    let p = Folder::new();
    let w = Writer::start(Store::create(&p, L, data(false)).unwrap()).unwrap();
    let lock = hold_lock(&p);
    let receipts = [waiting(&w), latest(&w, 2), latest(&w, 3), latest(&w, 4)];
    let (tx, rx) = mpsc::channel();
    let bad = w
        .save_latest(move || {
            tx.send(()).unwrap();
            Err(Error::Invalid("5".into()))
        })
        .unwrap();
    rx.recv_timeout(Duration::from_secs(3)).unwrap();
    for r in &receipts {
        assert_eq!(r.poll().unwrap(), None);
    }
    assert_eq!(bad.poll().unwrap(), None);
    drop(lock);
    w.close().unwrap();
    for r in receipts {
        r.wait().unwrap();
    }
    assert!(matches!(bad.wait(), Err(Error::Invalid(n)) if n == "5"));
    assert_eq!(Store::previous(&p, L).unwrap(), data(false));
    assert_eq!(open(&p).unwrap().raw(), &version(4));
}

#[test]
fn latest_preserves_submit_during_lock_wait() {
    let p = Folder::new();
    let w = Writer::start(Store::create(&p, L, data(false)).unwrap()).unwrap();
    let lock = hold_lock(&p);
    let first = waiting(&w);
    let second = latest(&w, 2);
    let read = w.submit(|s| Ok(s.raw().clone())).unwrap();
    let last = latest(&w, 3);
    thread::sleep(Duration::from_millis(550));
    assert_eq!(read.poll().unwrap(), None);
    drop(lock);
    w.close().unwrap();
    for r in [first, second, last] {
        r.wait().unwrap();
    }
    assert_eq!(read.wait().unwrap(), version(2));
    assert_eq!(Store::previous(&p, L).unwrap(), version(2));
    assert_eq!(open(&p).unwrap().raw(), &version(3));
}

#[test]
fn latest_rechecks_cards_after_lock_wait() {
    for card in ["cards/1", "cards/2"] {
        let p = Folder::new();
        let w = Writer::start(Store::create(&p, L, data(false)).unwrap()).unwrap();
        let lock = hold_lock(&p);
        let mut next = data(false);
        next.insert("cards/1".into(), "手元".into());
        let r = w.save_latest(move || Ok(next)).unwrap();
        thread::sleep(Duration::from_millis(550));
        assert_eq!(r.poll().unwrap(), None);
        fs::write(p.join(card), "外").unwrap();
        let start = Instant::now();
        drop(lock);
        if card == "cards/1" {
            assert!(matches!(r.wait(), Err(Error::Changed(n)) if n == card));
            assert!(start.elapsed() < Duration::from_secs(3));
        } else {
            r.wait().unwrap();
            assert_eq!(fs::read_to_string(p.join("cards/1")).unwrap(), "手元");
        }
        w.close().unwrap();
        assert_eq!(fs::read_to_string(p.join(card)).unwrap(), "外");
    }
}

#[test]
fn latest_does_not_retry_unwritable_lock_path() {
    let p = Folder::new();
    let w = Writer::start(Store::create(&p, L, data(false)).unwrap()).unwrap();
    let path = p.join(L.workspace).join("lock");
    fs::remove_file(&path).unwrap();
    fs::create_dir(path).unwrap();
    let start = Instant::now();
    let e = latest(&w, 1).wait().unwrap_err();
    assert!(!matches!(e, Error::Busy(..) | Error::Stopped));
    assert!(start.elapsed() < Duration::from_secs(3));
    w.close().unwrap();
}

#[test]
fn close_waits_for_locked_latest() {
    let p = Folder::new();
    let w = Writer::start(Store::create(&p, L, data(false)).unwrap()).unwrap();
    let lock = hold_lock(&p);
    let r = latest(&w, 1);
    let release = thread::spawn(move || {
        thread::sleep(Duration::from_secs(1));
        drop(lock);
    });
    w.close().unwrap();
    assert_eq!(r.poll().unwrap(), Some(()));
    release.join().unwrap();
    assert_eq!(open(&p).unwrap().raw(), &version(1));
}

#[test]
fn latest_survives_lock_owner_exit() {
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};
    const CHILD: &str = "THEO_STORE_LOCK_CHILD";
    if let Some(path) = std::env::var_os(CHILD) {
        let _lock = hold_lock(std::path::Path::new(&path));
        println!("LOCKED");
        io::stdout().flush().unwrap();
        thread::sleep(Duration::from_secs(30));
        return;
    }
    let p = Folder::new();
    let w = Writer::start(Store::create(&p, L, data(false)).unwrap()).unwrap();
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "latest_survives_lock_owner_exit", "--nocapture"])
        .env(CHILD, &*p)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let ready = BufReader::new(child.stdout.take().unwrap())
        .lines()
        .map_while(std::result::Result::ok)
        .any(|line| line.contains("LOCKED"));
    let r = latest(&w, 1);
    thread::sleep(Duration::from_millis(550));
    let before = r.poll();
    if ready {
        child.kill().unwrap();
    }
    assert!(!child.wait().unwrap().success() && ready);
    assert_eq!(before.unwrap(), None);
    r.wait().unwrap();
    w.close().unwrap();
    assert_eq!(open(&p).unwrap().raw(), &version(1));
}

#[cfg(feature = "fault")]
#[test]
fn latest_waits_for_one_commit() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    let (commit, commits) = mpsc::channel();
    let (release, blocked) = mpsc::channel();
    let mut first = true;
    s.on_step(move |step| {
        if step == 3 {
            commit.send(()).unwrap();
            if first {
                first = false;
                blocked.recv().unwrap();
            }
        }
        Ok(())
    });
    let (w, go) = paused_writer(s);
    let (made, calls) = mpsc::channel();
    let receipts: Vec<_> = (1..=5)
        .map(|n| {
            let made = made.clone();
            w.save_latest(move || {
                made.send(n).unwrap();
                Ok(version(n))
            })
            .unwrap()
        })
        .collect();
    go.send(()).unwrap();
    commits
        .recv_timeout(std::time::Duration::from_secs(10))
        .unwrap();
    for r in &receipts {
        assert_eq!(r.poll().unwrap(), None);
    }
    release.send(()).unwrap();
    w.close().unwrap();
    for r in receipts {
        r.wait().unwrap();
    }
    assert_eq!(calls.try_iter().collect::<Vec<_>>(), [5]);
    assert_eq!(commits.try_iter().count(), 0);
    assert_eq!(open(&p).unwrap().raw(), &version(5));
}

#[test]
fn latest_stops_at_submit_and_save() {
    let p = Folder::new();
    let (w, go) = paused_writer(Store::create(&p, L, data(false)).unwrap());
    let before = [latest(&w, 1), latest(&w, 2)];
    let read = w.submit(|s| Ok(s.raw().clone())).unwrap();
    let after = [latest(&w, 3), latest(&w, 4)];
    let read_after = w.submit(|s| Ok(s.raw().clone())).unwrap();
    let single = w.save(version(5)).unwrap();
    let last = latest(&w, 6);
    go.send(()).unwrap();
    w.close().unwrap();
    assert_eq!(read.wait().unwrap(), version(2));
    assert_eq!(read_after.wait().unwrap(), version(4));
    for r in before.into_iter().chain(after).chain([single, last]) {
        r.wait().unwrap();
    }
    assert_eq!(open(&p).unwrap().raw(), &version(6));
    assert_eq!(Store::previous(&p, L).unwrap(), version(5));
}

#[test]
fn latest_falls_back_only_when_make_fails() {
    let p = Folder::new();
    let (w, go) = paused_writer(Store::create(&p, L, data(false)).unwrap());
    let skipped = w.save_latest(|| panic!("古い版")).unwrap();
    let good = latest(&w, 2);
    let bad = w.save_latest(|| Err(Error::Invalid("3".into()))).unwrap();
    let read = w.submit(|s| Ok(s.raw().clone())).unwrap();
    let failures = ["4", "5"].map(|n| {
        w.save_latest(move || Err(Error::Invalid(n.into())))
            .unwrap()
    });
    go.send(()).unwrap();
    w.close().unwrap();
    skipped.wait().unwrap();
    good.wait().unwrap();
    assert_eq!(read.wait().unwrap(), version(2));
    for (r, expected) in [bad].into_iter().chain(failures).zip(["3", "4", "5"]) {
        assert!(matches!(r.wait(), Err(Error::Invalid(n)) if n == expected));
    }
    assert_eq!(open(&p).unwrap().raw(), &version(2));
}

#[test]
fn latest_shares_changed_and_can_retry() {
    let p = Folder::new();
    let (w, go) = paused_writer(Store::create(&p, L, data(false)).unwrap());
    fs::write(p.join(L.head), "外").unwrap();
    let receipts = [
        w.save_latest(|| panic!("再試行しない")).unwrap(),
        latest(&w, 2),
    ];
    let start = Instant::now();
    go.send(()).unwrap();
    for r in receipts {
        assert!(matches!(r.wait(), Err(Error::Changed(n)) if n == L.head));
    }
    assert!(start.elapsed() < Duration::from_secs(3));
    assert_eq!(fs::read_to_string(p.join(L.head)).unwrap(), "外");
    fs::write(p.join(L.head), &data(false)[L.head]).unwrap();
    latest(&w, 3).wait().unwrap();
    w.close().unwrap();
    assert_eq!(open(&p).unwrap().raw(), &version(3));
}

#[test]
fn close_drains_latest_without_receipts() {
    let p = Folder::new();
    let (w, go) = paused_writer(Store::create(&p, L, data(false)).unwrap());
    drop(w.save_latest(|| panic!("古い版")).unwrap());
    drop(latest(&w, 2));
    go.send(()).unwrap();
    w.close().unwrap();
    assert_eq!(open(&p).unwrap().raw(), &version(2));
}

#[cfg(feature = "fault")]
#[test]
fn latest_recovers_at_every_step() {
    let baseline = Folder::new();
    let mut s = Store::create(&baseline, L, data(false)).unwrap();
    let (tx, rx) = mpsc::channel();
    s.on_step(move |n| {
        tx.send(n).unwrap();
        Ok(())
    });
    s.save(data(true)).unwrap();
    let steps = rx.try_iter().last().unwrap();
    for stop in 1..=steps {
        let p = Folder::new();
        let mut s = Store::create(&p, L, data(false)).unwrap();
        let mut failed = false;
        s.on_step(move |n| {
            if n == stop && !failed {
                failed = true;
                return Err(io::Error::from_raw_os_error(5));
            }
            Ok(())
        });
        let (w, go) = paused_writer(s);
        let receipts = [
            latest(&w, 1),
            latest(&w, 2),
            w.save_latest(|| Ok(data(true))).unwrap(),
        ];
        go.send(()).unwrap();
        for r in receipts {
            let e = r.wait().unwrap_err();
            if io::Error::from_raw_os_error(5).kind() == io::ErrorKind::PermissionDenied {
                assert!(matches!(e, Error::Denied(..)));
            } else {
                assert!(matches!(e, Error::Io(..)));
            }
            assert_eq!(e.into_io_error().unwrap().raw_os_error(), Some(5));
        }
        let after = stop >= 3;
        assert_eq!(open(&p).unwrap().raw(), &data(after), "段 {stop}");
        assert!(!p.join(if after { "cards/2" } else { "cards/3" }).exists());
        latest(&w, 3).wait().unwrap();
        w.close().unwrap();
        assert_eq!(open(&p).unwrap().raw(), &version(3));
    }
}

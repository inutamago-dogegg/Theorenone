#![cfg(feature = "store")]
use std::{
    collections::{BTreeMap, BTreeSet},
    fs, io,
    sync::mpsc,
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

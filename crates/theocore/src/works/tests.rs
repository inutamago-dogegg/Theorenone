use super::*;
use std::{sync::mpsc, time::Duration};
struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        let p = std::env::temp_dir().join(format!(
            "works-{}-{}-{:?}",
            std::process::id(),
            stamp(),
            std::thread::current().id()
        ));
        fs::create_dir(&p).unwrap();
        Self(p)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
#[test]
fn missing_marker_keeps_restored_folder() {
    let t = Temp::new();
    let path = t.0.join("戻った作品");
    fs::create_dir(&path).unwrap();
    let text = path.join("本文");
    fs::write(&text, b"draft").unwrap();
    assert!(matches!(
        bin::check_restored_folder(&path, &["work.json"]),
        Err(MoveIssue::MissingMarker)
    ));
    assert_eq!(fs::read(text).unwrap(), b"draft");
}

#[test]
fn names_and_limits() {
    for n in [
        "CON", "CON.txt", "con .txt", "prn", "AUX", "NUL", "CONIN$", "CONOUT$",
    ] {
        assert_eq!(check_name(n), Err(NameIssue::Reserved))
    }
    for prefix in ["COM", "LPT"] {
        for n in "123456789¹²³".chars() {
            assert_eq!(
                check_name(&format!("{prefix}{n}.txt")),
                Err(NameIssue::Reserved)
            )
        }
    }
    for n in ["COM0", "古い時計の謎", "LPT10"] {
        check_name(n).unwrap()
    }
    for n in ["", ".", "..", "末尾 ", "末尾.", "  "] {
        assert!(check_name(n).is_err())
    }
    assert_eq!(check_name("a/b"), Err(NameIssue::Invalid('/')));
    let full = "名".repeat(80);
    check_name(&full).unwrap();
    assert_eq!(check_name(&(full.clone() + "a")), Err(NameIssue::TooLong));
    assert_eq!(available(&HashSet::from([full.clone()]), &full), None);
}
#[test]
fn location_and_collisions() {
    let tmp = Temp::new();
    let p = &tmp.0;
    for name in ["無題", "無題 2", "無題 3"] {
        assert_eq!(unique(p, "無題").unwrap(), name);
        fs::create_dir(p.join(name)).unwrap()
    }
    fs::write(p.join("Book"), "").unwrap();
    let r = inspect(p, "book", false, ".probe");
    assert!(r.duplicate);
    assert_eq!(r.suggestion.as_deref(), Some("book 2"));
    let missing = p.join("new");
    assert_eq!(
        inspect(&missing, "a", false, "probe").parent,
        Some(PlaceIssue::Missing)
    );
    assert!(inspect(&missing, "a", true, "probe").parent.is_none());
    assert!(!missing.exists());
    assert_eq!(
        inspect(&p.join("Book"), "a", true, "probe").parent,
        Some(PlaceIssue::NotDirectory)
    );
    for invalid in [PathBuf::from("relative"), p.join("..")] {
        let r = inspect(&invalid, "CON", true, "probe");
        assert_eq!(r.name, Some(NameIssue::Reserved));
        assert_eq!(r.parent, Some(PlaceIssue::InvalidPath));
    }
}
#[cfg(unix)]
#[test]
fn read_only_if_enforced() {
    use std::os::unix::fs::PermissionsExt;
    let tmp = Temp::new();
    let p = &tmp.0;
    let original = fs::metadata(p).unwrap().permissions();
    fs::set_permissions(p, fs::Permissions::from_mode(0o555)).unwrap();
    let denied = fs::create_dir(p.join("control")).is_err();
    let result = inspect(p, "a", false, "probe");
    fs::set_permissions(p, original).unwrap();
    if denied {
        assert_eq!(result.parent, Some(PlaceIssue::NotWritable))
    }
}
#[derive(Default, Deserialize, Serialize)]
struct Settings {
    recent: Vec<Entry>,
    parent: Option<PathBuf>,
    #[serde(flatten)]
    extra: serde_json::Map<String, serde_json::Value>,
}
#[test]
fn compatible_settings_and_recent() {
    let tmp = Temp::new();
    let p = tmp.0.join("settings.json");
    assert!(load_settings::<Settings>(&p).unwrap().0.recent.is_empty());
    let data = serde_json::json!({"recent":[{"path":"old","name":"作品","last":7}],"parent":"home","pan":true});
    fs::write(&p, data.to_string()).unwrap();
    let (mut s, backup) = load_settings::<Settings>(&p).unwrap();
    assert!(backup.is_none());
    save_settings(&p, &s).unwrap();
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&fs::read(&p).unwrap()).unwrap(),
        data
    );
    let r = &mut s.recent;
    let mut e = r[0].clone();
    e.path = tmp.0.clone();
    opened(r, e.clone());
    assert!(r[0].missing(&["marker"]));
    fs::write(tmp.0.join("marker"), "").unwrap();
    assert!(!r[0].missing(&["missing", "marker"]));
    update(r, &tmp.0, "変更".into(), 9);
    assert_eq!(r[0].name, "変更");
    relocate(r, Path::new("old"), e);
    assert_eq!(r.len(), 1);
    assert_eq!(r[0].last, 9);
    remove(r, &tmp.0);
    assert!(r.is_empty());
}
#[test]
fn consecutive_corruption_and_read_error() {
    let tmp = Temp::new();
    let p = tmp.0.join("settings.json");
    let mut copies = vec![];
    for bad in [vec![255], vec![b'{']] {
        fs::write(&p, &bad).unwrap();
        let (s, backup) = load_settings::<Settings>(&p).unwrap();
        assert!(s.recent.is_empty());
        assert!(!p.exists());
        copies.push((backup.unwrap(), bad));
    }
    for (copy, bad) in copies {
        assert_eq!(fs::read(copy).unwrap(), bad)
    }
    fs::create_dir(&p).unwrap();
    assert!(load_settings::<Settings>(&p).is_err());
    assert!(p.is_dir());
}
#[cfg(windows)]
#[test]
fn locked_settings_are_neither_overwritten_nor_misdiagnosed() {
    use std::os::windows::fs::OpenOptionsExt;
    let tmp = Temp::new();
    let file = tmp.0.join("settings.json");
    fs::write(&file, b"{}").unwrap();
    let lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&file)
        .unwrap();
    assert!(load_settings::<Settings>(&file).is_err());
    assert!(save_settings(&file, &Settings::default()).is_err());
    drop(lock);
    assert_eq!(fs::read(&file).unwrap(), b"{}");
    fs::write(&file, b"{").unwrap();
    // 読み取りだけを共有し、退避のための名前変更を拒否する。
    let lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(&file)
        .unwrap();
    assert!(load_settings::<Settings>(&file).is_err());
    drop(lock);
    assert_eq!(fs::read(&file).unwrap(), b"{");
    assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 1);
}
#[test]
fn settings_survive_a_stop_between_the_two_names() {
    let tmp = Temp::new();
    let file = tmp.0.join("settings.json");
    let extra = |file: &Path| load_settings::<Settings>(file).unwrap().0.extra.len();
    fs::write(&file, br#"{"recent":[],"zoom":2}"#).unwrap();
    assert_eq!(extra(&file), 1);
    keep(&file).unwrap();
    fs::remove_file(&file).unwrap();
    assert_eq!(extra(&file), 1);
    // 次に保存できたら控えは消え、設定を消した人には初めの設定が出る。
    save_settings(&file, &Settings::default()).unwrap();
    fs::remove_file(&file).unwrap();
    assert_eq!(extra(&file), 0);
}
#[cfg(windows)]
#[test]
fn refused_settings_are_put_aside() {
    let tmp = Temp::new();
    let file = tmp.0.join("settings.json");
    fs::write(&file, br#"{"recent":[],"zoom":2}"#).unwrap();
    patient::REFUSE.set(true);
    let saved = save_settings(&file, &Settings::default());
    patient::REFUSE.set(false);
    saved.unwrap();
    let (now, _) = load_settings::<Settings>(&file).unwrap();
    assert!(now.extra.is_empty());
    assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 1);
}
#[test]
fn copy_cleanup_and_exclusions() {
    let tmp = Temp::new();
    let src = tmp.0.join("original");
    let dest = tmp.0.join("copy");
    fs::create_dir_all(src.join("sub")).unwrap();
    fs::write(src.join("sub/a"), "keep").unwrap();
    fs::write(src.join("lock"), "").unwrap();
    duplicate(&src, &dest, |p| p.ends_with("lock")).unwrap();
    assert!(!dest.join("lock").exists());
    assert!(duplicate(&src, &dest, |_| false).is_err());
    assert_eq!(fs::read(dest.join("sub/a")).unwrap(), b"keep");
    let failed = tmp.0.join("failed");
    assert!(
        duplicate(&src, &failed, |p| {
            if p.ends_with("a") {
                fs::remove_file(p).unwrap()
            }
            false
        })
        .is_err()
    );
    assert!(!failed.exists());
    assert!(duplicate(&src, &src.join("nested"), |_| false).is_err());
}
#[test]
fn refuses_links() {
    let tmp = Temp::new();
    let src = tmp.0.join("src");
    let dest = tmp.0.join("dest");
    fs::create_dir(&src).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&tmp.0, src.join("link")).unwrap();
    #[cfg(windows)]
    {
        let target = tmp.0.join("target");
        fs::create_dir(&target).unwrap();
        assert!(
            std::process::Command::new("cmd")
                .current_dir(&src)
                .args(["/d", "/c", "mklink", "/J", "link", "..\\target"])
                .status()
                .unwrap()
                .success()
        );
    }
    assert_eq!(
        duplicate(&src, &dest, |_| false).unwrap_err().kind(),
        ErrorKind::Unsupported
    );
    assert!(!dest.exists());
}
#[test]
fn copies_one_file() {
    let tmp = Temp::new();
    let src = tmp.0.join("曲.theo");
    let dest = tmp.0.join("曲 2.theo");
    fs::write(&src, "中身").unwrap();
    duplicate_file(&src, &dest).unwrap();
    assert_eq!(fs::read_to_string(&dest).unwrap(), "中身");
    // 写しを直しても、元は変わらない。
    fs::write(&dest, "直した").unwrap();
    assert_eq!(fs::read_to_string(&src).unwrap(), "中身");
    let kind = |r: io::Result<()>| r.unwrap_err().kind();
    assert_eq!(kind(duplicate_file(&src, &dest)), ErrorKind::AlreadyExists);
    assert_eq!(kind(duplicate_file(&src, &src)), ErrorKind::AlreadyExists);
    assert_eq!(fs::read_to_string(&dest).unwrap(), "直した");
    assert_eq!(
        kind(duplicate_file(&tmp.0, &tmp.0.join("x"))),
        ErrorKind::InvalidInput
    );

    let other = tmp.0.join("曲 3.theo");
    let unsupported = |_: &Path, _: &Path| Err(ErrorKind::Unsupported.into());
    copy_file(&mut &b"abc"[..], &other, unsupported).unwrap();
    assert_eq!(fs::read(&other).unwrap(), b"abc");
    // 写す間に同じ名前ができたら、上書きしない。
    let taken = tmp.0.join("曲 4.theo");
    let race = |_: &Path, to: &Path| {
        fs::write(to, "先客")?;
        Err(ErrorKind::Unsupported.into())
    };
    let result = copy_file(&mut &b"abc"[..], &taken, race);
    assert_eq!(kind(result), ErrorKind::AlreadyExists);
    assert_eq!(fs::read_to_string(&taken).unwrap(), "先客");

    struct Broken;
    impl io::Read for Broken {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(ErrorKind::StorageFull.into())
        }
    }
    let failed = tmp.0.join("曲 5.theo");
    let result = copy_file(&mut Broken, &failed, unsupported);
    assert_eq!(kind(result), ErrorKind::StorageFull);
    assert!(!failed.exists());
    assert_eq!(fs::read_dir(&tmp.0).unwrap().count(), 4);
}
#[test]
fn pending_failed_and_missing_receipt() {
    let tmp = Temp::new();
    let p = tmp.0.join("work");
    fs::create_dir(&p).unwrap();
    let (tx, rx) = mpsc::channel();
    let job = MoveJob::with(p.clone(), move |_| {
        rx.recv().unwrap();
        Err(MoveIssue::Denied(io::Error::from_raw_os_error(5)))
    });
    assert!(job.poll().is_none());
    assert!(job.wait(Duration::from_millis(1)).is_none());
    tx.send(()).unwrap();
    assert!(matches!(
        job.wait(Duration::from_secs(5)),
        Some(Err(MoveIssue::Denied(e))) if e.raw_os_error() == Some(5)
    ));
    assert!(p.exists());
    let job = MoveJob::with(p, |p| {
        fs::rename(p, p.with_extension("mock"))?;
        Err(io::Error::from(ErrorKind::Other).into())
    });
    assert!(matches!(job.wait(Duration::from_secs(5)), Some(Ok(None))));
}
#[test]
#[ignore = "実際のごみ箱を使うため手動で実行"]
fn real_roundtrip() {
    let tmp = Temp::new();
    let p = tmp.0.join("work");
    fs::create_dir(&p).unwrap();
    fs::write(p.join("marker"), "ok").unwrap();
    let ticket = MoveJob::start(p.clone())
        .wait(Duration::from_secs(60))
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(!p.exists());
    fs::write(&p, "occupied").unwrap();
    assert!(matches!(
        ticket.restore(&["marker"]),
        Err(MoveIssue::Occupied)
    ));
    fs::remove_file(&p).unwrap();
    ticket.restore(&["marker"]).unwrap();
    assert_eq!(fs::read(p.join("marker")).unwrap(), b"ok");
}
#[test]
#[ignore = "実際のごみ箱を使うため手動で実行"]
fn real_roundtrip_of_one_file() {
    let tmp = Temp::new();
    let p = tmp.0.join("曲.theo");
    fs::write(&p, "音").unwrap();
    let ticket = MoveJob::start(p.clone())
        .wait(Duration::from_secs(60))
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(!p.exists());
    fs::write(&p, "別の曲").unwrap();
    assert!(matches!(ticket.restore(&[]), Err(MoveIssue::Occupied)));
    fs::remove_file(&p).unwrap();
    ticket.restore(&[]).unwrap();
    assert_eq!(fs::read_to_string(&p).unwrap(), "音");
}
#[test]
fn stamps_never_repeat() {
    let all: Vec<u64> = std::thread::scope(|s| {
        let runs: Vec<_> = (0..4)
            .map(|_| s.spawn(|| (0..5000).map(|_| stamp()).collect::<Vec<_>>()))
            .collect();
        runs.into_iter().flat_map(|r| r.join().unwrap()).collect()
    });
    assert_eq!(all.iter().collect::<HashSet<_>>().len(), all.len());
}

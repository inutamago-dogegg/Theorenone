use super::*;
use std::{
    process::{Child, Command},
    time::{Duration, SystemTime},
};
const ID: &str = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const B: &str = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const C: &str = "cccccccc-cccc-cccc-cccc-cccccccccccc";
struct Temp(PathBuf);
impl Temp {
    fn new(label: &str) -> Self {
        let path = std::env::temp_dir().join(format!("shelf-{}-{label}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn shelf(&self) -> Shelf {
        Shelf::open(self.0.join("clips"), "筆").unwrap()
    }
    fn refs(&self) -> PathBuf {
        self.0.join("refs")
    }
    fn seed(&self) {
        let req = json!({"id":ID,"offset":0,"info":{"id":ID,"version":1,"size":3,"ext":"txt"}});
        stream::chunk(&self.refs(), &req, b"abc").unwrap();
        stream::finish(&self.refs(), &req).unwrap();
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
fn item() -> Value {
    json!({"title":"題","memo":"秘密","created":"昨日","tags":["分類"],"snapshot":{"format":"theo-structure","version":1,"work":{"title":"作品","kind":"本"},"nodes":[{"id":"a","type":"unknown","text":"本文","extra":42},{"id":"b"}],"edges":[{"from":"a","to":"b","kind":"new","other":true}],"moves":[{"what":"動作"}],"gaps":["未詳"],"other":{"key":3}}})
}
#[test]
fn location() {
    assert!(default_dir().unwrap().ends_with("Theo Clips"))
}
#[test]
fn old_bytes() {
    let t = Temp::new("bytes");
    let s = t.shelf();
    t.seed();
    let info = br#"{"ext":"txt","id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","size":3,"version":1}"#;
    let clip=r#"{"ext":"txt","id":"bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb","size":3,"tool":"筆","version":1}"#.as_bytes();
    assert_eq!(fs::read(t.refs().join(ID).join("info.json")).unwrap(), info);
    s.add(&t.refs(), ID, B, None).unwrap();
    assert_eq!(fs::read(s.dir.join(B).join("clip.json")).unwrap(), clip);
    assert_eq!(
        fs::read(s.dir.join(B).join("original.txt")).unwrap(),
        b"abc"
    );
    fs::create_dir(s.dir.join(ID)).unwrap();
    fs::write(s.dir.join(ID).join("clip.json"), info).unwrap();
    fs::write(s.dir.join(ID).join("original.txt"), b"abc").unwrap();
    s.copy(&t.refs(), ID, C).unwrap();
    assert_eq!(load(&t.refs(), C, false).unwrap().1, b"abc");
}
#[test]
fn round_trip() {
    let t = Temp::new("round");
    let s = t.shelf();
    let mut v = item();
    v["title"] = json!("長い題".repeat(4096));
    v["origin"] = json!("notion:取り込み元");
    v["cameFrom"] = json!({"tool":"元","unknown":42});
    s.snapshot(&t.refs(), ID, v.clone(), None).unwrap();
    v["id"] = json!(ID);
    v["version"] = json!(1);
    v["tool"] = json!("筆");
    assert_eq!(s.info(ID).unwrap(), v);
    assert_eq!(
        fs::read(s.dir.join(ID).join("clip.json")).unwrap(),
        serde_json::to_vec(&v).unwrap()
    );
    let origin = Origin {
        tool: "別".into(),
        work: Some("番号".into()),
        item: None,
        version: None,
    };
    s.snapshot(&t.refs(), B, v, Some(&origin)).unwrap();
    assert_eq!(
        s.info(B).unwrap()["cameFrom"],
        json!({"tool":"別","work":"番号"})
    );
    t.seed();
    s.add(&t.refs(), ID, C, Some(&origin)).unwrap();
    assert_eq!(
        s.info(C).unwrap()["cameFrom"],
        s.info(B).unwrap()["cameFrom"]
    );
    assert_eq!(s.info(B).unwrap()["origin"], "notion:取り込み元");
}
#[test]
fn failures() {
    let t = Temp::new("fail");
    let s = t.shelf();
    assert!(s.list().unwrap().items.is_empty());
    assert!(matches!(s.info(ID), Err(Error::Missing(_))));
    assert_eq!(s.info(".."), Err(Error::Invalid));
    for ptr in [
        "",
        "/snapshot",
        "/snapshot/work",
        "/snapshot/nodes/0",
        "/snapshot/work/scope",
    ] {
        let mut v = item();
        if ptr.ends_with("scope") {
            v["snapshot"]["work"]["scope"] = json!("private")
        } else {
            v.pointer_mut(ptr).unwrap()["private"] = json!(true)
        }
        assert_eq!(s.snapshot(&t.refs(), ID, v, None), Err(Error::Private));
    }
    let mut v = item();
    v["snapshot"]["nodes"] = json!([]);
    assert_eq!(s.snapshot(&t.refs(), ID, v, None), Err(Error::Invalid));
    let mut v = item();
    v["snapshot"]["extra"] = json!("x".repeat(LIMIT));
    assert!(matches!(
        s.snapshot(&t.refs(), ID, v, None),
        Err(Error::TooLarge(_))
    ));
    assert!(!s.dir.exists());
    let p = t.0.join("file");
    fs::write(&p, "").unwrap();
    assert!(matches!(Shelf::open(&p, "筆"), Err(Error::Place(_))));
    let lost = Shelf::open(t.0.join("none/clips"), "筆").unwrap();
    assert!(matches!(
        lost.snapshot(&t.refs(), ID, item(), None),
        Err(Error::Place(_))
    ));
    for (kind, want) in [
        (io::ErrorKind::StorageFull, Error::Full(p.clone())),
        (io::ErrorKind::PermissionDenied, Error::Denied(p.clone())),
        (io::ErrorKind::Other, Error::Io(p.clone())),
    ] {
        assert_eq!(Error::at(&p, kind.into()), want);
    }
    assert_eq!(
        io::Error::from(Error::Private).kind(),
        io::ErrorKind::InvalidData
    );
    let mut v = item();
    v["snapshot"]["nodes"][0]["citation"] = json!({"sourceId":ID});
    assert!(s.snapshot(&t.refs(), ID, v, None).is_err());
    assert_eq!(fs::read_dir(&s.dir).unwrap().count(), 0);
    s.snapshot(&t.refs(), ID, item(), None).unwrap();
    assert!(matches!(
        s.snapshot(&t.refs(), ID, item(), None),
        Err(Error::Exists(_))
    ));
}
#[test]
fn failed_write_cleans_only_its_stage() {
    let t = Temp::new("full");
    let s = t.shelf();
    let other = stage::begin(&s.dir, B).unwrap();
    let result = stage::publish(&s.dir, ID, |part| {
        let file = part.join("original.txt");
        fs::write(&file, b"a").unwrap();
        Err(Error::at(&file, io::ErrorKind::StorageFull.into()))
    });
    assert!(matches!(result, Err(Error::Full(_))));
    assert!(other.is_dir());
    assert_eq!(fs::read_dir(&s.dir).unwrap().count(), 1);
    assert!(matches!(
        s.snapshot(&t.refs(), B, item(), None),
        Err(Error::Unfinished(_))
    ));
    assert!(other.is_dir());
}
#[test]
fn listing() {
    let t = Temp::new("list");
    let s = t.shelf();
    for id in [ID, B, C] {
        s.snapshot(&t.refs(), id, item(), None).unwrap();
    }
    let mut v = s.info(ID).unwrap();
    v["snapshot"]["version"] = json!(2);
    fs::write(s.dir.join(ID).join("clip.json"), encode(&v).unwrap()).unwrap();
    fs::write(s.dir.join(B).join("clip.json"), b"{").unwrap();
    s.hide(B).unwrap();
    fs::write(
        s.dir.join(C).join("clip.json"),
        encode(&json!({"version":2,"id":C})).unwrap(),
    )
    .unwrap();
    for name in ["invalid", &format!(".{ID}.part")] {
        fs::create_dir(s.dir.join(name)).unwrap();
    }
    let list = s.list().unwrap();
    assert_eq!(list.items.len(), 1);
    assert_eq!(list.unreadable.len(), 2);
    assert_eq!(list.items[0].links, vec![[0, 1]]);
    assert!(
        list.unreadable
            .iter()
            .any(|u| u.id == B && u.removed && matches!(u.reason, Error::Corrupt(_)))
    );
    assert!(
        list.unreadable
            .iter()
            .any(|u| u.id == C && !u.removed && matches!(u.reason, Error::Newer(_)))
    );
    assert!(matches!(
        s.restore_asset(&t.refs(), ID, B, C),
        Err(Error::Newer(_))
    ));
    let read = |op: &str| -> Value {
        serde_json::from_slice(
            &transfer(&t.refs(), &s.dir, json!({"op":op}), vec![], "筆").unwrap(),
        )
        .unwrap()
    };
    let data = read("shelf");
    assert_eq!(data["items"], read("list"));
    assert_eq!(data["unreadable"].as_array().unwrap().len(), 2);
    for word in ["秘密", "本文", "動作", "未詳"] {
        assert!(!data.to_string().contains(word))
    }
}
fn set_time(p: &Path, time: SystemTime) {
    #[cfg(windows)]
    let f = {
        use std::os::windows::fs::OpenOptionsExt;
        fs::File::options()
            .access_mode(0x100)
            .custom_flags(0x02000000)
            .open(p)
            .unwrap()
    };
    #[cfg(not(windows))]
    let f = fs::File::open(p).unwrap();
    f.set_modified(time).unwrap();
}
fn age(p: &Path) {
    if p.is_dir() {
        for e in fs::read_dir(p).unwrap() {
            age(&e.unwrap().path())
        }
    }
    set_time(p, SystemTime::now() - Duration::from_secs(90000))
}
#[test]
fn newest_descendant() {
    let t = Temp::new("age");
    let s = t.shelf();
    let old = s.dir.join(format!(".{B}.123-4.old"));
    let part = s.dir.join(format!(".{ID}.part"));
    fs::create_dir_all(&old).unwrap();
    fs::create_dir_all(part.join("nested")).unwrap();
    let file = part.join("nested/file");
    fs::write(&file, b"x").unwrap();
    age(&s.dir);
    set_time(&file, SystemTime::now() + Duration::from_secs(100));
    assert!(matches!(
        s.snapshot(&t.refs(), ID, item(), None),
        Err(Error::Unfinished(_))
    ));
    assert!(file.exists());
    assert!(!old.exists());
    age(&part);
    s.snapshot(&t.refs(), ID, item(), None).unwrap();
}
fn child(t: &Temp, mode: &str) -> Child {
    Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "shelf::checks::worker"])
        .env("SHELF_CHILD", &t.0)
        .env("SHELF_MODE", mode)
        .env("REF_COPY_TEST", t.shelf().dir)
        .env("REF_COPY_STEP", mode)
        .spawn()
        .unwrap()
}
#[test]
fn worker() {
    let Some(dir) = std::env::var_os("SHELF_CHILD") else {
        return;
    };
    let dir = PathBuf::from(dir);
    assert_eq!(dir.parent().unwrap(), std::env::temp_dir());
    assert!(
        dir.file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("shelf-")
    );
    let s = Shelf::open(dir.join("clips"), "筆").unwrap();
    let root = dir.join("refs");
    let mode = std::env::var("SHELF_MODE").unwrap();
    if matches!(mode.as_str(), "0" | "50" | "same") {
        fs::write(dir.join(format!("ready-{}", std::process::id())), []).unwrap();
        while !dir.join("go").exists() {
            std::thread::sleep(Duration::from_millis(5))
        }
        if mode == "same" {
            match s.snapshot(&root, ID, item(), None) {
                Ok(()) => (),
                Err(Error::Unfinished(_) | Error::Exists(_)) => std::process::exit(74),
                Err(e) => panic!("{e:?}"),
            }
        } else {
            let start = mode.parse::<u32>().unwrap();
            for n in start..start + 50 {
                s.snapshot(
                    &root,
                    &format!("{n:08x}-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
                    item(),
                    None,
                )
                .unwrap();
            }
        }
    } else {
        let mut v = item();
        v["snapshot"]["nodes"][0]["citation"] = json!({"sourceId":ID});
        s.snapshot(&root, ID, v, None).unwrap();
        panic!("中断位置に届かなかった");
    }
}
#[test]
fn concurrent() {
    for (label, a, b) in [("hundred", "0", "50"), ("race", "same", "same")] {
        let t = Temp::new(label);
        let mut children = [child(&t, a), child(&t, b)];
        for _ in 0..1000 {
            if children
                .iter()
                .all(|c| t.0.join(format!("ready-{}", c.id())).exists())
            {
                break;
            }
            std::thread::sleep(Duration::from_millis(10))
        }
        fs::write(t.0.join("go"), []).unwrap();
        let mut codes = children
            .each_mut()
            .map(|c| c.wait().unwrap().code().unwrap());
        codes.sort();
        assert_eq!(codes, if a == b { [0, 74] } else { [0, 0] });
        let list = t.shelf().list().unwrap();
        assert_eq!(list.items.len(), if a == b { 1 } else { 100 });
        assert!(list.unreadable.is_empty());
    }
}
#[test]
fn crashes() {
    for step in [
        "copying",
        "assets",
        "writing",
        "snapshot",
        "before",
        "published",
    ] {
        let t = Temp::new(step);
        t.seed();
        let s = t.shelf();
        assert_eq!(child(&t, step).wait().unwrap().code(), Some(73));
        let list = s.list().unwrap();
        assert!(list.unreadable.is_empty());
        assert_eq!(list.items.len(), usize::from(step == "published"));
        if step == "published" {
            s.restore_asset(&t.refs(), ID, ID, B).unwrap();
            assert_eq!(load(&t.refs(), B, false).unwrap().1, b"abc");
            continue;
        }
        let part = s.dir.join(format!(".{ID}.part"));
        assert!(matches!(
            s.snapshot(&t.refs(), ID, item(), None),
            Err(Error::Unfinished(_))
        ));
        age(&part);
        s.snapshot(&t.refs(), ID, item(), None).unwrap();
        assert_eq!(s.list().unwrap().items.len(), 1);
    }
}
#[cfg(any(unix, windows))]
#[test]
fn links() {
    let t = Temp::new("link");
    let s = t.shelf();
    fs::create_dir(&s.dir).unwrap();
    let dest = t.refs();
    fs::create_dir(&dest).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&dest, s.dir.join(ID)).unwrap();
    #[cfg(windows)]
    {
        let status = Command::new("cmd")
            .current_dir(&t.0)
            .args(["/D", "/C", "mklink", "/J"])
            .arg(format!(r"clips\{ID}"))
            .arg("refs")
            .status();
        if !matches!(status,Ok(ref v) if v.success()) {
            eprintln!("ジャンクションを作れないため省略 {status:?}");
            return;
        }
    }
    assert!(matches!(s.info(ID), Err(Error::Link(_))));
    assert!(matches!(s.hide(ID), Err(Error::Link(_))));
}
#[cfg(windows)]
#[test]
fn held() {
    use std::os::windows::fs::OpenOptionsExt;
    let t = Temp::new("held");
    let s = t.shelf();
    let part = s.dir.join(format!(".{ID}.part"));
    fs::create_dir_all(&part).unwrap();
    let path = part.join("held");
    fs::write(&path, b"x").unwrap();
    age(&part);
    let f = fs::File::options()
        .read(true)
        .share_mode(0)
        .open(&path)
        .unwrap();
    s.snapshot(&t.refs(), B, item(), None).unwrap();
    assert!(path.exists());
    let release = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(150));
        drop(f)
    });
    crate::patient::rename_dir(&part, &s.dir.join(ID)).unwrap();
    release.join().unwrap();
}

#[test]
fn abort_removes_only_one_partial_transfer() {
    let t = Temp::new("abort");
    t.seed();
    let root = t.refs();
    let part = |id: &str, offset: u64| json!({"id":id,"offset":offset,"info":{"id":id,"version":1,"size":3,"ext":"txt"}});
    for id in [B, C] {
        stream::chunk(&root, &part(id, 0), b"x").unwrap();
    }
    let partial = root.join(format!(".{B}.part"));
    assert!(partial.is_dir());
    stream::abort(&root, B).unwrap();
    assert!(!partial.try_exists().unwrap());
    stream::chunk(&root, &part(C, 1), b"yz").unwrap();
    stream::finish(&root, &part(C, 1)).unwrap();
    assert_eq!(load(&root, C, false).unwrap().1, b"xyz");
    assert_eq!(load(&root, ID, false).unwrap().1, b"abc");
}

#[test]
fn transfer_with_cancel_keeps_shelf_and_cleans_destination() {
    let t = Temp::new("cancel-transfer");
    t.seed();
    let s = t.shelf();
    let refs = t.refs();
    s.add(&refs, ID, B, None).unwrap();
    let before = load(&s.dir, B, true).unwrap();
    let names = |dir: &Path| {
        fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect::<std::collections::BTreeSet<_>>()
    };
    let original = [names(&refs), names(&s.dir)];
    let req = json!({"op":"copy","clip":true,"id":B,"newId":C});
    let result = transfer_with(&refs, &s.dir, req, vec![], "筆", &mut |done, total| {
        done < total
    });
    assert_eq!(result, Err(Error::Cancelled));
    assert_eq!(load(&s.dir, B, true).unwrap(), before);
    assert_eq!([names(&refs), names(&s.dir)], original);
}

#[test]
fn progress_and_cancel() {
    const SIZE: usize = 5 * 1024 * 1024 + 3;
    let t = Temp::new("progress");
    let s = t.shelf();
    let refs = t.refs();
    let dir = refs.join(ID);
    fs::create_dir_all(&dir).unwrap();
    let body: Vec<u8> = (0..SIZE).map(|n| (n % 251) as u8).collect();
    fs::write(dir.join("original.mp4"), &body).unwrap();
    let info = json!({"id":ID,"version":1,"ext":"mp4","size":SIZE});
    fs::write(dir.join("info.json"), encode(&info).unwrap()).unwrap();
    let mut structure = item();
    structure["snapshot"]["nodes"][0]["citation"] = json!({"sourceId":ID});
    s.add(&refs, ID, B, None).unwrap();
    s.snapshot(&refs, C, structure.clone(), None).unwrap();
    let new = "dddddddd-dddd-dddd-dddd-dddddddddddd";
    let names = |p: &Path| {
        let mut v: Vec<_> = fs::read_dir(p)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        v.sort();
        v
    };
    let before = (names(&s.dir), names(&refs));
    let run = |op: usize, f: Progress<'_>| match op {
        0 => s.add_with(&refs, ID, new, None, f),
        1 => s.copy_with(&refs, B, new, f),
        2 => s.snapshot_with(&refs, new, structure.clone(), None, f),
        _ => s.restore_asset_with(&refs, C, ID, new, f),
    };
    for op in 0..4 {
        // 途中でも、最後の一回でも、取りやめれば何も残らない。
        for last in [false, true] {
            let result = run(op, &mut |done, total| {
                assert_eq!(total, SIZE as u64);
                // last なら最後だけ、そうでなければ途中だけで止める。
                (done == total) != last
            });
            // 速いディスクでは途中の知らせがないことがある。
            if last {
                assert_eq!(result, Err(Error::Cancelled));
            } else if result.is_ok() {
                let root = if op % 2 == 0 { &s.dir } else { &refs };
                fs::remove_dir_all(root.join(new)).unwrap();
            }
            assert_eq!((names(&s.dir), names(&refs)), before);
        }
        let mut seen = vec![];
        run(op, &mut |done, total| {
            seen.push((done, total, std::time::Instant::now()));
            true
        })
        .unwrap();
        assert_eq!(seen.last().unwrap().0, SIZE as u64);
        assert_eq!(seen.iter().filter(|x| x.0 == x.1).count(), 1);
        let part = &seen[..seen.len() - 1];
        assert!(part.is_sorted_by(|a, b| a.0 < b.0 && b.2 - a.2 >= Duration::from_millis(100)));
        let root = if op % 2 == 0 { &s.dir } else { &refs };
        fs::remove_dir_all(root.join(new)).unwrap();
    }
    assert_eq!(fs::read(dir.join("original.mp4")).unwrap(), body);
    assert_eq!(load(&s.dir, B, true).unwrap().1, body);
    // 途中の知らせは時計に任せず、直接確かめる。
    let mut seen = vec![];
    let mut tell = |done, _| {
        seen.push(done);
        done < 3
    };
    let mut watch = Watch::new(Some(&mut tell));
    watch.total = 10;
    watch.step(1).unwrap();
    watch.last -= Duration::from_millis(100);
    watch.step(1).unwrap();
    watch.step(1).unwrap();
    watch.last -= Duration::from_millis(100);
    assert_eq!(watch.step(1), Err(Error::Cancelled));
    assert_eq!(seen, [2, 4]);
    // 写す物がなくても、終わりは知らせる。
    let mut ends = vec![];
    s.snapshot_with(&refs, new, item(), None, &mut |a, b| {
        ends.push((a, b));
        true
    })
    .unwrap();
    assert_eq!(ends, [(0, 0)]);
}
#[test]
fn git_does_not_pick_up_the_shelf() {
    let t = Temp::new("git");
    let s = t.shelf();
    s.snapshot(&t.refs(), ID, item(), None).unwrap();
    let ignore = s.dir.join(".gitignore");
    assert_eq!(fs::read_to_string(&ignore).unwrap(), "*\n");
    let listing = s.list().unwrap();
    assert_eq!((listing.items.len(), listing.unreadable.len()), (1, 0));
    // 作品の側には足さない。持ち主が直した書き方も変えない。
    fs::write(&ignore, "").unwrap();
    s.copy(&t.refs(), ID, B).unwrap_err();
    s.snapshot(&t.refs(), B, item(), None).unwrap();
    assert_eq!(fs::read_to_string(&ignore).unwrap(), "");
    assert!(!t.refs().join(".gitignore").exists());
}

use super::*;
use std::{
    process::{Child, Command},
    thread,
    time::{Duration, Instant, SystemTime},
};

const ID: &str = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const B: &str = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const C: &str = "cccccccc-cccc-cccc-cccc-cccccccccccc";

struct Case(PathBuf);
impl Case {
    fn new(label: &str, ext: &str) -> Self {
        let root =
            std::env::temp_dir().join(format!("shelf-update-{}-{label}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let case = Self(root);
        let refs = case.0.join("refs");
        let mut req = json!({"id":B,"offset":0,"info":{"id":B,"version":1,"size":4,"ext":ext}});
        stream::chunk(&refs, &req, b"ab").unwrap();
        req["offset"] = json!(2);
        stream::chunk(&refs, &req, b"cd").unwrap();
        stream::finish(&refs, &req).unwrap();
        case.shelf().add(&refs, B, ID, None).unwrap();
        case
    }
    fn shelf(&self) -> Shelf {
        Shelf::open(self.0.join("clips"), "筆").unwrap()
    }
    fn spawn(&self, mode: &str) -> Child {
        Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "shelf::update_tests::worker"])
            .env("SHELF_UPDATE_DIR", &self.0)
            .env("SHELF_UPDATE_MODE", mode)
            .spawn()
            .unwrap()
    }
}
impl Drop for Case {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

fn wait(path: &Path) {
    let start = Instant::now();
    while !path.exists() {
        assert!(start.elapsed() < Duration::from_secs(20), "{path:?}");
        thread::sleep(Duration::from_millis(5));
    }
}

pub(crate) fn pause(path: &Path, step: &str) {
    if std::env::var("SHELF_UPDATE_MODE").as_deref() == Ok(step) {
        let dir = PathBuf::from(std::env::var_os("SHELF_UPDATE_DIR").unwrap());
        assert_eq!(path, dir.join("clips").join(ID).join("clip.json"));
        fs::write(dir.join("paused"), []).unwrap();
        wait(&dir.join("release"));
    }
}

#[test]
fn worker() {
    let Some(dir) = std::env::var_os("SHELF_UPDATE_DIR") else {
        return;
    };
    let dir = PathBuf::from(dir);
    assert_eq!(dir.parent().unwrap(), std::env::temp_dir());
    assert!(
        dir.file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("shelf-update-")
    );
    let mode = std::env::var("SHELF_UPDATE_MODE").unwrap();
    let s = Shelf::open(dir.join("clips"), "別").unwrap();
    let (mut v, seen) = s.inspect(ID).unwrap();
    if matches!(mode.as_str(), "left" | "right") {
        v[mode.as_str()] = json!(true);
        fs::write(dir.join(&mode), []).unwrap();
        wait(&dir.join("go"));
        // 混んだPCでは、相手の番が長引くことがある。使用中なら、同じ印のままやり直す。
        let start = Instant::now();
        loop {
            match s.update(ID, &seen, v.clone()) {
                Ok(_) => break,
                Err(Error::Changed(_)) => std::process::exit(71),
                Err(Error::Busy(_)) if start.elapsed() < Duration::from_secs(30) => (),
                Err(e) => panic!("{e:?}"),
            }
        }
    } else {
        v["memo"] = json!("後".repeat(1000));
        s.update(ID, &seen, v).unwrap();
        panic!("中断できなかった");
    }
}

#[test]
fn two_writers() {
    for n in 0..20 {
        let t = Case::new(&format!("race-{n}"), "txt");
        let mut children = [t.spawn("left"), t.spawn("right")];
        for key in ["left", "right"] {
            wait(&t.0.join(key));
        }
        fs::write(t.0.join("go"), []).unwrap();
        let codes = children
            .each_mut()
            .map(|c| c.wait().unwrap().code().unwrap());
        let retry = match codes {
            [0, 71] => "right",
            [71, 0] => "left",
            _ => panic!("{codes:?}"),
        };
        let s = t.shelf();
        let (mut v, seen) = s.inspect(ID).unwrap();
        assert!(v.get(retry).is_none());
        v[retry] = json!(true);
        s.update(ID, &seen, v).unwrap();
        let saved = s.info(ID).unwrap();
        assert_eq!(saved["left"], true);
        assert_eq!(saved["right"], true);
    }
}

#[test]
fn killed_writer() {
    for step in ["writing", "before", "after"] {
        let t = Case::new(step, "txt");
        let s = t.shelf();
        let (mut expected, seen) = s.inspect(ID).unwrap();
        let mut child = t.spawn(step);
        wait(&t.0.join("paused"));
        if step == "before" {
            let start = Instant::now();
            let result = s.update(ID, &seen, expected.clone());
            let elapsed = start.elapsed();
            assert!(matches!(result, Err(Error::Busy(_))));
            assert!((Duration::from_millis(1900)..Duration::from_secs(4)).contains(&elapsed));
        }
        child.kill().unwrap();
        child.wait().unwrap();
        if step == "after" {
            expected["memo"] = json!("後".repeat(1000));
        }
        let (v, mark) = s.inspect(ID).unwrap();
        assert_eq!(v, expected);
        let list = s.list().unwrap();
        assert_eq!((list.items.len(), list.unreadable.len()), (1, 0));
        expected["memo"] = json!("再開");
        let start = Instant::now();
        s.update(ID, &mark, expected).unwrap();
        assert!(start.elapsed() < Duration::from_secs(2));
        assert_eq!(fs::read_dir(&s.dir).unwrap().count(), 2);
    }
}

#[test]
fn fields_and_raw_mark() {
    let t = Case::new("fields", "txt");
    let s = t.shelf();
    let path = s.dir.join(ID).join("clip.json");
    let old = s.info(ID).unwrap();
    let raw = serde_json::to_vec_pretty(&old).unwrap();
    fs::write(&path, &raw).unwrap();
    let (_, seen) = s.inspect(ID).unwrap();
    assert!(seen.starts_with("sha256:") && seen.len() == 71);
    assert_eq!(s.update(ID, &seen, old.clone()).unwrap(), seen);
    assert_eq!(fs::read(&path).unwrap(), raw);
    for key in [
        "id", "version", "ext", "size", "tool", "cameFrom", "snapshot",
    ] {
        let mut v = old.clone();
        v[key] = Value::Null;
        assert_eq!(s.update(ID, &seen, v), Err(Error::Invalid));
    }
    for (key, value) in [("private", json!(true)), ("scope", json!("private"))] {
        let mut v = old.clone();
        v[key] = value;
        assert_eq!(s.update(ID, &seen, v), Err(Error::Private));
    }
    let mut v = old.clone();
    v["extra"] = json!("x".repeat(LIMIT));
    assert!(matches!(
        s.update(ID, &seen, v.clone()),
        Err(Error::TooLarge(_))
    ));
    v["extra"] = json!({"nested":[1,2]});
    let next = s.update(ID, &seen, v.clone()).unwrap();
    assert_eq!(s.inspect(ID).unwrap(), (v, next.clone()));
    assert_eq!(
        s.update(ID, &seen, old.clone()),
        Err(Error::Changed(path.clone()))
    );
    s.update(ID, &next, old.clone()).unwrap();
    assert_eq!(s.info(ID).unwrap(), old);
    s.hide(ID).unwrap();
    assert!(matches!(s.inspect(ID), Err(Error::Missing(_))));
    assert!(matches!(
        s.update(ID, &seen, old.clone()),
        Err(Error::Missing(_))
    ));
    s.show(ID).unwrap();
    fs::write(path, br#"{"version":2}"#).unwrap();
    assert!(matches!(s.update(ID, &seen, old), Err(Error::Newer(_))));
}

#[test]
fn citations_and_origin() {
    let t = Case::new("structure", "txt");
    let s = t.shelf();
    let refs = t.0.join("refs");
    let item = json!({"cameFrom":{"tool":"元"},"snapshot":{"format":"theo-structure","version":1,
        "nodes":[{"citation":{"sourceId":B}},{"id":"x"}]}});
    s.snapshot(&refs, C, item, None).unwrap();
    let (mut v, seen) = s.inspect(C).unwrap();
    for key in ["snapshot", "cameFrom"] {
        let mut bad = v.clone();
        bad.as_object_mut().unwrap().remove(key);
        assert_eq!(s.update(C, &seen, bad), Err(Error::Invalid));
    }
    let mut bad = v.clone();
    bad["cameFrom"]["tool"] = json!("別");
    assert_eq!(s.update(C, &seen, bad), Err(Error::Invalid));
    for source in [json!(ID), Value::Null] {
        let mut bad = v.clone();
        bad["snapshot"]["nodes"][0]["citation"]["sourceId"] = source;
        assert_eq!(s.update(C, &seen, bad), Err(Error::Invalid));
    }
    let mut bad = v.clone();
    bad["snapshot"]["nodes"][0]["scope"] = json!("private");
    assert_eq!(s.update(C, &seen, bad), Err(Error::Private));
    v["snapshot"]["nodes"].as_array_mut().unwrap().reverse();
    v["snapshot"]["nodes"][0]["text"] = json!("追記");
    s.update(C, &seen, v.clone()).unwrap();
    assert_eq!(s.info(C).unwrap(), v);
    s.restore_asset(&refs, C, B, ID).unwrap();
    assert_eq!(load(&refs, ID, false).unwrap().1, b"abcd");
}

#[test]
fn media_and_transfer() {
    for ext in ["gif", "mov"] {
        let t = Case::new(ext, ext);
        let s = t.shelf();
        let refs = t.0.join("refs");
        let call = |req| -> Value {
            serde_json::from_slice(&transfer(&refs, &s.dir, req, vec![], "別").unwrap()).unwrap()
        };
        let mut read = call(json!({"op":"inspect","id":ID}));
        assert_eq!(read["info"]["ext"], ext);
        read["info"]["title"] = json!("見出し");
        let saved = call(json!({"op":"update","id":ID,"seen":read["mark"],"info":read["info"]}));
        assert_eq!(saved, json!({"mark":s.inspect(ID).unwrap().1}));
        assert_ne!(saved["mark"], read["mark"]);
        assert_eq!(s.list().unwrap().items[0].title.as_deref(), Some("見出し"));
        s.copy(&refs, ID, C).unwrap();
        let (info, body) = load(&refs, C, false).unwrap();
        assert_eq!(info["ext"], ext);
        assert_eq!(body, b"abcd");
    }
}

#[test]
fn stale_files() {
    let t = Case::new("clean", "txt");
    let s = t.shelf();
    let dir = s.dir.join(ID);
    let old = dir.join(".store-123-4.tmp");
    let recent = dir.join(".store-123-5.tmp");
    let other = dir.join(".store-note.tmp");
    for p in [&old, &other] {
        fs::File::create_new(p)
            .unwrap()
            .set_modified(SystemTime::now() - Duration::from_secs(90000))
            .unwrap();
    }
    fs::write(&recent, []).unwrap();
    let (mut v, seen) = s.inspect(ID).unwrap();
    v["title"] = json!("新");
    s.update(ID, &seen, v).unwrap();
    assert!(!old.exists() && recent.exists() && other.exists());
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 4);
    assert_eq!(fs::read_dir(&s.dir).unwrap().count(), 2);
}

#[cfg(any(unix, windows))]
#[test]
fn linked_info() {
    let t = Case::new("link", "txt");
    let s = t.shelf();
    let (v, seen) = s.inspect(ID).unwrap();
    let path = s.dir.join(ID).join("clip.json");
    let target = t.0.join("other");
    fs::rename(&path, &target).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&target, &path).unwrap();
    #[cfg(windows)]
    if let Err(e) = std::os::windows::fs::symlink_file(&target, &path) {
        if e.raw_os_error() == Some(1314) {
            return;
        }
        panic!("{e}");
    }
    assert!(matches!(s.inspect(ID), Err(Error::Link(_))));
    assert!(matches!(s.update(ID, &seen, v), Err(Error::Link(_))));
}

#[test]
fn readers_during_changes() {
    let t = Case::new("threads", "txt");
    let s = t.shelf();
    let (base, seen) = s.inspect(ID).unwrap();
    let version = |n: usize| {
        let mut v = base.clone();
        v["title"] = json!(n.to_string());
        v["memo"] = json!(format!("{n}:").repeat(1000));
        v
    };
    s.update(ID, &seen, version(0)).unwrap();
    let out = t.0.join("out");
    let barrier = std::sync::Barrier::new(4);
    thread::scope(|scope| {
        scope.spawn(|| {
            barrier.wait();
            for n in 1..=40 {
                loop {
                    let result = s
                        .inspect(ID)
                        .and_then(|(_, mark)| s.update(ID, &mark, version(n)));
                    match result {
                        Ok(_) => break,
                        Err(Error::Missing(_) | Error::Busy(_)) => {
                            thread::sleep(Duration::from_millis(1))
                        }
                        Err(e) => panic!("{e:?}"),
                    }
                }
            }
        });
        scope.spawn(|| {
            barrier.wait();
            for _ in 0..20 {
                // 混んだパソコンでは、部品の約束どおり「使用中」が返る。
                while let Err(e) = s.hide(ID) {
                    assert!(matches!(e, Error::Busy(_)), "{e:?}");
                }
                while let Err(e) = s.show(ID) {
                    assert!(matches!(e, Error::Busy(_)), "{e:?}");
                }
                thread::sleep(Duration::from_millis(2));
            }
        });
        scope.spawn(|| {
            barrier.wait();
            for _ in 0..60 {
                let list = s.list().unwrap();
                for item in list.items {
                    assert_eq!(item.id, ID);
                    assert!(item.title.unwrap().parse::<usize>().unwrap() <= 40);
                }
                for bad in list.unreadable {
                    assert!(matches!(bad.reason, Error::Missing(_)));
                }
            }
        });
        barrier.wait();
        let mut copied = 0;
        for _ in 0..60 {
            match s.copy(&out, ID, ID) {
                Ok(()) => {
                    copied += 1;
                    let (v, body) = load(&out, ID, false).unwrap();
                    let n = v["title"].as_str().unwrap().parse::<usize>().unwrap();
                    assert!(n <= 40);
                    assert_eq!(v, version(n));
                    assert_eq!(body, b"abcd");
                    fs::remove_dir_all(out.join(ID)).unwrap();
                }
                Err(Error::Missing(_) | Error::Corrupt(_)) => assert!(!out.join(ID).exists()),
                Err(e) => panic!("{e:?}"),
            }
            assert!(!out.join(format!(".{ID}.part")).exists());
            thread::sleep(Duration::from_millis(1));
        }
        assert!(copied > 0);
    });
    assert_eq!(s.info(ID).unwrap(), version(40));
    s.copy(&out, ID, ID).unwrap();
    assert_eq!(
        load(&out, ID, false).unwrap(),
        (version(40), b"abcd".to_vec())
    );
}

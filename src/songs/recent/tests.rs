use super::*;
use std::io::Write;
struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}
struct Fake;
impl Bin for Fake {
    type Ticket = (PathBuf, Vec<u8>);
    const AVAILABLE: bool = true;
    fn send(&self, path: &Path) -> io::Result<Option<Self::Ticket>> {
        let data = fs::read(path)?;
        fs::remove_file(path)?;
        Ok(Some((path.to_owned(), data)))
    }
    fn restore(&self, t: &Self::Ticket) -> io::Result<()> {
        fs::File::create_new(&t.0)?.write_all(&t.1)
    }
}
#[test]
fn names_and_copy() {
    let t = Temp::new();
    let dir = &t.0;
    for title in [
        "CON",
        "COM1",
        "LPT9.曲",
        "曲.  ",
        " /?* ",
        "...",
        &"日本語".repeat(200),
    ] {
        let name = candidate(dir, title, "theo").unwrap();
        assert!(check_name(name.trim_end_matches(".theo")).is_ok());
    }
    for ext in ["theo", "theopack"] {
        let p = dir.join(format!("曲.{ext}"));
        fs::write(&p, b"\0\xff\r\n").unwrap();
        let target = dir.join(format!("曲 2.{ext}"));
        change(
            &mut Vec::<Removed<()>>::new(),
            vec![p.clone()],
            "duplicate",
            &id(&p),
            None,
            |list| {
                assert_eq!(list, [target.clone(), p.clone()]);
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"\0\xff\r\n");
        assert!(copy_checked(&p, &target, b"x", || Ok(())).is_err());
        assert_eq!(fs::read(&target).unwrap(), b"\0\xff\r\n");
        let third = dir.join(candidate(dir, "曲", ext).unwrap());
        assert_eq!(third, dir.join(format!("曲 3.{ext}")));
        assert!(copy_checked(&p, &third, b"old", || Ok(())).is_err());
        assert!(!third.exists());
        assert!(copy_checked(&p, &third, b"\0\xff\r\n", || Err(io::Error::other("busy"))).is_err());
        assert!(!third.exists());
    }
}
#[test]
fn undo_and_relocate() {
    let t = Temp::new();
    let a = t.0.join("あ.theo");
    let b = t.0.join("い.theo");
    let c = t.0.join("う.theo");
    fs::write(&b, b"song").unwrap();
    let index = t.0.join("recent-songs.json");
    fs::write(&index, serde_json::to_vec(&[&a, &b, &c]).unwrap()).unwrap();
    let removed = Mutex::new(vec![]);
    let session = Mutex::new(vec![]);
    let moving = Mutex::new(None);
    let run = |action: &str, key: &str, active: Option<&str>, new: Option<PathBuf>| {
        if matches!(action, "trash" | "restore") {
            return movement::run(&Fake, &session, &removed, &moving, action,
                &json!({"id":key,"active":active}), &index);
        }
        let (_, list) = snapshot(&index, &[])?;
        change(&mut removed.lock().unwrap(), list, action, key, new, |next| {
            fs::write(&index, serde_json::to_vec(next)?)
        })
    };
    assert!(run("trash", &id(&b), Some(&id(&b)), None).is_err());
    assert!(run("trash", &id(&a), None, None).is_err());
    assert!(run("duplicate", &id(&a), None, None).is_err());
    let first = run("remove", &id(&a), None, None).unwrap();
    let second = run("trash", &id(&b), None, None).unwrap();
    assert!(!b.exists());
    fs::write(&b, b"other").unwrap();
    let ticket = second["focus"].as_str().unwrap();
    assert!(run("restore", ticket, None, None).is_err());
    assert_eq!(fs::read(&b).unwrap(), b"other");
    fs::remove_file(&b).unwrap();
    run("restore", ticket, None, None).unwrap();
    assert_eq!(fs::read(&b).unwrap(), b"song");
    run("restore", first["focus"].as_str().unwrap(), None, None).unwrap();
    let new = t.0.join("新.theo");
    let root = t.0.join("history");
    let number = crate::song_number::open(&root, &a, b"moved").unwrap();
    fs::write(&new, b"moved").unwrap();
    run("relocate", &id(&a), None, Some(new.clone())).unwrap();
    assert_eq!(
        crate::song_number::open(&root, &new, b"moved").unwrap(),
        number
    );
    assert_eq!(snapshot(&index, &[]).unwrap().1, vec![new, b, c]);
}
#[test]
fn concurrent_update() {
    let t = Temp::new();
    let index = t.0.join("recent-songs.json");
    let a = t.0.join("a.theo");
    fs::write(&index, b"[]").unwrap();
    let guard = lock(&index).unwrap();
    assert!(lock(&index).is_err());
    drop(guard);
    assert!(edit("remove", &json!({"id":id(&a)}), &index, None, vec![a]).is_err());
    assert_eq!(fs::read(index).unwrap(), b"[]");
}


struct NoReceipt<F>(F);
impl<F: Fn(&Path) -> io::Result<()>> Bin for NoReceipt<F> {
    type Ticket = ();
    const AVAILABLE: bool = true;
    fn send(&self, path: &Path) -> io::Result<Option<()>> {
        (self.0)(path)?;
        Ok(None)
    }
    fn restore(&self, _: &()) -> io::Result<()> {
        panic!("no receipt")
    }
}

#[test]
fn moving_allows_save_and_merges_latest_list() {
    let t = Temp::new();
    let index = t.0.join("recent-songs.json");
    let a = t.0.join("a.theo");
    let b = t.0.join("b.theo");
    let c = t.0.join("c.theo");
    let tmp = t.0.join(".copy-12-34.tmp");
    fs::write(&tmp, b"partial").unwrap();
    assert!(extension(&tmp).is_err());
    assert_eq!(candidate(&t.0, "a", "theo").unwrap(), "a.theo");
    for path in [&a, &b, &c] {
        fs::write(path, b"old").unwrap();
    }
    fs::write(&index, serde_json::to_vec(&[&a, &c, &b, &tmp]).unwrap()).unwrap();
    let session = Mutex::new(vec![]);
    let removed = Mutex::new(vec![]);
    let moving = Mutex::new(None);
    let meta = json!({"id":id(&a)});
    let unchanged = NoReceipt(|_: &Path| Ok(()));
    assert!(movement::run(&unchanged, &session, &removed, &moving, "trash", &meta, &index).is_err());
    assert!(a.exists());
    let save = |path: &Path| {
        let data = format!("{}\nnew", json!({"id":id(path),"version":id(b"old".as_slice())}));
        handle_in("save", data.as_bytes(), &index, &mut session.lock().unwrap())
    };
    let bin = NoReceipt(|path: &Path| {
        let twice = NoReceipt(|_: &Path| -> io::Result<()> { panic!("sent twice") });
        assert!(movement::run(&twice, &session, &removed, &moving, "trash", &meta, &index).is_err());
        assert!(session.try_lock().is_ok());
        assert!(removed.try_lock().is_ok());
        assert!(lock(&index).is_ok());
        let list = handle_in("list", b"{}", &index, &mut session.lock().unwrap())?;
        assert!(!String::from_utf8(list).unwrap().contains(".copy-"));
        save(&b)?;
        fs::remove_file(path)
    });
    let result = movement::run(&bin, &session, &removed, &moving, "trash", &meta, &index).unwrap();
    assert!(result["message"].as_str().unwrap().contains("パソコンのごみ箱"));
    assert!(result["focus"].is_null() && removed.lock().unwrap().is_empty());
    assert_eq!(snapshot(&index, &[]).unwrap().1, vec![b.clone(), c]);
    assert_eq!(fs::read(&b).unwrap(), b"new");
    assert!(save(&a).is_err());
    assert!(!a.exists());
    fs::write(&a, b"other").unwrap();
    session.lock().unwrap().push(a.clone());
    assert!(save(&a).is_err());
    assert_eq!(fs::read(&a).unwrap(), b"other");
}

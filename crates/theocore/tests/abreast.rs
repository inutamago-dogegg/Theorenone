#![cfg(feature = "store")]
//! 並べて読んでも、確かめる内容と失敗の種類が一件ずつ読む時と同じこと。
use std::{fs, path::PathBuf};
use theocore::store::{Error, Files, Layout, Store};

const LAYOUT: Layout = Layout {
    workspace: ".tool",
    dirs: &["cards"],
    head: "head.json",
    accepts: |k| k == "head.json" || k.starts_with("cards/"),
    ephemeral: |_| false,
};
fn card(i: usize) -> String {
    format!("cards/{i:03}.txt")
}
struct Work(PathBuf);
impl Drop for Work {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}
fn work(name: &str) -> (Work, Store, Files) {
    let root = std::env::temp_dir().join(format!("abreast-{}-{name}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let mut files = Files::from([("head.json".into(), "{}".into())]);
    files.extend((0..200).map(|i| (card(i), format!("本文{i}"))));
    let mut store = Store::open(&root, LAYOUT, |_| Ok(Default::default())).unwrap();
    store.save(files.clone()).unwrap();
    (Work(root), store, files)
}

#[test]
fn changes_are_named_in_order() {
    let (dir, mut store, files) = work("changes");
    fs::write(dir.0.join(card(150)), "外").unwrap();
    fs::write(dir.0.join(card(20)), "外").unwrap();
    fs::remove_file(dir.0.join(card(90))).unwrap();
    let expected = [20, 90, 150].map(card);
    let (disk, changed) = store.refresh(files.keys().map(String::as_str)).unwrap();
    assert_eq!(changed, expected);
    assert_eq!(disk[&card(20)], "外");
    assert!(!disk.contains_key(&card(90)));
    let seen = store.stamp();
    let mut next = files.clone();
    next.insert(card(0), "直した".into());
    let result = store.commit_request(&seen, "依頼", "中身", None, next, String::new());
    assert!(matches!(result, Err(Error::Stale { changed: Some(names), .. }) if names == expected));
}

#[test]
fn the_first_failure_is_the_one_returned() {
    let (dir, mut store, files) = work("failure");
    fs::write(dir.0.join(card(170)), [0xff]).unwrap();
    fs::write(dir.0.join(card(40)), [0xff]).unwrap();
    fs::write(dir.0.join(card(30)), "外").unwrap();
    let all = |s: &mut Store| {
        s.refresh(files.keys().map(String::as_str))
            .map(|r| r.1)
            .unwrap_err()
    };
    assert!(matches!(all(&mut store), Error::Io(p, e)
        if p.ends_with("040.txt") && e.kind() == std::io::ErrorKind::InvalidData));
    let mut next: Files = files.keys().map(|k| (k.clone(), "次".into())).collect();
    assert!(matches!(store.save(next.clone()), Err(Error::Changed(k)) if k == card(30)));
    fs::write(dir.0.join(card(30)), &files[&card(30)]).unwrap();
    assert!(matches!(store.save(next.clone()), Err(Error::Io(p, _)) if p.ends_with("040.txt")));
    for i in [40, 170] {
        fs::write(dir.0.join(card(i)), &files[&card(i)]).unwrap();
    }
    next.insert("head.json".into(), "{}".into());
    store.save(next.clone()).unwrap();
    assert_eq!(fs::read_to_string(dir.0.join(card(199))).unwrap(), "次");
    assert_eq!(store.raw(), &next);
}

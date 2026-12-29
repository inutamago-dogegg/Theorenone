use super::*;
use std::{
    cell::Cell,
    io::{BufRead, BufReader},
    process::{Command, Stdio},
};
#[path = "../../tests/store_support/mod.rs"]
pub(crate) mod support;
use super::transaction::WRITTEN;
use support::*;
thread_local! {
static COUNT:Cell<usize>=const{Cell::new(0)};
static FAIL:Cell<usize>=const{Cell::new(0)};
}
fn watch(s: &mut Store, n: usize) {
    inject(n);
    s.on_step(check_step);
}
pub(crate) fn inject(n: usize) {
    COUNT.set(0);
    FAIL.set(n);
}
pub(crate) fn step() -> Result<()> {
    check_step(COUNT.get() + 1).at(Path::new("stage"))
}
fn check_step(n: usize) -> io::Result<()> {
    COUNT.set(n);
    if COUNT.get() == FAIL.get() {
        if std::env::var_os("THEO_STORE_CHILD").is_some() {
            println!("STOP {}", COUNT.get());
            io::stdout().flush().unwrap();
            loop {
                thread::park()
            }
        }
        return Err(io::ErrorKind::StorageFull.into());
    }
    Ok(())
}
#[test]
fn child() {
    let Some(p) = std::env::var_os("THEO_STORE_CHILD") else {
        return;
    };
    let p = Path::new(&p);
    if std::env::var("THEO_STORE_ACTION").unwrap() == "restore_from" {
        let n = std::env::var("THEO_STORE_STEP").unwrap().parse().unwrap();
        restore_from(p, n).unwrap();
        panic!("段階に未到達");
    }
    let mut s = open(p).unwrap();
    watch(
        &mut s,
        std::env::var("THEO_STORE_STEP").unwrap().parse().unwrap(),
    );
    match std::env::var("THEO_STORE_ACTION").unwrap().as_str() {
        "numbered" => {
            numbered(&mut s).unwrap();
        }
        "save" => s.save(data(true)).unwrap(),
        "extra1" => s.save(extra(1)).unwrap(),
        "extra2" => s.save(extra(2)).unwrap(),
        "blob" => {
            s.put_blob("bin", &b"abc"[..], "bin").unwrap();
        }
        _ => replace_file(&p.join("single"), Some(b"a"), b"b").unwrap(),
    }
    panic!("段階に未到達")
}
fn kill(p: &Path, action: &str, n: usize) {
    let mut c = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "store::failures::child", "--nocapture"])
        .env("THEO_STORE_CHILD", p)
        .env("THEO_STORE_STEP", n.to_string())
        .env("THEO_STORE_ACTION", action)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let found = BufReader::new(c.stdout.take().unwrap())
        .lines()
        .map_while(std::result::Result::ok)
        .any(|l| l.contains(&format!("STOP {n}")));
    if found {
        if action == "save" && n == 1 {
            assert!(matches!(open(p), Err(Error::Busy(..))));
        }
        c.kill().unwrap();
    }
    assert!(!c.wait().unwrap().success() && found, "{action} {n}");
}

fn numbered(s: &mut Store) -> Result<Confirmation> {
    s.commit_request(
        &stamp(L, &data(false)),
        "n",
        "body",
        None,
        data(true),
        "済".into(),
    )
}

/// 前の物を退かした直後に落ちた形。元の名前がなく、退かした物が残る。
#[test]
fn a_stop_between_the_two_names_is_recovered() {
    for name in [
        "project.json",
        "graph.json",
        "cards/1",
        ".theopuzzle/state.json",
    ] {
        let p = Folder::new();
        let mut s = Store::create(&p, L, data(false)).unwrap();
        // state.json も置き換える形にする。
        numbered(&mut s).unwrap();
        s.save(data(false)).unwrap();
        drop(s);
        // 確定した直後で止め、置き換え先の一つを退かす。
        kill(&p, "save", 3);
        let file = p.join(name);
        if file.exists() {
            fs::rename(&file, file.with_file_name("file~RF12ab34.TMP")).unwrap();
        }
        let s = open(&p).unwrap();
        assert_eq!(s.raw(), &data(true), "{name}");
        drop(s);
        assert_eq!(open(&p).unwrap().raw(), &data(true), "{name}");
    }
}

#[test]
fn numbered_recovery() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    watch(&mut s, 0);
    let expected = numbered(&mut s).unwrap();
    assert_eq!(COUNT.get(), 17);
    for n in 1..=17 {
        for crash in [true, false] {
            let dir = Folder::new();
            let mut original = Store::create(&dir, L, data(false)).unwrap();
            if crash {
                kill(&dir, "numbered", n);
            } else {
                watch(&mut original, n);
                assert!(matches!(numbered(&mut original), Err(Error::Full(..))));
                inject(0);
            }
            let mut reopened = open(&dir).unwrap();
            assert_eq!(reopened.raw(), &data(n >= 3));
            let status = reopened.request_status("n", None).unwrap();
            assert_eq!(
                status,
                if n >= 3 {
                    RequestStatus::Confirmed(expected.clone())
                } else {
                    RequestStatus::Unknown
                }
            );
            let retry = if crash { &mut reopened } else { &mut original };
            watch(retry, 0);
            assert_eq!(numbered(retry).unwrap(), expected);
            assert_eq!(COUNT.get(), if n >= 3 { 0 } else { 17 });
            assert_eq!(open(&dir).unwrap().raw(), &data(true));
            assert_eq!(Store::previous(&dir, L).unwrap(), data(false));
        }
    }
}
fn extra(count: usize) -> Files {
    let mut f = data(true);
    for name in ["second.json", "third.json"].iter().take(count) {
        f.insert((*name).into(), "{}".into());
    }
    f
}
fn extended(count: usize, steps: usize) {
    let (before, after) = (data(false), extra(count));
    for n in 1..=steps {
        let p = Folder::new();
        Store::create(&p, L, data(false)).unwrap();
        kill(&p, &format!("extra{count}"), n);
        assert_eq!(
            open(&p).unwrap().raw(),
            if n >= 3 { &after } else { &before }
        );
        let q = Folder::new();
        let mut s = Store::create(&q, L, data(false)).unwrap();
        watch(&mut s, n);
        assert!(matches!(s.save(after.clone()), Err(Error::Full(..))));
        inject(0);
        s.save(after.clone()).unwrap();
        assert_eq!(open(&q).unwrap().raw(), &after);
    }
}
#[test]
fn one_extra_file() {
    extended(1, 17);
}
#[test]
fn two_extra_files() {
    extended(2, 19);
}
#[test]
fn killed() {
    for n in 1..=15 {
        let p = Folder::new();
        Store::create(&p, L, data(false)).unwrap();
        kill(&p, "save", n);
        for _ in 0..2 {
            assert_eq!(open(&p).unwrap().raw(), &data(n >= 3));
        }
        assert_eq!(p.join("cards/2").exists(), n < 3);
        assert_eq!(p.join("cards/3").exists(), n >= 3);
        for k in ["staging", "commit.json"] {
            assert!(!p.join(L.workspace).join(k).exists());
        }
        if n >= 3 {
            assert_eq!(Store::previous(&p, L).unwrap(), data(false));
        }
    }
}
#[test]
fn retry() {
    for n in 1..=15 {
        let p = Folder::new();
        let mut s = Store::create(&p, L, data(false)).unwrap();
        watch(&mut s, n);
        assert!(matches!(s.save(data(true)), Err(Error::Full(..))));
        inject(0);
        s.save(data(true)).unwrap();
        assert_eq!(open(&p).unwrap().raw(), &data(true));
        assert_eq!(Store::previous(&p, L).unwrap(), data(false));
    }
}
#[test]
fn counts() {
    for count in 0..=2 {
        let p = Folder::new();
        let mut s = Store::create(&p, L, data(false)).unwrap();
        let f = extra(count);
        watch(&mut s, 0);
        s.save(f).unwrap();
        assert_eq!(COUNT.get(), 15 + 2 * count);
    }
}
#[test]
fn binary_steps() {
    for n in 1..=4 {
        let p = Folder::new();
        let s = Store::create(&p, L, data(false)).unwrap();
        let file = p.join("single");
        fs::write(&file, b"a").unwrap();
        kill(&p, "single", n);
        let expected = if n == 4 { b"b" } else { b"a" };
        assert_eq!(fs::read(&file).unwrap(), expected);
        inject(n);
        assert!(matches!(
            replace_file(&file, Some(expected), b"c"),
            Err(Error::Full(..))
        ));
        inject(0);
        replace_file(&file, Some(if n == 4 { b"c" } else { expected }), b"d").unwrap();
        kill(&p, "blob", n);
        let name = s.put_blob("bin", &b"abc"[..], "bin").unwrap();
        assert_eq!(fs::read(p.join("bin").join(name)).unwrap(), b"abc");
    }
}
#[test]
fn bytes() {
    let p = Folder::new();
    let mut s =
        Store::create(&p, L, Files::from([("project.json".into(), "前\n".into())])).unwrap();
    watch(&mut s, 3);
    s.save(Files::from([("project.json".into(), "後".into())]))
        .unwrap_err();
    assert_eq!(
        fs::read_to_string(p.join(".theopuzzle/commit.json")).unwrap(),
        "{\n  \"project.json\": \"後\"\n}\n"
    );
    inject(0);
    s.save(Files::from([("project.json".into(), "後".into())]))
        .unwrap();
    assert_eq!(
        fs::read_to_string(p.join(".theopuzzle/previous.json")).unwrap(),
        "{\n  \"project.json\": \"前\\n\"\n}\n"
    );
}

/// 確定した直後に落ち、開き直す前に同期が書き換えた形。後から来た本文を残し、書いていた本文は退避する。
#[test]
fn changes_made_while_stopped_are_not_overwritten() {
    // 3は確定した直後、9は途中まで置き換えた後。
    for n in [3, 9] {
        let p = Folder::new();
        Store::create(&p, L, data(false)).unwrap();
        kill(&p, "save", n);
        fs::write(p.join("cards/1"), "外").unwrap();
        // 消すはずだったカードも、外で書き足されていれば消さない。
        fs::write(p.join("cards/2"), "外2").unwrap();
        for first in [true, false] {
            let mut s = open(&p).unwrap();
            let mut expected = data(true);
            expected.insert("cards/1".into(), "外".into());
            assert_eq!(s.raw(), &expected, "{n}");
            assert_eq!(fs::read(p.join("cards/2")).unwrap(), "外2".as_bytes());
            let kept = p.join(L.workspace).join("damaged-1");
            assert_eq!(s.take_set_aside(), first.then(|| kept.clone()));
            assert_eq!(fs::read(kept.join("cards/1")).unwrap(), "後".as_bytes());
            assert!(!kept.join("project.json").exists());
            assert!(!kept.with_file_name("damaged-2").exists());
        }
    }
}
/// 開いたままの窓が確定をやり直す時も同じ。手元との食い違いは、いつもの保存と同じに知らせる。
#[test]
fn retry_does_not_overwrite_changes() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    watch(&mut s, 3);
    s.save(data(true)).unwrap_err();
    inject(0);
    fs::write(p.join("cards/1"), "外").unwrap();
    let mut next = data(true);
    next.insert("cards/1".into(), "その次".into());
    assert!(matches!(s.save(next), Err(Error::Changed(k)) if k == "cards/1"));
    assert_eq!(fs::read(p.join("cards/1")).unwrap(), "外".as_bytes());
}
/// 控えへ戻す途中で落ちた時は、退避済みの壊れた側を置き換えて続ける。
#[test]
fn interrupted_restore_continues() {
    for outside in [false, true] {
        let p = Folder::new();
        let mut s = Store::create(&p, L, data(false)).unwrap();
        s.save(data(true)).unwrap();
        drop(s);
        fs::write(p.join("cards/1"), "壊れた").unwrap();
        let root = p.to_path_buf();
        let mut first = true;
        // 確定の記録を置いたところで止めた形を、実際の復元が書く記録から作る。
        let mut log = Patch::new();
        Store::restore(&p, L, |files, _| {
            if std::mem::take(&mut first) {
                log = files
                    .iter()
                    .map(|(k, v)| (k.clone(), Some(v.clone())))
                    .collect();
            }
            Ok(vec!["cards/3".into()])
        })
        .unwrap();
        log.insert("cards/3".into(), None);
        for (k, v) in data(true) {
            fs::write(root.join(k), v).unwrap();
        }
        fs::write(p.join("cards/1"), if outside { "外" } else { "壊れた" }).unwrap();
        fs::remove_file(p.join("cards/2")).unwrap();
        fs::write(p.join(L.workspace).join("commit.json"), json(&log)).unwrap();
        let mut expected = data(false);
        if outside {
            expected.insert("cards/1".into(), "外".into());
        }
        assert_eq!(open(&p).unwrap().raw(), &expected);
        assert!(!p.join("cards/3").exists());
    }
}
const INTERNAL: [&str; 4] = ["commit.json", "previous.json", "previous.log", "state.json"];
fn tree(p: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
    let mut found = std::collections::BTreeMap::new();
    let mut dirs = vec![p.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        for e in fs::read_dir(dir).unwrap() {
            let path = e.unwrap().path();
            if path.is_dir() {
                dirs.push(path);
            } else {
                let name = path.strip_prefix(p).unwrap().to_owned();
                // 鍵は中身を持たず、Windowsでは持っている間に読めない。
                if !name.ends_with("lock") {
                    found.insert(name, fs::read(path).unwrap());
                }
            }
        }
    }
    found
}
/// 本体と、選んだ内部のファイルを壊す。戻り値は壊した直後の全てのファイル。
fn broken(p: &Path, which: usize) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
    let mut s = Store::create(p, L, data(false)).unwrap();
    s.save(data(true)).unwrap();
    s.save(data(false)).unwrap();
    s.commit_request(&s.stamp(), "n", "b", None, data(true), "済".into())
        .unwrap();
    drop(s);
    let bad = |n: usize| [&[255, 254][..], format!("壊{n}").as_bytes()].concat();
    fs::write(p.join("project.json"), bad(10)).unwrap();
    fs::write(p.join("cards/1"), bad(11)).unwrap();
    for (i, name) in INTERNAL.iter().enumerate() {
        if which & 1 << i != 0 {
            fs::write(p.join(L.workspace).join(name), bad(i)).unwrap();
        }
    }
    for name in [".theopuzzle/history/点", "bin/資料", "知らない名前"] {
        let path = p.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, name).unwrap();
    }
    tree(p)
}
fn point() -> Files {
    let mut files = data(false);
    files.insert("cards/1".into(), "昔".into());
    files
}
/// n番目の段階で止める。退避で写す一つずつと、確定の一つずつを続けて数える。
fn restore_from(p: &Path, n: usize) -> Result<PathBuf> {
    let mut s = Store::empty(p, L).unwrap();
    inject(n);
    s.on_step(|_| check_step(COUNT.get() + 1));
    let result = s.restore_files(point(), |_, _| Ok(vec!["cards/3".into()]));
    FAIL.set(0);
    result
}
/// 壊した時のバイトが、元の場所か退避先のどれかにある。
fn kept(p: &Path, before: &std::collections::BTreeMap<PathBuf, Vec<u8>>, which: usize) {
    let now = tree(p);
    for (name, data) in before {
        let found = now.values().any(|v| v == data);
        assert!(found, "{which} {}", name.display());
    }
}
fn restored(p: &Path, before: &std::collections::BTreeMap<PathBuf, Vec<u8>>, which: usize) {
    kept(p, before, which);
    assert_eq!(open(p).unwrap().raw(), &point());
    assert_eq!(Store::previous(p, L).unwrap(), point());
    let now = tree(p);
    assert!(!now.contains_key(Path::new("cards/3")));
    for name in [".theopuzzle/history/点", "bin/資料", "知らない名前"] {
        assert_eq!(now[Path::new(name)], name.as_bytes());
    }
    // 次の保存と、その控えも普段どおり。
    open(p).unwrap().save(data(true)).unwrap();
    assert_eq!(open(p).unwrap().raw(), &data(true));
    assert_eq!(Store::previous(p, L).unwrap(), point());
}
/// 内部のファイルのどれが壊れていても、一時点へ戻せる。どの段階で止まっても続けられる。
#[test]
fn restore_from_any_damage_and_any_stop() {
    for which in 0..16 {
        let p = Folder::new();
        let before = broken(&p, which);
        let archive = restore_from(&p, 0).unwrap();
        let steps = COUNT.get();
        for name in ["project.json", "cards/1", "cards/3"] {
            assert_eq!(
                fs::read(archive.join(name)).unwrap(),
                before[Path::new(name)]
            );
        }
        for (i, name) in INTERNAL.iter().enumerate() {
            if which & 1 << i != 0 {
                let name = Path::new(L.workspace).join(name);
                assert_eq!(fs::read(archive.join(&name)).unwrap(), before[&name]);
            }
        }
        restored(&p, &before, which);
        // 途中で止める方は、無傷、確定の記録だけ、控えだけ、全部で確かめる。
        if ![0, 1, 2, 15].contains(&which) {
            continue;
        }
        for n in 1..=steps {
            for again in [false, true] {
                let p = Folder::new();
                let before = broken(&p, which);
                assert!(restore_from(&p, n).is_err(), "{which} {n}");
                kept(&p, &before, which);
                if again || open(&p).is_err() {
                    restore_from(&p, 0).unwrap();
                }
                restored(&p, &before, which);
            }
        }
    }
}
#[test]
fn restore_from_continues_after_a_kill() {
    let p = Folder::new();
    broken(&p, 15);
    restore_from(&p, 0).unwrap();
    for n in 1..=COUNT.get() {
        let p = Folder::new();
        let before = broken(&p, 15);
        kill(&p, "restore_from", n);
        kept(&p, &before, 15);
        if open(&p).is_err() {
            restore_from(&p, 0).unwrap();
        }
        restored(&p, &before, 15);
    }
}
/// 戻せない時は、何も変えない。
#[test]
fn restore_from_refuses_without_change() {
    let p = Folder::new();
    let before = broken(&p, 15);
    let keep = |_: &mut Files, _: Option<&[u8]>| Ok(vec![]);
    let mut no_head = point();
    no_head.remove(L.head);
    let mut bad_name = point();
    bad_name.insert("../外".into(), "x".into());
    for files in [no_head, bad_name] {
        let result = Store::restore_from(&p, L, files, keep);
        assert!(matches!(result, Err(Error::Invalid(_))));
    }
    let result = Store::restore_from(&p, L, point(), |files, head| {
        assert_eq!(head.unwrap()[..2], [255, 254]);
        files.remove(L.head);
        Ok(vec![])
    });
    assert!(matches!(result, Err(Error::Invalid(_))));
    let result = Store::restore_from(&p, L, point(), |_, _| Err(Error::Newer(L.head.into())));
    assert!(matches!(result, Err(Error::Newer(_))));
    let lock = Store::empty(&p, L).unwrap().acquire().unwrap();
    let result = Store::restore_from(&p, L, point(), keep);
    assert!(matches!(result, Err(Error::Busy(..))));
    drop(lock);
    assert_eq!(tree(&p), before);
    // 新しい版が書いた記録は、壊れた物として扱わない。
    let state = p.join(L.workspace).join("state.json");
    fs::write(&state, r#"{"format":999}"#).unwrap();
    let before = tree(&p);
    let result = Store::restore_from(&p, L, point(), keep);
    assert!(matches!(result, Err(Error::Newer(_))), "{result:?}");
    assert_eq!(tree(&p), before);
}
/// 壊れた作品の履歴から読んだ時点へ戻し、同じ履歴を続けて使う。
#[cfg(feature = "history")]
#[test]
fn restore_from_history() {
    use crate::history::Options;
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    let (h, _) = s.history(Options::default());
    let id = h.named(&s, "昔".into()).unwrap();
    s.save(data(true)).unwrap();
    let files = h.reader().unwrap().read(&id, None).unwrap();
    drop((s, h));
    for name in INTERNAL {
        fs::write(p.join(L.workspace).join(name), [255]).unwrap();
    }
    fs::write(p.join("project.json"), [255]).unwrap();
    Store::restore_from(&p, L, files.clone(), |_, _| Ok(vec!["cards/3".into()])).unwrap();
    let mut s = open(&p).unwrap();
    for (k, v) in &files {
        assert_eq!(&s.raw()[k], v);
    }
    let (h, _) = s.history(Options::default());
    assert!(s.take_warning().is_none());
    assert!(h.reader().unwrap().list().iter().any(|e| e.id == id));
    s.save(data(true)).unwrap();
    h.saved(&s).unwrap();
    let seen = s.stamp();
    let back = h.restore(&mut s, &seen, &id).unwrap();
    assert_eq!(back.raw["cards/1"], "前");
}
/// 写している間は、ほかの窓の保存を待たせる。違う時点のカードを混ぜない。
#[cfg(feature = "works")]
#[test]
fn duplicate_is_one_moment() {
    let p = Folder::new();
    let work = p.join("作品");
    let mut s = Store::create(&work, L, data(false)).unwrap();
    // 前の保存が途中なら、そろえてから写す。
    watch(&mut s, 3);
    s.save(data(true)).unwrap_err();
    inject(0);
    let mut other = None;
    let mut seen = 0;
    let copy = p.join("写し");
    let s = std::cell::RefCell::new(s);
    let tried = std::cell::RefCell::new(&mut other);
    let count = std::cell::RefCell::new(&mut seen);
    Store::duplicate(&work, L, &copy, |_| {
        **count.borrow_mut() += 1;
        if **count.borrow() == 3 {
            **tried.borrow_mut() = Some(s.borrow_mut().save(data(false)));
        }
        false
    })
    .unwrap();
    assert!(matches!(other, Some(Err(Error::Busy(..)))));
    assert_eq!(open(&copy).unwrap().raw(), &data(true));
    s.into_inner().save(data(false)).unwrap();
    assert_eq!(open(&work).unwrap().raw(), &data(false));
    assert_eq!(open(&copy).unwrap().raw(), &data(true));
}

fn many(count: usize) -> Files {
    let mut f = data(false);
    for i in 1..=count {
        f.insert(format!("cards/{i}"), "本文".repeat(32));
    }
    f
}
/// 一文字ごとの保存で、作品全体を書き直さない。
#[test]
fn typing_writes_only_what_changed() {
    let mut totals = Vec::new();
    for count in [10, 1000] {
        let p = Folder::new();
        let mut f = many(count);
        let mut s = Store::create(&p, L, f.clone()).unwrap();
        let whole: usize = f.iter().map(|(k, v)| k.len() + v.len()).sum();
        f.insert("cards/5".into(), "始".into());
        s.save(f.clone()).unwrap();
        WRITTEN.set(0);
        for i in 0..300 {
            f.insert("cards/5".into(), format!("{}{i}", "本文".repeat(32)));
            s.save(f.clone()).unwrap();
        }
        // 一回に、変わった一枚の五倍まで。
        assert!(WRITTEN.get() < 300 * 5 * 200, "{}", WRITTEN.get());
        totals.push(WRITTEN.get());
        // 開き直した後の一回も同じ。
        let before = f.clone();
        let mut s = open(&p).unwrap();
        s.raw = f.clone();
        s.canonical = f.clone();
        WRITTEN.set(0);
        f.insert("cards/5".into(), "次".into());
        s.save(f).unwrap();
        assert!(WRITTEN.get() < 1000.min(whole), "{}", WRITTEN.get());
        assert_eq!(Store::previous(&p, L).unwrap(), before);
    }
    assert!(totals[1] < totals[0] * 11 / 10, "{totals:?}");
}
/// 控えの並びは増え続けず、どの一回の後でも直前の形へ戻せる。
#[test]
fn every_save_can_go_back_one() {
    let p = Folder::new();
    let mut last = data(false);
    let mut s = Store::create(&p, L, last.clone()).unwrap();
    let mut rebuilt = 0;
    let base = p.join(".theopuzzle/previous.json");
    let mut seen = Vec::new();
    for i in 0..60 {
        let mut next = last.clone();
        match i % 4 {
            0 => next.insert("cards/1".into(), format!("{i}{}", "長".repeat(20000))),
            1 => next.insert("cards/2".into(), i.to_string()),
            // 視点だけの保存は、直前の形を進めない。次の控えには入る。
            2 => next.insert(".theopuzzle/view.json".into(), i.to_string()),
            _ => match next.remove("extra.json") {
                None => next.insert("extra.json".into(), i.to_string()),
                old => old,
            },
        };
        let prior = Store::previous(&p, L).ok();
        s.save(next.clone()).unwrap();
        let now = Store::previous(&p, L).ok();
        assert_eq!(now, if i % 4 == 2 { prior } else { Some(last) }, "{i}");
        if i % 7 == 0 {
            s = open(&p).unwrap();
        }
        let data = fs::read(&base).unwrap();
        rebuilt += usize::from(data != seen);
        seen = data;
        assert!(p.join(".theopuzzle/previous.log").metadata().unwrap().len() < 600 * 1024);
        last = next;
    }
    assert!((2..6).contains(&rebuilt), "{rebuilt}");
}
/// 並びの書きかけ、欠け、写しとの食い違いで、控えが読めなくなったり混ざったりしない。
#[test]
fn a_damaged_journal_never_mixes() {
    for case in 0..5 {
        let p = Folder::new();
        let mut s = Store::create(&p, L, data(false)).unwrap();
        let mut states = vec![data(false)];
        for i in 0..3 {
            let mut next = data(false);
            next.insert("cards/1".into(), i.to_string());
            s.save(next.clone()).unwrap();
            states.push(next);
        }
        drop(s);
        let log = p.join(".theopuzzle/previous.log");
        let base = p.join(".theopuzzle/previous.json");
        let mut text = fs::read(&log).unwrap();
        let expected = match case {
            0 => {
                text.extend(b"0123");
                &states[2]
            }
            1 => {
                text.truncate(text.len() - 3);
                &states[1]
            }
            2 => {
                text[70] ^= 1;
                &states[0]
            }
            // 前の版は写しだけを書き換える。
            3 => {
                fs::write(&base, json(&data(true))).unwrap();
                &data(true)
            }
            _ => {
                text.clear();
                &states[0]
            }
        };
        fs::write(&log, &text).unwrap();
        assert_eq!(&Store::previous(&p, L).unwrap(), expected, "{case}");
        let mut s = open(&p).unwrap();
        assert_eq!(s.raw(), &states[3]);
        for i in 5..7 {
            let mut next = data(false);
            next.insert("cards/1".into(), i.to_string());
            s.save(next.clone()).unwrap();
            assert_eq!(&Store::previous(&p, L).unwrap(), states.last().unwrap());
            states.push(next);
        }
        drop(s);
        let kept = Store::restore(&p, L, |_, _| Ok(vec![])).unwrap();
        assert!(kept.is_dir());
        assert_eq!(open(&p).unwrap().raw(), &states[4]);
        // 戻した版は、一つのファイルでそのまま読める。
        assert_eq!(fs::read_to_string(&base).unwrap(), json(&states[4]));
    }
}
/// 前の版が確定した直後に落ちた作品も、同じ決まりで開く。
#[test]
fn an_older_commit_is_recovered() {
    let p = Folder::new();
    Store::create(&p, L, data(false)).unwrap();
    let mut log: Patch = data(true).into_iter().map(|(k, v)| (k, Some(v))).collect();
    log.insert("cards/2".into(), None);
    log.insert(".theopuzzle/previous.json".into(), Some(json(&data(false))));
    fs::write(p.join(".theopuzzle/commit.json"), json(&log)).unwrap();
    fs::write(p.join("graph.json"), "1,2,3").unwrap();
    fs::write(p.join("cards/2"), "外").unwrap();
    let s = open(&p).unwrap();
    assert_eq!(s.raw()["cards/1"], "後");
    assert_eq!(s.raw()["cards/2"], "外");
    assert_eq!(Store::previous(&p, L).unwrap(), data(false));
}

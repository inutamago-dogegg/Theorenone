use super::*;
use std::{
    cell::Cell,
    io::{BufRead, BufReader},
    process::{Command, Stdio},
};
#[path = "../../tests/store_support/mod.rs"]
pub(crate) mod support;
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
    assert_eq!(COUNT.get(), 19);
    for n in 1..=19 {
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
            assert_eq!(COUNT.get(), if n >= 3 { 0 } else { 19 });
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
    extended(1, 19);
}
#[test]
fn two_extra_files() {
    extended(2, 21);
}
#[test]
fn killed() {
    for n in 1..=17 {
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
    for n in 1..=17 {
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
        assert_eq!(COUNT.get(), 17 + 2 * count);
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
        "{\n  \".theopuzzle/previous.json\": \"{\\n  \\\"project.json\\\": \\\"前\\\\n\\\"\\n}\\n\",\n  \"project.json\": \"後\"\n}\n"
    );
    inject(0);
    s.save(Files::from([("project.json".into(), "後".into())]))
        .unwrap();
    assert_eq!(
        fs::read_to_string(p.join(".theopuzzle/previous.json")).unwrap(),
        "{\n  \"project.json\": \"前\\n\"\n}\n"
    );
}

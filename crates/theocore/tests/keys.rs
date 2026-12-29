#![cfg(feature = "keys")]
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Child, Command},
    sync::atomic::{AtomicUsize, Ordering},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use theocore::keys::*;

struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let time = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "keys-{}-{time}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }
    fn file(&self) -> PathBuf {
        self.0.join("keys.json")
    }
    fn read(&self) -> Value {
        serde_json::from_slice(&fs::read(self.file()).unwrap()).unwrap()
    }
    fn write(&self, v: Value) {
        fs::write(self.file(), v.to_string()).unwrap()
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
fn key(s: &str) -> Chord {
    s.parse().unwrap()
}
fn action(id: &str, keys: &[&str]) -> Action {
    Action {
        id: id.into(),
        name: id.into(),
        keys: keys.iter().map(|s| key(s)).collect(),
        words: vec![],
        scopes: vec![],
    }
}
fn table(actions: Vec<Action>) -> Table {
    Table {
        actions,
        overlays: vec![],
    }
}
fn open(dir: &Path, tool: &str) -> Keys {
    Keys::open(
        dir,
        tool,
        table(vec![
            common("undo").unwrap(),
            common("redo").unwrap(),
            action("spin", &["R", "T"]),
            action("draw", &["D"]),
        ]),
    )
    .unwrap()
}
fn find<'a>(k: &'a Keys, s: &str) -> Option<&'a str> {
    k.find(&key(s), &[GLOBAL], Focus::Open)
}
fn take(k: &mut Keys, id: &str, s: &str) {
    k.assign(id, vec![key(s)], Replace::Take).unwrap()
}

/// 変換する前のかなや英語で打っても、共通の操作が見つかる。
#[test]
fn common_actions_answer_to_what_people_type() {
    for (typed, id) in [
        ("もどす", "undo"),
        ("undo", "undo"),
        ("やりなおす", "redo"),
        ("ほぞん", "save"),
        ("ひらく", "open"),
        ("こぴー", "copy"),
        ("けす", "delete"),
        ("さいせい", "play"),
    ] {
        let a = common(id).unwrap();
        assert!(
            a.name.contains(typed) || a.words.iter().any(|w| w.contains(typed)),
            "{typed}"
        );
    }
}
#[test]
fn cases() {
    let t = Temp::new();
    let data: Value = serde_json::from_str(include_str!("keys-cases.json")).unwrap();
    for c in data["press"].as_array().unwrap() {
        let p = serde_json::from_value(c["platform"].clone()).unwrap();
        let press: Press = serde_json::from_value(c["press"].clone()).unwrap();
        let result = press.chord(p);
        assert_eq!(json!(result), c["out"], "{c}");
        if let Some(k) = result {
            assert_eq!(k.label(p), c["label"], "{c}");
            assert_eq!(key(&k.to_string()), k);
        }
    }
    let shared = data["common"].as_array().unwrap();
    let actions = || {
        table(
            shared
                .iter()
                .map(|c| serde_json::from_value(c["action"].clone()).unwrap())
                .collect(),
        )
    };
    let keys = Keys::open(&t.0, "ink", actions()).unwrap();
    for (row, c) in keys.all().iter().zip(shared) {
        assert_eq!(row.name, c["action"]["name"]);
        assert_eq!(json!(row.words), c["words"]);
        if row.id == "new" {
            let base = common("new").unwrap();
            assert_eq!(base.name, row.name);
            assert_eq!(base.words, row.words);
        }
    }
    for c in data["invalid"].as_array().unwrap() {
        let action = serde_json::from_value(c.clone()).unwrap();
        assert_eq!(
            Keys::open(&t.0, "ink", table(vec![action])).err(),
            Some(TableError::Common)
        );
    }
    for c in data["find"].as_array().unwrap() {
        let p = serde_json::from_value(c["platform"].clone()).unwrap();
        let mut k = Keys::open_for(
            &t.0,
            "ink",
            if c["common"] == true {
                actions()
            } else {
                serde_json::from_value(data["table"].clone()).unwrap()
            },
            p,
        )
        .unwrap();
        k.delegate_editing(c["delegate"].as_bool().unwrap_or(true));
        let scopes: Vec<&str> = c["scopes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s.as_str().unwrap())
            .collect();
        assert_eq!(
            k.find(
                &key(c["key"].as_str().unwrap()),
                &scopes,
                serde_json::from_value(c["focus"].clone()).unwrap()
            ),
            c["out"].as_str(),
            "{c}"
        );
        assert_eq!(
            json!(k.all())[0]["keys"][0]["key"],
            if c["common"] == true { "Delete" } else { "A" }
        );
    }
    assert!(fs::read_dir(&t.0).unwrap().next().is_none());
}
#[test]
fn syntax() {
    assert_eq!(key("shift+alt+mod+z").to_string(), "Mod+Alt+Shift+Z");
    for s in [
        "Shift+/",
        "Shift++",
        "Mod+",
        "Mod+Mod+A",
        "KeyA",
        "F0",
        "F25",
        "F01",
        "Win+Z",
        "Ctrl+Z",
        "Alt",
        "",
    ] {
        assert!(s.parse::<Chord>().is_err(), "{s}")
    }
    for (s, k) in [
        ("Ctrl+KeyZ", "Mod+Z"),
        ("Shift+Digit1", "Shift+1"),
        ("F24", "F24"),
        ("Space", "Space"),
        ("Delete", "Delete"),
        ("ArrowDown", "Down"),
    ] {
        assert_eq!(legacy(s), Some(key(k)))
    }
    for s in ["Slash", "Comma", "Ctrl+Equal", "F25", "Key1", "DigitA", "A"] {
        assert_eq!(legacy(s), None)
    }
}
#[test]
fn validation() {
    let t = Temp::new();
    let check = |v| Keys::open(&t.0, "ink", table(v)).err();
    for id in [
        "undo",
        "redo",
        "save",
        "save-as",
        "new",
        "open",
        "find",
        "commands",
        "cut",
        "copy",
        "paste",
        "duplicate",
        "delete",
        "select-all",
        "play",
        "fit",
        "fit-selection",
    ] {
        let mut a = common(id).unwrap();
        assert!(!a.words.is_empty());
        a.scopes.push("page".into());
        assert_eq!(check(vec![a.clone()]), None);
        a.name.clear();
        assert_eq!(check(vec![a.clone()]), None);
        a.keys.clear();
        assert_eq!(check(vec![a]), Some(TableError::Common));
    }
    let mut a = common("undo").unwrap();
    a.keys.clear();
    assert_eq!(check(vec![a]), Some(TableError::Common));
    let mut b = action("b", &["X"]);
    b.scopes.push(GLOBAL.into());
    assert_eq!(check(vec![b.clone()]), Some(TableError::Global));
    b.scopes = vec!["page".into()];
    assert_eq!(
        check(vec![b.clone(), action("a", &["X"])]),
        Some(TableError::Conflict)
    );
    let mut a = action("a", &["X"]);
    a.scopes = b.scopes.clone();
    assert_eq!(
        check(vec![a.clone(), b.clone()]),
        Some(TableError::Conflict)
    );
    a.scopes = vec!["canvas".into()];
    assert_eq!(check(vec![a, b]), None);
    assert_eq!(
        check(vec![action("a", &[]), action("a", &[])]),
        Some(TableError::Duplicate)
    );
}
#[test]
fn shared_and_local() {
    let t = Temp::new();
    let mut a = open(&t.0, "ink");
    let mut b = open(&t.0, "clay");
    take(&mut b, "undo", "U");
    let before = t.read();
    assert_eq!(
        a.assign("spin", vec![key("U")], Replace::Ask),
        Err(Error::Taken {
            key: key("U"),
            by: "undo".into()
        })
    );
    assert_eq!(before, t.read());
    take(&mut a, "spin", "U");
    assert_eq!(t.read()["common"], before["common"]);
    assert_eq!(find(&a, "U"), Some("spin"));
    assert_eq!(a.all()[0].lost[0].by, "spin");
    assert_eq!(find(&open(&t.0, "clay"), "U"), Some("undo"));
    a.reset("spin").unwrap();
    assert_eq!(find(&a, "U"), Some("undo"));
    a.reset("undo").unwrap();
    take(&mut a, "spin", "Mod+Z");
    assert_eq!(find(&open(&t.0, "clay"), "Mod+Z"), Some("undo"));
    a.reset("spin").unwrap();
    assert_eq!(find(&a, "Mod+Z"), Some("undo"));
    take(&mut a, "undo", "Mod+Y");
    assert_eq!(t.read()["common"]["redo"], json!(["Mod+Shift+Z"]));
    take(&mut a, "draw", "R");
    assert_eq!(t.read()["tools"]["ink"]["spin"], json!(["T"]));
    take(&mut a, "undo", "T");
    assert_eq!(t.read()["tools"]["ink"]["spin"], json!([]));
    take(&mut b, "draw", "V");
    a.reset_all().unwrap();
    assert!(b.refresh());
    assert!(!b.refresh());
    assert_eq!(find(&b, "V"), Some("draw"));
    assert_eq!(find(&b, "Mod+Z"), Some("undo"));
}

#[test]
fn priority_and_unknown_fields() {
    let t = Temp::new();
    t.write(
        json!({"version":1,"extra":7,"common":{"undo":["R"],"future":42},
        "tools":{"ink":{"spin":["R","E"],"draw":["E","G"],"other":false},"clay":{"spin":["bad"]}}}),
    );
    let mut a = open(&t.0, "ink");
    assert_eq!(find(&a, "R"), Some("spin"));
    assert_eq!(find(&a, "E"), Some("spin"));
    assert_eq!(find(&a, "G"), Some("draw"));
    assert_eq!(a.all()[3].lost[0].key, key("E"));
    assert_eq!(a.all()[3].lost[0].by, "spin");
    a.assign("spin", vec![key("R"), key("T")], Replace::Take)
        .unwrap();
    assert!(a.all()[2].changed);
    a.reset("spin").unwrap();
    assert_eq!(find(&a, "R"), Some("undo"));
    assert_eq!(find(&a, "T"), Some("spin"));
    take(&mut a, "undo", "Mod+Z");
    assert!(!a.all()[0].changed);
    assert_eq!(t.read()["tools"]["clay"]["spin"], json!(["bad"]));
    let mut b = open(&t.0, "clay");
    take(&mut b, "draw", "G");
    assert_eq!(t.read()["tools"]["clay"]["spin"], json!(["bad"]));
    a.reset_all().unwrap();
    let v = t.read();
    assert_eq!(v["common"], json!({"future":42}));
    assert_eq!(v["tools"]["ink"], json!({"other":false}));
    assert_eq!(v["extra"], 7);
}
#[test]
fn rejected() {
    let t = Temp::new();
    for p in [Platform::Windows, Platform::Linux, Platform::Mac] {
        let bad: &[&str] = if p == Platform::Mac {
            &["Mod+Q", "Mod+H", "Mod+M", "Mod+Tab", "Mod+Space"]
        } else {
            &["Alt+Tab", "Alt+F4", "Mod+Alt+Delete"]
        };
        for s in bad {
            t.write(json!({"version":1,"common":{"undo":[s]},"tools":{}}));
            let mut k =
                Keys::open_for(&t.0, "ink", table(vec![common("undo").unwrap()]), p).unwrap();
            assert_eq!(find(&k, s), None);
            assert!(matches!(
                k.assign("undo", vec![key(s)], Replace::Take),
                Err(Error::Reserved(_))
            ));
        }
    }
    let mut k = open(&t.0, "ink");
    assert_eq!(k.reset("unknown"), Err(Error::Unknown));
    assert_eq!(
        k.assign("spin", vec![key("r"), key("R")], Replace::Take),
        Err(Error::Duplicate)
    );
}
#[test]
fn recovery() {
    let t = Temp::new();
    let missing = t.0.join("absent");
    let mut k = open(&missing, "ink");
    assert!(!missing.exists());
    assert_eq!(k.assign("spin", vec![key("G")], Replace::Ask), Ok(()));
    assert_eq!(find(&open(&missing, "ink"), "G"), Some("spin"));
    t.write(json!({"version":1}));
    let mut k = open(&t.0, "ink");
    assert_eq!(k.health(), &Health::Good);
    take(&mut k, "undo", "G");
    take(&mut k, "spin", "H");
    assert_eq!(
        t.read(),
        json!({"version":1,"common":{"undo":["G"]},"tools":{"ink":{"spin":["H"]}}})
    );
    for raw in [
        "{",
        "[]",
        r#"{"version":0}"#,
        r#"{"version":1.5}"#,
        r#"{"version":1,"tools":[],"common":{}}"#,
    ] {
        fs::write(t.file(), raw).unwrap();
        let k = open(&t.0, "ink");
        let Health::Broken { kept: Some(path) } = k.health() else {
            panic!()
        };
        assert_eq!(fs::read_to_string(path).unwrap(), raw);
        assert_eq!(find(&k, "Mod+Z"), Some("undo"));
        assert!(!t.file().exists());
    }
    t.write(json!({"version":2,"common":{"undo":["B"]},"tools":[]}));
    let mut k = open(&t.0, "ink");
    assert_eq!(find(&k, "B"), Some("undo"));
    assert_eq!(k.health(), &Health::Newer);
    assert_eq!(k.reset_all(), Err(Error::Newer));
    assert_eq!(t.read()["version"], 2);
    fs::write(t.file(), "bad").unwrap();
    assert!(k.refresh());
    assert!(matches!(k.health(), Health::Broken { kept: Some(_) }));
    fs::create_dir(t.file()).unwrap();
    assert!(k.refresh());
    assert_eq!(k.health(), &Health::Unreadable);
    assert_eq!(k.reset_all(), Err(Error::Write));
}
#[test]
fn readonly_and_busy() {
    let t = Temp::new();
    let mut k = open(&t.0, "ink");
    take(&mut k, "spin", "B");
    let original = t.file().metadata().unwrap().permissions();
    let mut ro = original.clone();
    ro.set_readonly(true);
    fs::set_permissions(t.file(), ro).unwrap();
    let result = k.reset_all();
    fs::set_permissions(t.file(), original).unwrap();
    assert_eq!(result, Err(Error::Write));
    let f = fs::File::options()
        .read(true)
        .write(true)
        .open(t.0.join("keys.lock"))
        .unwrap();
    f.lock().unwrap();
    let start = Instant::now();
    assert_eq!(k.reset_all(), Err(Error::Busy));
    assert!((Duration::from_millis(1900)..Duration::from_secs(4)).contains(&start.elapsed()));
    assert_eq!(find(&k, "B"), Some("spin"));
}
#[test]
fn linked() {
    let t = Temp::new();
    let dest = t.0.join("actual");
    fs::write(&dest, r#"{"version":1,"common":{},"tools":{}}"#).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink("actual", t.file()).unwrap();
    #[cfg(windows)]
    if let Err(e) = std::os::windows::fs::symlink_file(&dest, t.file()) {
        assert_eq!(e.raw_os_error(), Some(1314));
        return;
    }
    take(&mut open(&t.0, "ink"), "spin", "A");
    assert!(t.file().is_symlink());
    assert_eq!(fs::read(dest).unwrap(), fs::read(t.file()).unwrap());
}

fn child(t: &Temp, tool: &str) -> Child {
    Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "writer", "--ignored"])
        .env("KEYS_TEST_DIR", &t.0)
        .env("KEYS_TEST_TOOL", tool)
        .spawn()
        .unwrap()
}
#[test]
#[ignore = "親の一時フォルダだけで動かす"]
fn writer() {
    let Some(dir) = std::env::var_os("KEYS_TEST_DIR") else {
        return;
    };
    let dir = PathBuf::from(dir);
    let tool = std::env::var("KEYS_TEST_TOOL").unwrap();
    if tool == "loop" {
        let mut k = open(&dir, &tool);
        for s in ["A", "B"].into_iter().cycle() {
            take(&mut k, "spin", s);
            if !dir.join("ready").exists() {
                fs::write(dir.join("ready"), []).unwrap()
            }
        }
    } else {
        let mut k = Keys::open(
            &dir,
            &tool,
            table((0..50).map(|i| action(&format!("item{i}"), &[])).collect()),
        )
        .unwrap();
        for i in 0..50 {
            let value = key(&format!(
                "{}F{}",
                if i < 24 {
                    ""
                } else if i < 48 {
                    "Shift+"
                } else {
                    "Mod+"
                },
                i % 24 + 1
            ));
            // 休まず書き合うと、遅い機械では片方がロックを取れず Busy になる。やり直して全部残ることを見る。
            let start = Instant::now();
            loop {
                match k.assign(&format!("item{i}"), vec![value.clone()], Replace::Take) {
                    Err(Error::Busy) if start.elapsed() < Duration::from_secs(60) => {}
                    r => break r.unwrap(),
                }
            }
        }
    }
}
#[test]
fn concurrent() {
    let t = Temp::new();
    let mut a = child(&t, "ink");
    let mut b = child(&t, "clay");
    let x = a.wait().unwrap();
    let y = b.wait().unwrap();
    assert!(x.success() && y.success());
    let v = t.read();
    for tool in ["ink", "clay"] {
        for i in 0..50 {
            assert_eq!(
                v["tools"][tool][format!("item{i}")]
                    .as_array()
                    .unwrap()
                    .len(),
                1
            )
        }
    }
}
#[test]
fn interrupted() {
    let t = Temp::new();
    take(&mut open(&t.0, "loop"), "spin", "A");
    for delay in [0, 1, 3, 8, 15, 29] {
        let mut c = child(&t, "loop");
        let start = Instant::now();
        while !t.0.join("ready").exists() && start.elapsed() < Duration::from_secs(15) {
            std::thread::sleep(Duration::from_millis(1));
        }
        std::thread::sleep(Duration::from_millis(delay));
        c.kill().unwrap();
        c.wait().unwrap();
        fs::remove_file(t.0.join("ready")).unwrap();
        let v = t.read();
        let value = &v["tools"]["loop"]["spin"];
        assert!(*value == json!(["A"]) || *value == json!(["B"]));
        assert_eq!(v["version"], 1);
    }
}

#[test]
fn only_the_owner_changes() {
    let t = Temp::new();
    t.write(json!({"version":1,"common":{},"tools":{"ink":{"spin":["E","T"],"draw":["E","G"]}}}));
    let mut k = Keys::open(
        &t.0,
        "ink",
        table(vec![
            action("stamp", &[]),
            action("spin", &[]),
            action("draw", &[]),
        ]),
    )
    .unwrap();
    take(&mut k, "stamp", "E");
    assert_eq!(find(&k, "E"), Some("stamp"));
    assert_eq!(t.read()["tools"]["ink"]["spin"], json!(["T"]));
    assert_eq!(t.read()["tools"]["ink"]["draw"], json!(["E", "G"]));
    k.reset("stamp").unwrap();
    assert_eq!(find(&k, "E"), Some("draw"));
}

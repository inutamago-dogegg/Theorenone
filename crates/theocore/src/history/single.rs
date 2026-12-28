use super::*;
use std::{
    process::{Child, Command, ExitStatus},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant},
};
struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        loop {
            let path = std::env::temp_dir().join(format!(
                "theo-single-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => panic!("{e}"),
            }
        }
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
fn raw(text: &str) -> Files {
    Files::from([("draft".into(), text.into())])
}
fn history(dir: &Path) -> History {
    History::new(
        &dir.join("history"),
        |k| k == "view",
        Options {
            interval: 10,
            now: Arc::new(|| 100),
        },
    )
}
fn child(dir: &Path, action: &str, n: usize) -> Command {
    let mut c = Command::new(std::env::current_exe().unwrap());
    c.args(["--exact", "history::single::worker", "--nocapture"])
        .env("THEO_SINGLE_DIR", dir)
        .env("THEO_SINGLE_ACTION", action)
        .env("THEO_SINGLE_STEP", n.to_string());
    c
}
fn import(h: &History) -> String {
    h.import(&raw("昔"), 20, Reason::Auto, Some("元".into()), "old")
        .unwrap()
}
pub(super) fn wait(c: &mut Child) -> ExitStatus {
    let start = Instant::now();
    loop {
        if let Some(status) = c.try_wait().unwrap() {
            return status;
        }
        if start.elapsed() > Duration::from_secs(90) {
            let _ = c.kill();
            panic!("子の終了待ち");
        }
        std::thread::sleep(Duration::from_millis(5));
    }
}
#[test]
fn worker() {
    let Some(dir) = std::env::var_os("THEO_SINGLE_DIR") else {
        return;
    };
    let dir = PathBuf::from(dir);
    let h = history(&dir);
    let n = std::env::var("THEO_SINGLE_STEP")
        .unwrap()
        .parse::<usize>()
        .unwrap();
    let action = std::env::var("THEO_SINGLE_ACTION").unwrap();
    if action == "hold" {
        let _lock = h.lock().unwrap();
        fs::write(dir.join("ready"), []).unwrap();
        let start = Instant::now();
        while !dir.join("release").exists() {
            assert!(start.elapsed() < Duration::from_secs(10));
            std::thread::sleep(Duration::from_millis(5));
        }
        return;
    }
    if action == "write" {
        // もう一方が続けて書く間は Busy になりうるので、間を置いてやり直す。
        let retry = |f: &dyn Fn() -> Result<()>| {
            let start = Instant::now();
            loop {
                match f() {
                    Err(Error::Busy(..)) if start.elapsed() < Duration::from_secs(60) => {
                        std::thread::sleep(Duration::from_millis(20))
                    }
                    r => break r.unwrap(),
                }
            }
        };
        retry(&|| h.open(&raw("開始"), None).map(|_| ()));
        for i in 0..8 {
            let name = format!("{n}-{i}");
            retry(&|| {
                h.save(&raw(&name), Reason::Named, Some(name.clone()))
                    .map(|_| ())
            });
        }
        return;
    }
    crate::shared::STOP.set(n);
    if action == "import" {
        import(&h);
        return;
    }
    let path = dir.join("draft");
    let old = fs::read(&path).unwrap();
    let (current, state): (Files, Option<String>) = serde_json::from_slice(&old).unwrap();
    h.open(&current, state.as_deref()).unwrap();
    let target = h.reader().unwrap().list()[0].id.clone();
    h.save(&current, Reason::Named, Some("編集".into()))
        .unwrap();
    let p = match action.as_str() {
        "fork" => h
            .prepare_fork(&current, state.as_deref(), Some(&target), "別".into())
            .unwrap(),
        "switch" | "same" => h
            .prepare_switch(&current, state.as_deref(), &target)
            .unwrap()
            .unwrap(),
        "add" => {
            h.add(
                state.as_deref(),
                Addition {
                    branch: &target,
                    last: &target,
                    seen: &stamp(|_| false, &raw("開始")),
                    id: "r",
                    body: "追加",
                    raw: &raw("追加"),
                },
            )
            .unwrap();
            return;
        }
        _ => h.prepare(&current, state.as_deref(), &target).unwrap(),
    };
    let bytes = serde_json::to_vec(&(&p.restored.raw, Some(&p.state))).unwrap();
    replace_file(&path, Some(&old), &bytes).unwrap();
    p.done().unwrap();
}
#[test]
fn crash_and_reopen() {
    for action in ["restore", "import"] {
        for n in 1..=100 {
            let dir = Temp::new();
            let h = history(&dir.0);
            h.open(&raw("開始"), None).unwrap();
            let branch = h.branch().unwrap();
            let path = dir.0.join("draft");
            fs::write(
                &path,
                serde_json::to_vec(&(raw("編集"), None::<String>)).unwrap(),
            )
            .unwrap();
            let status = wait(&mut child(&dir.0, action, n).spawn().unwrap());
            assert!(status.success() || status.code() == Some(83));
            let h = history(&dir.0);
            if action == "import" {
                let id = import(&h);
                assert_eq!(imports::read(&h.0.dir).unwrap()[&digest("old")], id);
                assert_eq!(import(&h), id);
                let list = h.reader().unwrap().list();
                assert_eq!(list.len(), 2);
                assert_eq!(list[0].id, id);
                assert_eq!(list[0].label.as_deref(), Some("元"));
                assert_eq!(list[1].id, branch);
            } else {
                let (current, state): (Files, Option<String>) =
                    serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
                let committed = state.is_some();
                assert_eq!(current, raw(if committed { "開始" } else { "編集" }));
                if let Some(text) = &state {
                    assert_eq!(State::parse(text).unwrap().branch(), Some(branch.as_str()));
                }
                h.open(&current, state.as_deref()).unwrap();
                assert_eq!(h.branch(), Some(branch));
                let mut r = h.reader().unwrap();
                let list = r.list();
                assert_eq!(list.len(), if committed { 3 } else { 2 });
                assert_eq!(r.read(&list[1].id, None).unwrap(), raw("編集"));
                assert_eq!(
                    list.last().unwrap().point.as_ref().unwrap().reason == Reason::Restored,
                    committed
                );
                if status.success() {
                    assert!(committed)
                }
            }
            if status.success() {
                assert!(n > 1);
                break;
            }
            assert!(n < 100)
        }
    }
}
#[test]
fn concurrent_processes() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("開始"), None).unwrap();
    let mut a = child(&dir.0, "write", 1).spawn().unwrap();
    let mut b = child(&dir.0, "write", 2).spawn().unwrap();
    // 片方の失敗で、動いているもう片方のフォルダを消さない。
    let status = [wait(&mut a), wait(&mut b)];
    assert!(status.iter().all(ExitStatus::success));
    let mut r = h.reader().unwrap();
    let mut labels = BTreeSet::new();
    for entry in r.list() {
        if let Some(label) = entry.label {
            assert_eq!(r.read(&entry.id, None).unwrap(), raw(&label));
            labels.insert(label);
        }
    }
    assert_eq!(labels.len(), 16);
}
#[test]
fn separate_works_and_import_order() {
    let a = Temp::new();
    let b = Temp::new();
    let h = history(&a.0);
    let other = history(&b.0);
    for tool in [&h, &other] {
        tool.open(&raw("開始"), None).unwrap();
    }
    let head = h.branch().unwrap();
    let first = import(&h);
    let older = h
        .import(&raw("古"), 10, Reason::Auto, None, "older")
        .unwrap();
    let tie = h
        .import(&raw("同時"), 20, Reason::Auto, None, "tie")
        .unwrap();
    assert_eq!(h.auto(&raw("編集")).unwrap(), head);
    assert_eq!(
        h.last_stamp().unwrap(),
        Some(stamp(|_| false, &raw("開始")))
    );
    let ai = h.save(&raw("編集"), Reason::BeforeAi, None).unwrap();
    let list = h.reader().unwrap().list();
    assert_eq!(
        list.iter().map(|e| e.id.clone()).collect::<Vec<_>>(),
        [older, first.clone(), tie, head.clone(), ai]
    );
    assert_eq!(
        list[2].point.as_ref().unwrap().parent.as_ref(),
        Some(&first)
    );
    assert_eq!(list[4].point.as_ref().unwrap().parent.as_ref(), Some(&head));
    for i in 0..80 {
        other
            .save(&raw(&i.to_string()), Reason::Auto, None)
            .unwrap();
    }
    let cleanup = History::new(
        &b.0.join("history"),
        |_| false,
        Options {
            interval: 0,
            now: Arc::new(|| 40 * 86_400_000),
        },
    );
    assert!(cleanup.prune(0).unwrap() > 0);
    cleanup.compact().unwrap();
    assert_eq!(h.reader().unwrap().list().len(), 5);
}
#[test]
fn state_and_unknown_branch() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("開始"), None).unwrap();
    for text in [
        None,
        Some("?"),
        Some(r#"{"format":2}"#),
        Some(r#"{"format":1,"branch":"?","views":{},"requests":[]}"#),
    ] {
        assert_eq!(h.open(&raw("開始"), text).unwrap(), Choice::Matching);
        assert_eq!(
            h.request_status(text, "?", None).unwrap(),
            state::RequestStatus::Unknown
        );
    }
    assert!(matches!(h.take_warning(), Some(Error::Corrupt(_))));
    assert!(h.take_warning().is_none());
    let id = h.branch().unwrap();
    assert!(matches!(
        h.prepare(&raw("編集"), Some(r#"{"format":2}"#), &id),
        Err(Error::Newer(_))
    ));
    assert_eq!(h.reader().unwrap().list().len(), 1);
}

#[test]
fn saved_request_and_ignored_view() {
    let dir = Temp::new();
    let h = history(&dir.0);
    let mut draft = raw("本文");
    h.open(&draft, None).unwrap();
    let id = h.branch().unwrap();
    draft.insert("view".into(), "表示".into());
    assert_eq!(h.save(&draft, Reason::BeforeAi, None).unwrap(), id);
    let mark = stamp(|k| k == "view", &draft);
    assert_eq!(h.last_stamp().unwrap().as_ref(), Some(&mark));
    let (state, reply) = State::new_record()
        .confirm("1", "body", None, mark, "ok".into())
        .unwrap();
    let text = state.text();
    assert_eq!(
        h.request_status(Some(&text), "1", None).unwrap(),
        state::RequestStatus::Confirmed(reply)
    );
    assert!(matches!(
        State::parse(&text)
            .unwrap()
            .confirm("1", "other", None, String::new(), String::new()),
        Err(Error::RequestMismatch)
    ));
    let mut r = h.reader().unwrap();
    assert!(r.diff(&id, Against::Current(&draft)).unwrap().is_empty());
    assert_eq!(r.read(&id, None).unwrap(), raw("本文"));
}
#[test]
fn prune_around_damage() {
    for damage in ["point", "branch", "pack"] {
        let dir = Temp::new();
        let h = history(&dir.0);
        h.open(&raw("開始"), None).unwrap();
        let ids: Vec<_> = (0..9)
            .map(|i| h.save(&raw(&i.to_string()), Reason::Auto, None).unwrap())
            .collect();
        let path = &h.0.dir;
        let point = path.join(format!("{}.point", ids[4]));
        let pack = path.join(format!("{}.pack", ids[4]));
        if damage == "point" {
            fs::write(&point, b"?").unwrap();
        } else {
            let mut p: Point = decode(&point, "point").unwrap();
            p.parent = Some(ids[1].clone());
            if damage == "branch" {
                p.branch = "?".into();
            } else {
                fs::remove_file(&pack).unwrap();
            }
            fs::write(&point, encode("point", &p)).unwrap();
        }
        let unknown = path.join("unknown.point");
        fs::write(&unknown, b"?").unwrap();
        let snapshot = || {
            [&point, &pack, &unknown].map(|file| {
                file.try_exists().unwrap().then(|| {
                    (
                        fs::read(file).unwrap(),
                        fs::metadata(file).unwrap().modified().unwrap(),
                    )
                })
            })
        };
        let before = snapshot();
        let later = History::new(
            path,
            |_| false,
            Options {
                interval: 0,
                now: Arc::new(|| 40 * 86_400_000),
            },
        );
        assert!(later.prune(0).unwrap() > 0);
        assert_eq!(snapshot(), before);
        let mut reader = later.reader().unwrap();
        for i in [3, 5] {
            assert_eq!(reader.read(&ids[i], None).unwrap(), raw(&i.to_string()));
        }
        if damage != "point" {
            assert_eq!(reader.read(&ids[1], None).unwrap(), raw("1"));
        }
        assert!(matches!(reader.read(&ids[4], None), Err(Error::Corrupt(_))));
        assert!(matches!(later.compact(), Err(Error::Corrupt(_))));
        assert!(matches!(
            later.used_blobs(|_| Ok(BTreeSet::new())),
            Err(Error::Corrupt(_))
        ));
    }
}

#[test]
fn unknown_point_survives_pruning_and_save() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("初め"), None).unwrap();
    let id = h.save(&raw("未来"), Reason::Auto, None).unwrap();
    for text in ["古い", "次", "末尾"] {
        h.save(&raw(text), Reason::Auto, None).unwrap();
    }
    let path = h.0.dir.join(format!("{id}.point"));
    drop(h);
    let mut point: serde_json::Value = decode(&path, "point").unwrap();
    point["reason"] = serde_json::json!("future_edit");
    point["future"] = serde_json::json!({"nested":[1,"未知"]});
    fs::write(&path, encode("point", &point)).unwrap();
    let later = History::new(
        &dir.0.join("history"),
        |_| false,
        Options {
            interval: 0,
            now: Arc::new(|| 40 * 86_400_000),
        },
    );
    let reason = || {
        later
            .reader()
            .unwrap()
            .list()
            .into_iter()
            .find(|e| e.id == id)
            .unwrap()
            .point
            .unwrap()
            .reason
    };
    assert_eq!(reason(), Reason::Other);
    assert_eq!(later.prune(0).unwrap(), 1);
    later.save(&raw("保存"), Reason::Saved, None).unwrap();
    assert_eq!(reason(), Reason::Other);
    assert_eq!(decode::<serde_json::Value>(&path, "point").unwrap(), point);
}

#[test]
fn imported_points_prune_by_time() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("今"), None).unwrap();
    let newest = h.import(&raw("二"), 30, Reason::Auto, None, "2").unwrap();
    let old = h.import(&raw("一"), 10, Reason::Auto, None, "1").unwrap();
    let named = import(&h);
    let later = History::new(
        &dir.0.join("history"),
        |_| false,
        Options {
            interval: 0,
            now: Arc::new(|| 40 * 86_400_000),
        },
    );
    assert_eq!(later.prune(0).unwrap(), 1);
    assert_eq!(
        later
            .import(&raw("一"), 10, Reason::Auto, None, "1")
            .unwrap(),
        old
    );
    assert_eq!(later.reader().unwrap().list().len(), 3);
    let mut reader = h.reader().unwrap();
    assert!(matches!(reader.read(&old, None), Err(Error::Unknown(_))));
    assert_eq!(reader.read(&newest, None).unwrap(), raw("二"));
    assert_eq!(reader.read(&named, None).unwrap(), raw("昔"));
}

#[test]
fn many_import_keys() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("今"), None).unwrap();
    let keys: Files = (1..=4000)
        .map(|i| (digest(i.to_string()), format!("{i:06}-12345678")))
        .collect();
    imports::write(&h.0.dir, &keys).unwrap();
    assert!(fs::metadata(h.0.dir.join("imports")).unwrap().len() < 256 * 1024);
    assert_eq!(
        h.import(&raw("昔"), 1, Reason::Auto, None, "4000").unwrap(),
        "004000-12345678"
    );
    assert_eq!(h.reader().unwrap().list().len(), 1);
}

#[test]
fn import_damage_and_newer() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("今"), None).unwrap();
    let id = import(&h);
    let path = h.0.dir.join("imports");
    fs::remove_file(&path).unwrap();
    assert_eq!(import(&h), id);
    let mut changed = fs::read(&path).unwrap();
    *changed.last_mut().unwrap() ^= 1;
    for (i, bytes) in [
        vec![],
        b"?".to_vec(),
        changed,
        encode("imports", &vec![1]),
        encode("imports", &Files::from([("?".into(), id.clone())])),
        encode("imports", &Files::from([(digest("old"), "?".into())])),
    ]
    .into_iter()
    .enumerate()
    {
        fs::write(&path, bytes).unwrap();
        h.open(&raw("今"), None).unwrap();
        h.save(&raw(&i.to_string()), Reason::Auto, None).unwrap();
        assert_eq!(import(&h), id);
        assert_eq!(h.take_warning().is_some(), i == 0);
        assert_eq!(import(&h), id);
    }
    fs::write(&path, b"?").unwrap();
    assert!(matches!(
        h.import(&raw("別"), 21, Reason::Auto, None, "other"),
        Err(Error::Corrupt(_))
    ));
    let other = h
        .import(&raw("別"), 21, Reason::Auto, None, "other")
        .unwrap();
    assert_ne!(other, id);
    assert_eq!(import(&h), id);
    let newer = b"theo-history 2 imports unknown\n";
    fs::write(&path, newer).unwrap();
    h.open(&raw("今"), None).unwrap();
    h.save(&raw("次"), Reason::Auto, None).unwrap();
    h.prune(0).unwrap();
    assert!(matches!(
        h.import(&raw("昔"), 20, Reason::Auto, None, "old"),
        Err(Error::Newer(_))
    ));
    assert_eq!(fs::read(path).unwrap(), newer);
}

fn busy<T>(result: Result<T>) {
    assert!(matches!(result, Err(Error::Busy(..))));
}

fn during_prepare(h: &History, id: &str) {
    let start = Instant::now();
    busy(h.save(&raw("次"), Reason::Auto, None));
    busy(h.label(id, None));
    busy(h.prune(0));
    busy(h.compact());
    busy(h.prepare(&raw("今"), None, id));
    busy(h.request_status(None, "番号", None));
    busy(h.import(&raw("昔"), 1, Reason::Auto, None, "old"));
    busy(h.auto(&raw("後回し")));
    assert!(start.elapsed() < Duration::from_secs(1));
}

#[test]
fn prepared_is_busy_until_drop_or_done() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("今"), None).unwrap();
    let id = h.branch().unwrap();
    for done in [false, true] {
        let p = h.prepare(&raw("編集"), None, &id).unwrap();
        during_prepare(&h, &id);
        std::thread::scope(|s| {
            s.spawn(|| during_prepare(&h, &id));
            s.spawn(|| during_prepare(&history(&dir.0), &id));
        });
        if done {
            p.done().unwrap();
        } else {
            drop(p);
        }
        h.save(&raw("次"), Reason::Auto, None).unwrap();
        let mut r = h.reader().unwrap();
        let list = r.list();
        assert_eq!(
            r.read(&list[list.len() - 2].id, None).unwrap(),
            raw("後回し")
        );
    }
}

#[test]
fn other_process_releases_lock() {
    let dir = Temp::new();
    let h = history(&dir.0);
    let mut c = child(&dir.0, "hold", 0).spawn().unwrap();
    let start = Instant::now();
    while !dir.0.join("ready").exists() {
        assert!(c.try_wait().unwrap().is_none());
        assert!(start.elapsed() < Duration::from_secs(10));
        std::thread::sleep(Duration::from_millis(5));
    }
    let start = Instant::now();
    let result = h.save(&raw("今"), Reason::Auto, None);
    let elapsed = start.elapsed();
    fs::write(dir.0.join("release"), []).unwrap();
    assert!(wait(&mut c).success());
    busy(result);
    assert!(elapsed < Duration::from_secs(1));
    h.save(&raw("次"), Reason::Auto, None).unwrap();
}

#[test]
fn branch_crashes() {
    for action in ["fork", "switch", "same", "add"] {
        for n in 1..=150 {
            let dir = Temp::new();
            let h = history(&dir.0);
            h.open(&raw("開始"), None).unwrap();
            let first = h.branch().unwrap();
            let state = if action == "fork" {
                None
            } else {
                let p = h
                    .prepare_fork(&raw("開始"), None, None, "別".into())
                    .unwrap();
                let text = p.state.clone();
                p.done().unwrap();
                Some(text)
            };
            let old = h.branch().unwrap();
            let initial = raw(if action == "same" { "開始" } else { "編集" });
            let path = dir.0.join("draft");
            fs::write(&path, serde_json::to_vec(&(&initial, &state)).unwrap()).unwrap();
            let status = wait(&mut child(&dir.0, action, n).spawn().unwrap());
            assert!(status.success() || status.code() == Some(83));
            let (current, text): (Files, Option<String>) =
                serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
            let h = history(&dir.0);
            h.open(&current, text.as_deref()).unwrap();
            let now = h.branch().unwrap();
            let expected = text
                .as_deref()
                .map(|t| State::parse(t).unwrap().branch().unwrap().to_owned())
                .unwrap_or_else(|| first.clone());
            assert_eq!(now, expected);
            if now == old {
                assert_eq!(current, initial)
            } else {
                assert_eq!(current, raw("開始"));
                assert_eq!(now == first, action != "fork");
            }
            let list = h.reader().unwrap().branches();
            assert_eq!(
                list.len(),
                if action == "fork" && now == old { 1 } else { 2 }
            );
            if action == "add" {
                assert_eq!(old, now);
                let mut reader = h.reader().unwrap();
                let last = &list.iter().find(|b| b.id == first).unwrap().last;
                let added = matches!(
                    h.request_status(text.as_deref(), "r", None).unwrap(),
                    state::RequestStatus::Confirmed(_)
                );
                assert_eq!(
                    reader.read(last, None).unwrap(),
                    raw(if added { "追加" } else { "開始" })
                );
                if status.success() {
                    assert!(added)
                }
            } else if status.success() {
                assert_ne!(old, now)
            }
            if status.success() {
                break;
            }
            assert!(n < 150);
        }
    }
}

#[test]
fn unreadable_last_point_is_recorded_again() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    let first = h.branch().unwrap();
    let last = h.save(&raw("今"), Reason::Auto, None).unwrap();
    // 大きさと更新時刻が同じまま、中身だけ壊れた形。
    let path = h.0.dir.join(format!("{last}.point"));
    damage(&path);
    let again = h.save(&raw("今"), Reason::Auto, None).unwrap();
    assert_ne!(again, last);
    let mut r = h.reader().unwrap();
    assert!(matches!(r.read(&last, None), Err(Error::Corrupt(_))));
    assert_eq!(r.read(&again, None).unwrap(), raw("今"));
    let p = h.prepare(&raw("今"), None, &first).unwrap();
    assert_eq!(p.restored.raw, raw("元"));
}

#[test]
fn lost_fork_then_old_edit() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("開始"), None).unwrap();
    let p = h
        .prepare_fork(&raw("開始"), None, None, "別".into())
        .unwrap();
    let (text, second) = (p.state.clone(), p.restored.after.clone());
    // ツールの確定の直後に落ち、履歴を知らない版で編集した形。
    drop(p);
    let h = history(&dir.0);
    let choice = h.open(&raw("編集"), Some(&text)).unwrap();
    assert_eq!(choice, Choice::Recorded);
    assert_eq!(h.branch().as_ref(), Some(&second));
    let mut r = h.reader().unwrap();
    let branches = r.branches();
    let fork = branches.iter().find(|b| b.id == second).unwrap();
    assert_eq!(fork.name.as_deref(), Some("別"));
    assert_eq!(r.read(&second, None).unwrap(), raw("開始"));
    assert_eq!(r.read(&fork.last, None).unwrap(), raw("編集"));
}

#[test]
fn deferred_stays_in_its_branch() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("開始"), None).unwrap();
    let first = h.branch().unwrap();
    let p = h
        .prepare_fork(&raw("開始"), None, None, "別".into())
        .unwrap();
    let second = p.restored.after.clone();
    busy(h.auto(&raw("後回し")));
    p.done().unwrap();
    h.save(&raw("次"), Reason::Auto, None).unwrap();
    assert_eq!(h.branch().as_ref(), Some(&second));
    let mut r = h.reader().unwrap();
    for (id, text) in [(first, "後回し"), (second, "次")] {
        let last = r.branches().into_iter().find(|b| b.id == id).unwrap().last;
        assert_eq!(r.read(&last, None).unwrap(), raw(text));
    }
}

#[test]
fn deferred_forms_of_two_branches_are_both_kept() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("開始"), None).unwrap();
    let first = h.branch().unwrap();
    let p = h
        .prepare_fork(&raw("開始"), None, None, "別".into())
        .unwrap();
    let second = p.restored.after.clone();
    busy(h.auto(&raw("古い")));
    busy(h.auto(&raw("一の案")));
    p.done().unwrap();
    // 前の案の形を書けないうちに、次の案でも重なる。
    let other = locking::Reservation::new(&h.0.dir).unwrap();
    busy(h.auto(&raw("二の案")));
    drop(other);
    h.save(&raw("次"), Reason::Auto, None).unwrap();
    let mut r = h.reader().unwrap();
    let mut texts = |branch: &str| -> Vec<_> {
        let ids: Vec<_> = r
            .list()
            .into_iter()
            .filter(|e| e.point.as_ref().unwrap().branch == branch)
            .map(|e| e.id)
            .collect();
        ids.iter()
            .map(|id| r.read(id, None).unwrap()["draft"].clone())
            .collect()
    };
    assert_eq!(texts(&first), ["開始", "一の案"]);
    assert_eq!(texts(&second), ["開始", "二の案", "次"]);
}

#[test]
fn add_with_broken_points() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    let first = h.branch().unwrap();
    let p = h.prepare_fork(&raw("中"), None, None, "別".into()).unwrap();
    let last = p.restored.before.clone();
    let newer = p.restored.after.clone();
    p.done().unwrap();
    let request = Addition {
        branch: &first,
        last: &last,
        seen: &stamp(|_| false, &raw("中")),
        id: "1",
        body: "追加",
        raw: &raw("後"),
    };
    assert!(matches!(
        h.add(
            None,
            Addition {
                last: "?",
                ..request
            }
        ),
        Err(BranchError::History(Error::Invalid(_)))
    ));
    let (n, salt) = last.split_once('-').unwrap();
    let other = if salt == "00000000" {
        "00000001"
    } else {
        "00000000"
    };
    let collision = format!("{n}-{other}");
    for id in [&newer, &collision, &last] {
        let path = h.0.dir.join(format!("{id}.point"));
        let original = fs::read(&path).ok();
        if original.is_some() {
            damage(&path);
        } else {
            fs::write(&path, b"?").unwrap();
        }
        assert!(matches!(
            h.add(None, request),
            Err(BranchError::History(Error::Corrupt(bad))) if bad == *id
        ));
        if let Some(bytes) = original {
            fs::write(path, bytes).unwrap();
        } else {
            fs::remove_file(path).unwrap();
        }
    }
    fs::write(h.0.dir.join(format!("{first}.point")), b"?").unwrap();
    let reply = h.add(None, request).unwrap();
    fs::write(h.0.dir.join(format!("{last}.point")), b"?").unwrap();
    assert_eq!(
        h.add(
            None,
            Addition {
                last: "?",
                ..request
            }
        )
        .unwrap(),
        reply
    );
}

#[test]
fn switch_to_last_readable_point() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    let first = h.branch().unwrap();
    let p = h.prepare_fork(&raw("中"), None, None, "別".into()).unwrap();
    assert!(!p.restored.newer_unreadable);
    let last = p.restored.before.clone();
    p.done().unwrap();
    let switch = || h.prepare_switch(&raw("別案"), None, &first);
    let p = switch().unwrap().unwrap();
    assert!(!p.restored.newer_unreadable);
    assert_eq!(p.restored.after, last);
    drop(p);
    let broken = h.0.dir.join("999999-00000000.point");
    fs::write(&broken, b"?").unwrap();
    let p = switch().unwrap().unwrap();
    assert!(p.restored.newer_unreadable);
    assert_eq!(p.restored.after, last);
    drop(p);
    fs::remove_file(broken).unwrap();
    fs::remove_file(h.0.dir.join(format!("{last}.pack"))).unwrap();
    let p = switch().unwrap().unwrap();
    assert!(p.restored.newer_unreadable);
    assert_eq!(p.restored.after, first);
    assert_eq!(p.restored.raw, raw("元"));
    drop(p);
    fs::remove_file(h.0.dir.join(format!("{first}.pack"))).unwrap();
    assert!(matches!(switch(), Err(Error::Corrupt(_))));
}

#[test]
fn added_retry_and_retention() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    let first = h.branch().unwrap();
    let parent = h.save(&raw("中"), Reason::Auto, None).unwrap();
    h.save(&raw("後"), Reason::Auto, None).unwrap();
    let p = h
        .prepare_fork(&raw("今"), None, Some(&parent), "別".into())
        .unwrap();
    let text = p.state.clone();
    let second = p.restored.after.clone();
    let last = p.restored.before.clone();
    p.done().unwrap();
    let request = Addition {
        branch: &first,
        last: &last,
        seen: &stamp(|_| false, &raw("今")),
        id: "1",
        body: "一",
        raw: &raw("追加"),
    };
    let reply = h.add(Some(&text), request).unwrap();
    assert_eq!(h.add(Some(&text), request).unwrap(), reply);
    assert!(matches!(
        h.add(
            Some(&text),
            Addition {
                body: "二",
                ..request
            }
        ),
        Err(BranchError::History(Error::RequestMismatch))
    ));
    assert!(
        matches!(h.add(Some(&text),Addition{id:"2",..request}),Err(BranchError::History(Error::Stale{current,changed:Some(names)})) if current==reply.stamp && names==["draft"])
    );
    assert!(matches!(
        h.add(
            Some(&text),
            Addition {
                id: "3",
                branch: &second,
                ..request
            }
        ),
        Err(BranchError::Current)
    ));
    h.add(
        Some(&text),
        Addition {
            id: "4",
            last: &reply.result,
            seen: &reply.stamp,
            raw: &raw("次"),
            ..request
        },
    )
    .unwrap();
    h.delete_branch(&first).unwrap();
    let old = History::new(
        &h.0.dir,
        |_| false,
        Options {
            interval: 0,
            now: Arc::new(|| 90 * 86_400_000),
        },
    );
    old.prune(0).unwrap();
    assert_eq!(
        old.request_status(Some(&text), "1", None).unwrap(),
        state::RequestStatus::Confirmed(reply)
    );
    let mut reader = old.reader().unwrap();
    assert_eq!(reader.read(&parent, None).unwrap(), raw("中"));
    let branches = reader.branches();
    let fork = branches.iter().find(|b| b.id == second).unwrap();
    assert_eq!(fork.parent_branch.as_ref(), Some(&first));
    assert_eq!(fork.parent_point.as_ref(), Some(&parent));
    assert_eq!(
        reader
            .list()
            .into_iter()
            .filter(|e| e.point.as_ref().unwrap().reason == Reason::Added)
            .count(),
        2
    );
}

#[test]
fn auto_uses_memory_then_checks_another_writer_after_clock_reset() {
    let dir = Temp::new();
    let clock = Arc::new(AtomicU64::new(100));
    let open = || {
        let clock = clock.clone();
        History::new(
            &dir.0.join("history"),
            |_| false,
            Options {
                interval: 10,
                now: Arc::new(move || clock.load(Ordering::Relaxed)),
            },
        )
    };
    let h = open();
    h.open(&raw("元"), None).unwrap();
    let first = h.branch().unwrap();
    let moved = dir.0.join("offline");
    fs::rename(&h.0.dir, &moved).unwrap();
    fs::write(&h.0.dir, b"?").unwrap();
    clock.store(101, Ordering::Relaxed);
    assert_eq!(h.auto(&raw("途中")).unwrap(), first);
    fs::remove_file(&h.0.dir).unwrap();
    fs::rename(moved, &h.0.dir).unwrap();
    clock.store(109, Ordering::Relaxed);
    let other = open().save(&raw("外"), Reason::Auto, None).unwrap();
    clock.store(110, Ordering::Relaxed);
    assert_eq!(h.auto(&raw("途中")).unwrap(), other);
    clock.store(1, Ordering::Relaxed);
    assert_eq!(h.auto(&raw("途中")).unwrap(), other);
    clock.store(11, Ordering::Relaxed);
    assert_ne!(h.auto(&raw("後")).unwrap(), other);
}

fn split_objects(files: &Files) -> Result<Files> {
    files["draft"]
        .split_whitespace()
        .map(|item| {
            let (key, value) = item
                .split_once('=')
                .ok_or_else(|| Error::Invalid(item.into()))?;
            Ok((key.into(), value.into()))
        })
        .collect()
}

#[test]
fn object_changes_and_selective_take() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("a=1 b=2 c=3"), None).unwrap();
    let source = h.branch().unwrap();
    let base = h.save(&raw("a=1 c=3 d=2"), Reason::Auto, None).unwrap();
    let now = raw("a=4 c=5 d=2");
    let mut r = h.reader().unwrap();
    let diff = r
        .object_diff(&source, Against::Point(&base), split_objects)
        .unwrap();
    assert_eq!(diff.len(), 2);
    assert_eq!(diff["b"].after, None);
    assert_eq!(diff["d"].before, None);
    let diff = r
        .object_diff(&source, Against::Current(&now), split_objects)
        .unwrap();
    assert_eq!(
        diff["a"],
        Change {
            before: Some("1".into()),
            after: Some("4".into())
        }
    );
    assert!(
        r.object_diff(
            &source,
            Against::Current(&raw("c=3 a=1 b=2")),
            split_objects
        )
        .unwrap()
        .is_empty()
    );
    assert!(matches!(
        r.object_diff(&source, Against::Current(&raw("?")), split_objects),
        Err(Error::Invalid(_))
    ));
    let selected = ["a".into(), "b".into(), "d".into()].into();
    let take = r
        .take_objects(&source, &base, &now, &selected, split_objects, |objects| {
            Ok(raw(&objects
                .iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect::<Vec<_>>()
                .join(" ")))
        })
        .unwrap();
    assert_eq!(take.raw, raw("a=1 b=2 c=5"));
    assert_eq!(take.changed, BTreeSet::from(["a".into()]));
    assert!(matches!(
        r.take_objects(&source, &base, &now, &selected, split_objects, |_| Err(
            Error::Stopped
        )),
        Err(Error::Stopped)
    ));
    assert_eq!(h.reader().unwrap().list().len(), 2);
}

#[test]
fn object_events_across_branches_and_damage() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("a=1"), None).unwrap();
    let first = h.branch().unwrap();
    let bad = h.save(&raw("a=1 b=2"), Reason::Auto, None).unwrap();
    let deleted = h.save(&raw("b=2"), Reason::Auto, None).unwrap();
    let back = h.save(&raw("a=1"), Reason::Auto, None).unwrap();
    let fork = h
        .prepare_fork(&raw("a=1"), None, None, "別".into())
        .unwrap();
    let branch = fork.restored.after.clone();
    fork.done().unwrap();
    // 分けただけでは出ず、その案で変えたときだけ出る。
    let names = BTreeSet::from(["draft".to_owned()]);
    let ids = |key: &str| -> Vec<_> {
        let collect = |filter: Option<&BTreeSet<String>>| {
            h.reader()
                .unwrap()
                .object_history(key, filter, split_objects)
                .map(|e| (e.id, e.branch, e.value.map_err(|e| format!("{e:?}"))))
                .collect::<Vec<_>>()
        };
        let all = collect(None);
        assert_eq!(all, collect(Some(&names)));
        all.into_iter().map(|e| e.0).collect()
    };
    assert_eq!(ids("a"), [&back, &deleted, &first].map(String::clone));
    let changed = h.save(&raw("a=3"), Reason::Auto, None).unwrap();
    let mut events = ids("a");
    assert_eq!(events.remove(0), changed);
    assert_eq!(events, [&back, &deleted, &first].map(String::clone));
    // 分かれた元を読めなければ、最初の時点も出す。もともと無い物は出さない。
    let path = h.0.dir.join(format!("{back}.point"));
    let bytes = fs::read(&path).unwrap();
    fs::write(&path, b"?").unwrap();
    assert!(ids("a").contains(&branch));
    assert!(!ids("c").contains(&branch));
    fs::write(&path, bytes).unwrap();
    fs::write(h.0.dir.join(format!("{bad}.point")), b"?").unwrap();
    let mut r = h.reader().unwrap();
    let mut events = r.object_history("a", None, split_objects);
    assert_eq!(events.next().unwrap().branch, Some(branch));
    let rest: Vec<_> = events.collect();
    assert_eq!(
        rest.iter().map(|e| &e.id).collect::<Vec<_>>(),
        [&back, &deleted, &bad, &first]
    );
    assert_eq!(rest[0].value.as_ref().unwrap().as_deref(), Some("1"));
    assert!(rest[1].value.as_ref().unwrap().is_none());
    assert!(matches!(rest[2].value, Err(Error::Corrupt(_))));
    assert!(rest[3].value.is_ok());
}

#[test]
fn recent_finds_newest_before_reading_a_broken_point() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("最初"), None).unwrap();
    let bad = h.save(&raw("途中"), Reason::Auto, None).unwrap();
    h.save(&raw("最新"), Reason::Auto, None).unwrap();
    let r = h.reader().unwrap();
    fs::write(h.0.dir.join(format!("{bad}.point")), b"?").unwrap();
    let mut hits = r.recent(|_| true, |_| true);
    assert_eq!((hits.read(), hits.total()), (0, 3));
    assert!(matches!(hits.advance(), Ok(SearchStep::Pending)));
    assert_eq!(hits.read(), 0);
    assert!(matches!(hits.advance(), Ok(SearchStep::Found(hit)) if hit.text == "最新"));
    assert_eq!(hits.read(), 1);
    assert!(matches!(hits.advance(), Err(Error::Corrupt(_))));
    assert_eq!(hits.read(), 2);
    assert_eq!(hits.next().unwrap().unwrap().text, "最初");
    assert_eq!(hits.read(), 3);
    assert!(hits.next().is_none());
}

#[test]
fn recent_returns_each_matching_name_and_branch_once() {
    let dir = Temp::new();
    let h = history(&dir.0);
    let mut files = raw("一致");
    files.insert("private".into(), "秘密".into());
    h.open(&files, None).unwrap();
    let mut deleted = files.clone();
    deleted.remove("draft");
    deleted.insert("old".into(), "一致".into());
    deleted.insert("skip".into(), "対象外".into());
    h.save(&deleted, Reason::Auto, None).unwrap();
    files.insert("other".into(), "一致".into());
    files.insert("skip".into(), "対象外".into());
    let back = h.save(&files, Reason::Auto, None).unwrap();
    let fork = h.prepare_fork(&files, None, None, "別".into()).unwrap();
    let branch = fork.restored.after.clone();
    fork.done().unwrap();

    let allowed = BTreeSet::from(["draft", "other", "old", "skip"].map(String::from));
    let mut r = h.reader().unwrap();
    let collect = |hits: Vec<Hit>| {
        let mut keys = BTreeSet::new();
        for hit in hits {
            for o in hit.occurrences {
                keys.insert((hit.text.clone(), o.name, o.branch));
            }
        }
        keys
    };
    let expected = collect(
        r.search(&allowed, |s| s == "一致")
            .collect::<Result<_>>()
            .unwrap(),
    );
    let mut checked = BTreeSet::new();
    let hits = r
        .recent(
            |n| allowed.contains(n),
            |s| {
                assert!(checked.insert(s.to_owned()));
                s == "一致"
            },
        )
        .collect::<Result<Vec<_>>>()
        .unwrap();
    assert_eq!(
        checked,
        BTreeSet::from(["一致", "対象外"].map(String::from))
    );
    assert_eq!(hits.len(), 3);
    for (hit, id) in hits.iter().zip([branch, back]) {
        assert_eq!(hit.occurrences.len(), 2);
        assert!(hit.occurrences.iter().all(|o| o.id == id));
    }
    assert_eq!(hits[2].occurrences.len(), 1);
    assert_eq!(hits[2].occurrences[0].name, "old");
    assert_eq!(collect(hits), expected);
}

#[test]
fn recent_reports_a_broken_pack_once() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("残る"), None).unwrap();
    let mut files = raw("一");
    files.insert("other".into(), "二".into());
    let bad = h.save(&files, Reason::Auto, None).unwrap();
    let r = h.reader().unwrap();
    fs::write(h.0.dir.join(format!("{bad}.pack")), b"?").unwrap();
    let mut hits = r.recent(|_| true, |_| true);
    assert!(matches!(hits.next(), Some(Err(Error::Corrupt(_)))));
    assert_eq!(hits.next().unwrap().unwrap().text, "残る");
    assert!(hits.next().is_none());
    assert_eq!((hits.read(), hits.total()), (2, 2));
}

#[test]
fn reader_reuses_four_points_without_hiding_loss_from_history() {
    fn send<T: Send>() {}
    send::<Reader>();
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("0"), None).unwrap();
    let ids: Vec<_> = (1..=5)
        .map(|i| h.save(&raw(&i.to_string()), Reason::Auto, None).unwrap())
        .collect();
    let mut r = h.reader().unwrap();
    for id in &ids[1..] {
        r.names(id).unwrap();
    }
    let last = &ids[4];
    let names = r.names(last).unwrap();
    for id in [&ids[1], last] {
        fs::remove_file(h.0.dir.join(format!("{id}.point"))).unwrap();
    }
    assert_eq!(r.names(last).unwrap(), names);
    assert!(
        r.diff(last, Against::Current(&raw("5")))
            .unwrap()
            .is_empty()
    );
    assert_eq!(r.read(last, None).unwrap(), raw("5"));
    assert_eq!(
        r.recent(|_| true, |_| true).next().unwrap().unwrap().text,
        "5"
    );
    r.names(&ids[0]).unwrap();
    assert!(r.names(&ids[1]).is_err());
    let replacement = h.save(&raw("5"), Reason::Auto, None).unwrap();
    assert_ne!(&replacement, last);
    assert_eq!(
        h.reader().unwrap().read(&replacement, None).unwrap(),
        raw("5")
    );
}

#[test]
fn search_groups_only_allowed_text_and_survives_cleanup() {
    let dir = Temp::new();
    let h = history(&dir.0);
    let mut files = raw("同じ");
    files.insert("private".into(), "秘密".into());
    files.insert("other".into(), "同じ".into());
    h.open(&files, None).unwrap();
    for i in 0..4 {
        files.insert("draft".into(), i.to_string());
        h.save(&files, Reason::Auto, None).unwrap();
    }
    let allowed = BTreeSet::from(["draft".into(), "other".into()]);
    let mut r = h.reader().unwrap();
    let mut seen = BTreeSet::new();
    let mut hits = r.search(&allowed, |s| {
        assert!(seen.insert(s.to_string()));
        true
    });
    assert!(matches!(hits.advance(), Ok(SearchStep::Pending)));
    assert_eq!(hits.next().unwrap().unwrap().text, "3");
    let same = hits.next().unwrap().unwrap();
    assert_eq!(same.text, "同じ");
    assert_eq!(same.occurrences.len(), 6);
    assert!(same.occurrences.iter().all(|o| allowed.contains(&o.name)));
    assert_eq!(hits.count(), 3);
    assert!(!seen.contains("秘密"));
    let mut hits = r.search(&allowed, |_| true);
    hits.next().unwrap().unwrap();
    let later = History::new(
        &h.0.dir,
        |_| false,
        Options {
            interval: 0,
            now: Arc::new(|| 40 * 86_400_000),
        },
    );
    assert!(later.prune(0).unwrap() > 0);
    later.compact().unwrap();
    let remaining: Vec<_> = hits.collect();
    assert_eq!(remaining.len(), 4);
    for hit in remaining.into_iter().flatten() {
        assert_ne!(hit.text, "秘密");
    }
}

#[test]
fn index_rebuild_and_point_verification() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("一"), None).unwrap();
    let first = h.branch().unwrap();
    let index = h.0.dir.join("index");
    let stale = fs::read(&index).unwrap();
    let last = h.save(&raw("二"), Reason::Auto, None).unwrap();
    let mut old: serde_json::Value = decode(&index, "index").unwrap();
    let map = old.as_object_mut().unwrap();
    map.remove("stamps");
    map.remove("sources");
    map.get_mut("points")
        .unwrap()
        .as_array_mut()
        .unwrap()
        .remove(0);
    for data in [
        None,
        Some(stale),
        Some(encode("index", &old)),
        Some(vec![1]),
    ] {
        if let Some(bytes) = data {
            fs::write(&index, bytes).unwrap();
        } else {
            fs::remove_file(&index).unwrap();
        }
        let mut r = h.reader().unwrap();
        assert_eq!(r.list().len(), 2);
        assert_eq!(r.branches()[0].last, last);
        assert_eq!(r.read(&first, None).unwrap(), raw("一"));
        h.save(&raw("二"), Reason::Auto, None).unwrap();
        let copy: Catalog = decode(&index, "index").unwrap();
        assert_eq!(copy.stamps.len(), 2);
        assert!(copy.points.iter().all(|p| p.files.is_empty()));
    }
    let mut reader = h.reader().unwrap();
    fs::write(h.0.dir.join(format!("{first}.point")), b"?").unwrap();
    assert!(matches!(reader.read(&first, None), Err(Error::Corrupt(_))));
    let third = h.save(&raw("三"), Reason::Auto, None).unwrap();
    assert_eq!(h.reader().unwrap().read(&third, None).unwrap(), raw("三"));
    assert!(matches!(h.take_warning(), Some(Error::Corrupt(_))));
    assert!(h.reader().unwrap().list()[0].point.is_err());
}

#[test]
#[ignore]
fn branch_timing() {
    let dir = Temp::new();
    let h = history(&dir.0);
    let mut files: Files = (0..1000)
        .map(|i| (i.to_string(), format!("文{i}")))
        .collect();
    h.open(&files, None).unwrap();
    let first = h.branch().unwrap();
    let mut state = None;
    for i in 1..100 {
        if matches!(i, 33 | 66) {
            let p = h
                .prepare_fork(&files, state.as_deref(), None, i.to_string())
                .unwrap();
            state = Some(p.state.clone());
            p.done().unwrap();
        } else {
            files.insert("0".into(), i.to_string());
            h.save(&files, Reason::Auto, None).unwrap();
        }
    }
    let start = Instant::now();
    let reader = h.reader().unwrap();
    assert_eq!(reader.branches().len(), 3);
    eprintln!("案の一覧 {:?}", start.elapsed());
    assert_eq!(reader.list().len(), 100);
    let start = Instant::now();
    let p = h
        .prepare_switch(&files, state.as_deref(), &first)
        .unwrap()
        .unwrap();
    replace_file(
        &dir.0.join("draft"),
        None,
        &serde_json::to_vec(&(&p.restored.raw, &p.state)).unwrap(),
    )
    .unwrap();
    p.done().unwrap();
    eprintln!("移動 {:?}", start.elapsed());
}

fn damage(path: &Path) {
    let time = fs::metadata(path).unwrap().modified().unwrap();
    let mut bytes = fs::read(path).unwrap();
    *bytes.last_mut().unwrap() ^= 1;
    fs::write(path, bytes).unwrap();
    fs::File::options()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(time)
        .unwrap();
}
fn wait_for_check(h: &History) {
    let start = Instant::now();
    while !h.0.verification.finished() {
        assert!(start.elapsed() < Duration::from_secs(10));
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn cached_damage_is_reported_once() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    let id = h.branch().unwrap();
    h.save(&raw("今"), Reason::Auto, None).unwrap();
    damage(&h.0.dir.join(format!("{id}.point")));
    let next = history(&dir.0);
    assert_eq!(next.open(&raw("今"), None).unwrap(), Choice::Matching);
    wait_for_check(&next);
    assert!(matches!(next.take_warning(), Some(Error::Corrupt(_))));
    assert!(next.take_warning().is_none());
    assert!(next.reader().unwrap().list()[0].point.is_err());
}

#[test]
fn verification_ignores_added_and_pruned_points() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    for i in 0..8 {
        h.save(&raw(&i.to_string()), Reason::Auto, None).unwrap();
    }
    let next = History::new(&h.0.dir, |_| false, Options::default());
    let pause = next.0.verification.pause();
    next.open(&raw("7"), None).unwrap();
    next.save(&raw("追加"), Reason::Auto, None).unwrap();
    assert!(next.prune(0).unwrap() > 0);
    drop(pause);
    wait_for_check(&next);
    assert!(next.take_warning().is_none());
}

#[test]
fn last_handle_releases_files() {
    let dir = Temp::new();
    let path = dir.0.join("作品");
    fs::create_dir(&path).unwrap();
    let h = history(&path);
    h.open(&raw("元"), None).unwrap();
    for i in 0..16 {
        h.save(&raw(&i.to_string()), Reason::Auto, None).unwrap();
    }
    drop(h);
    let next = history(&path);
    next.open(&raw("15"), None).unwrap();
    let other = next.clone();
    drop(next);
    drop(other);
    let moved = dir.0.join("移動");
    fs::rename(path, &moved).unwrap();
    fs::remove_dir_all(moved).unwrap();
}

#[test]
fn unchanged_selection_skips_split_but_checks_points() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    let mut files = raw("元");
    let mut ids = Vec::new();
    for i in 0..5 {
        files.insert("other".into(), i.to_string());
        ids.push(h.save(&files, Reason::Auto, None).unwrap());
    }
    let names = BTreeSet::from(["draft".into(), "missing".into()]);
    let mut calls = 0;
    let count = h
        .reader()
        .unwrap()
        .object_history("draft", Some(&names), |input| {
            calls += 1;
            assert_eq!(input, &raw("元"));
            Ok(input.clone())
        })
        .count();
    assert_eq!((count, calls), (1, 1));
    let mut reader = h.reader().unwrap();
    fs::remove_file(h.0.dir.join(format!("{}.point", ids[1]))).unwrap();
    damage(&h.0.dir.join(format!("{}.point", ids[3])));
    let failures: Vec<_> = reader
        .object_history("draft", Some(&names), |f| Ok(f.clone()))
        .filter(|e| e.value.is_err())
        .map(|e| e.id)
        .collect();
    assert_eq!(failures, [ids[3].clone(), ids[1].clone()]);
}
#[test]
fn busy_check_defers_repair_until_read() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    let id = h.branch().unwrap();
    h.save(&raw("今"), Reason::Auto, None).unwrap();
    damage(&h.0.dir.join(format!("{id}.pack")));
    let next = history(&dir.0);
    let pause = next.0.verification.pause();
    next.open(&raw("今"), None).unwrap();
    let lock = h.lock().unwrap();
    drop(pause);
    wait_for_check(&next);
    assert!(matches!(next.take_warning(), Some(Error::Corrupt(_))));
    assert!(next.take_warning().is_none());
    drop(lock);
    assert!(next.reader().unwrap().list()[0].point.is_err());
    assert!(h.reader().unwrap().list()[0].point.is_err());
}

#[test]
fn saving_goes_on_during_the_check() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    let id = h.branch().unwrap();
    h.save(&raw("今"), Reason::Auto, None).unwrap();
    damage(&h.0.dir.join(format!("{id}.point")));
    let next = history(&dir.0);
    let pause = next.0.verification.pause_before_lock();
    next.open(&raw("今"), None).unwrap();
    let start = Instant::now();
    while !next.0.verification.has_read() {
        assert!(start.elapsed() < Duration::from_secs(10));
        std::thread::sleep(Duration::from_millis(5));
    }
    let added = next.save(&raw("後"), Reason::Auto, None).unwrap();
    let text = {
        let p = next.prepare(&raw("後"), None, &added).unwrap();
        p.state.clone()
    };
    drop(pause);
    wait_for_check(&next);
    assert!(matches!(next.take_warning(), Some(Error::Corrupt(_))));
    let list = next.reader().unwrap().list();
    assert!(list[0].point.is_err());
    assert!(list.iter().any(|e| e.id == added && e.point.is_ok()));
    // 読んでいる間に始まった復元も続けられる。
    assert_eq!(
        history(&dir.0).open(&raw("後"), Some(&text)).unwrap(),
        Choice::Recorded
    );
}

#[test]
fn damage_is_separate_from_history_operations() {
    let dir = Temp::new();
    let old = history(&dir.0);
    old.open(&raw("元"), None).unwrap();
    let branch = old.branch().unwrap();
    let bad = old.save(&raw("壊"), Reason::Auto, None).unwrap();
    let good = old.save(&raw("今"), Reason::Auto, None).unwrap();
    fs::write(old.0.dir.join(format!("{bad}.point")), b"?").unwrap();
    drop(old);

    let h = History::new(
        &dir.0.join("history"),
        |_| false,
        Options {
            interval: 0,
            now: Arc::new(|| 101),
        },
    );
    assert_eq!(h.open(&raw("今"), None).unwrap(), Choice::Matching);
    assert!(matches!(h.take_warning(), Some(Error::Corrupt(_))));
    let auto = h.auto(&raw("次")).unwrap();
    assert_ne!(auto, good);
    assert_eq!(
        h.save(&raw("次"), Reason::Named, Some("次".into()))
            .unwrap(),
        auto
    );
    let imported = import(&h);
    assert_eq!(import(&h), imported);
    h.prepare_fork(&raw("次"), None, None, "別".into())
        .unwrap()
        .done()
        .unwrap();
    let other = h.branch().unwrap();
    h.prepare_switch(&raw("別"), None, &branch)
        .unwrap()
        .unwrap()
        .done()
        .unwrap();
    let p = h.prepare(&raw("次"), None, &good).unwrap();
    assert_eq!(p.restored.raw, raw("今"));
    p.done().unwrap();
    assert!(matches!(
        h.prepare(&raw("今"), None, &bad),
        Err(Error::Corrupt(_))
    ));
    h.rename_branch(&other, "案".into()).unwrap();
    h.delete_branch(&other).unwrap();
    h.undelete_branch(&other).unwrap();
    h.prune(0).unwrap();
    assert_eq!(h.last_stamp().unwrap(), Some(stamp(|_| false, &raw("今"))));
    wait_for_check(&h);
    assert!(h.take_warning().is_none());
    drop(h);
    let next = history(&dir.0);
    next.open(&raw("今"), None).unwrap();
    wait_for_check(&next);
    assert!(matches!(next.take_warning(), Some(Error::Corrupt(_))));
    assert!(next.take_warning().is_none());
}

#[test]
fn later_damage_queues_each_file_once() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    let first = h.branch().unwrap();
    let second = h.save(&raw("次"), Reason::Auto, None).unwrap();
    for name in [format!("{first}.point"), format!("{second}.pack")] {
        fs::write(h.0.dir.join(name), b"?").unwrap();
        h.reader().unwrap();
    }
    h.save(&raw("後"), Reason::Auto, None).unwrap();
    for suffix in [".point", ".pack"] {
        assert!(matches!(h.take_warning(), Some(Error::Corrupt(name)) if name.ends_with(suffix)));
    }
    assert!(h.take_warning().is_none());
}

#[test]
fn own_save_is_kept_after_an_automatic_point() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    let auto = h.save(&raw("今"), Reason::Auto, None).unwrap();
    let saved = h.save(&raw("今"), Reason::Saved, None).unwrap();
    assert_ne!(saved, auto);
    // 続けて押しても、その後の自動の記録でも増えない。
    assert_eq!(h.save(&raw("今"), Reason::Saved, None).unwrap(), saved);
    assert_eq!(h.save(&raw("今"), Reason::Auto, None).unwrap(), saved);
    let list = h.reader().unwrap().list();
    assert_eq!(list.len(), 3);
    let point = list[2].point.as_ref().unwrap();
    assert_eq!(point.reason, Reason::Saved);
    assert_eq!(serde_json::to_value(point.reason).unwrap(), "saved");
    assert_eq!(h.reader().unwrap().read(&saved, None).unwrap(), raw("今"));
}

#[test]
fn healthy_snapshot_has_no_warning() {
    let dir = Temp::new();
    let h = history(&dir.0);
    h.open(&raw("元"), None).unwrap();
    let next = history(&dir.0);
    next.open(&raw("元"), None).unwrap();
    wait_for_check(&next);
    assert!(next.take_warning().is_none());
}

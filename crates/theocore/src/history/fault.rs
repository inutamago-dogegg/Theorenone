use super::*;
use crate::state::BranchStatus;
use crate::store::failures::inject;
use std::{
    io::{BufRead, BufReader},
    process::{Command, Stdio},
};

#[test]
fn child() {
    let Some(path) = std::env::var_os("THEO_HISTORY_CHILD") else {
        return;
    };
    let mut s = open(Path::new(&path)).unwrap();
    let action = std::env::var("THEO_STORE_ACTION").unwrap();
    let edit = matches!(action.as_str(), "record" | "restore");
    let clock = Arc::new(AtomicU64::new(if edit { 5 } else { 40 * DAY }));
    let (h, _) = s.history(Options {
        now: options(&clock).now,
        ..Options::default()
    });
    if edit {
        s.save(edited()).unwrap();
    }
    let id = rows(&h)[0].id.clone();
    let n = std::env::var("THEO_STORE_STEP").unwrap().parse().unwrap();
    inject(n);
    s.on_step(|_| step().map_err(|_| io::Error::other("fault")));
    match action.as_str() {
        "fork" => {
            let seen = s.stamp();
            h.fork(&mut s, &seen, Some(&id), "別".into()).unwrap();
        }
        "switch" | "same" => {
            let seen = s.stamp();
            h.switch(&mut s, &seen, &id).unwrap().unwrap();
        }
        "add" => {
            let mark = stamp(L.ephemeral, &data(true));
            h.add_to_branch(
                &mut s,
                Addition {
                    branch: &id,
                    last: &id,
                    seen: &mark,
                    id: "r",
                    body: "追加",
                    raw: &edited(),
                },
            )
            .unwrap();
        }
        "record" => {
            h.named(&s, "名".into()).unwrap();
        }
        "restore" => {
            let seen = s.stamp();
            h.restore(&mut s, &seen, &id).unwrap();
        }
        "prune" => {
            assert_eq!(h.prune(0).unwrap(), 1);
        }
        "compact" => {
            assert_eq!(h.compact().unwrap(), 1);
        }
        _ => unreachable!(),
    }
    println!("DONE");
}

fn edited() -> Files {
    let mut raw = data(true);
    raw.insert(L.head.into(), "確定前".into());
    raw
}

fn prepare(action: &str) -> Folder {
    let dir = Folder::new();
    let clock = Arc::new(AtomicU64::new(1));
    let mut s = Store::create(&dir, L, data(false)).unwrap();
    let (h, _) = s.history(options(&clock));
    clock.store(2, Ordering::Relaxed);
    let mut a = data(true);
    a.insert(L.head.into(), "途中".into());
    a.insert("extra.json".into(), "途中2".into());
    a.insert("graph.json".into(), "途中3".into());
    s.save(a).unwrap();
    clock.store(3, Ordering::Relaxed);
    let mut b = data(true);
    b.insert("extra.json".into(), "途中2".into());
    s.save(b).unwrap();
    clock.store(4, Ordering::Relaxed);
    s.save(data(true)).unwrap();
    if matches!(action, "switch" | "same" | "add") {
        let seen = s.stamp();
        let id = h.branch().unwrap();
        h.fork(
            &mut s,
            &seen,
            if action == "same" { None } else { Some(&id) },
            "別".into(),
        )
        .unwrap();
    }
    if action == "compact" {
        clock.store(40 * DAY, Ordering::Relaxed);
        assert_eq!(h.prune(0).unwrap(), 1);
    }
    dir
}

#[test]
fn crash_each_step() {
    for action in [
        "record", "restore", "prune", "compact", "fork", "switch", "same", "add",
    ] {
        for n in 1.. {
            let dir = prepare(action);
            let mut c = Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "history::tests::fault::child", "--nocapture"])
                .env("THEO_HISTORY_CHILD", &*dir)
                .env("THEO_STORE_CHILD", &*dir)
                .env("THEO_STORE_ACTION", action)
                .env("THEO_STORE_STEP", n.to_string())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            let stdout = c.stdout.take().unwrap();
            let (tx, rx) = std::sync::mpsc::channel();
            thread::spawn(move || {
                for line in BufReader::new(stdout)
                    .lines()
                    .map_while(std::result::Result::ok)
                {
                    if line.contains("DONE") || line.contains(&format!("STOP {n}")) {
                        let _ = tx.send(line.contains("DONE"));
                    }
                }
            });
            let signal = rx.recv_timeout(std::time::Duration::from_secs(15));
            if !matches!(signal, Ok(true)) {
                let _ = c.kill();
            }
            let status = crate::history::single::wait(&mut c);
            let done = signal.unwrap();
            assert!(!done || status.success());
            let mut s = open(&dir).unwrap();
            let mut restored = data(false);
            restored.insert(view(), "後".into());
            if matches!(action, "fork" | "switch" | "same" | "add") {
                let (h, choice) = s.history(Options::default());
                let list = rows(&h);
                let first = &list[0].id;
                let original = h.branch().as_ref() == Some(first);
                if !original || action != "fork" {
                    assert_eq!(choice, Choice::Recorded);
                }
                assert_eq!(
                    *s.raw(),
                    if original || action == "same" {
                        data(true)
                    } else {
                        restored
                    }
                );
                let branches = h.reader().unwrap().branches();
                assert_eq!(
                    branches.len(),
                    if action == "fork" && original { 1 } else { 2 }
                );
                if action == "add" {
                    assert!(!original);
                    let added = list
                        .iter()
                        .filter(|e| e.point.as_ref().unwrap().reason == Reason::Added)
                        .count();
                    assert!(added <= 1);
                    let status = h.store_request_status(&mut s, "r", None).unwrap();
                    assert_eq!(matches!(status, RequestStatus::Confirmed(_)), added == 1);
                    let last = &branches.iter().find(|b| &b.id == first).unwrap().last;
                    let mut expected = if added == 1 { edited() } else { data(true) };
                    expected.remove(&view());
                    assert_eq!(h.reader().unwrap().read(last, None).unwrap(), expected);
                    if done {
                        assert_eq!(added, 1)
                    }
                } else if done {
                    assert_eq!(original, matches!(action, "switch" | "same"))
                }
                if done {
                    break;
                }
                continue;
            }
            if matches!(action, "record" | "restore") {
                assert!(s.raw() == &edited() || (action == "restore" && s.raw() == &restored));
            } else {
                assert_eq!(s.raw(), &data(true));
            }
            let changed = s.raw() == &restored;
            if changed {
                assert_eq!(s.branch_status(), BranchStatus::Recorded);
            }
            let (h, _) = s.history(Options::default());
            let mut reader = h.reader().unwrap();
            let list = reader.list();
            assert!(
                list.len()
                    >= if matches!(action, "prune" | "compact") {
                        3
                    } else {
                        4
                    }
            );
            if changed {
                assert_eq!(
                    list.last().unwrap().point.as_ref().unwrap().reason,
                    Reason::Restored
                );
            }
            for entry in list {
                reader.read(&entry.id, None).unwrap();
            }
            if done {
                break;
            }
        }
    }
}

use super::*;
use crate::store::failures::support::{Folder, L, data, open};
use crate::store::{RequestStatus, Store, Writer};
#[cfg(feature = "fault")]
use std::io;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant};

const DAY: u64 = 86_400_000;
fn options(time: &Arc<AtomicU64>) -> Options {
    let time = time.clone();
    Options {
        interval: 0,
        now: Arc::new(move || time.load(Ordering::Relaxed)),
    }
}
fn setup() -> (Folder, Store, History) {
    let dir = Folder::new();
    let mut s = Store::create(&dir, L, data(false)).unwrap();
    let (h, c) = s.history(Options::default());
    assert_eq!(c, Choice::First);
    assert!(s.take_warning().is_none());
    (dir, s, h)
}
fn rows(h: &History) -> Vec<Entry> {
    h.reader().unwrap().list()
}
/// 視点は時点に入らず、戻しても今のまま残る。比べる時は両方から除く。
fn body(raw: &Files) -> Files {
    let mut raw = raw.clone();
    raw.remove(&view());
    raw
}
fn view() -> String {
    format!("{}/view.json", L.workspace)
}

fn latest(h: &History) -> Files {
    h.reader()
        .unwrap()
        .read(&rows(h).last().unwrap().id, None)
        .unwrap()
}

#[test]
fn before_change_keeps_the_previous_text() {
    let (dir, s, h) = setup();
    let mut other = open(&dir).unwrap();
    let mut before = data(false);
    before.insert("cards/1".into(), "直前".into());
    other.save(before.clone()).unwrap();
    let id = h.before_change(&s).unwrap();
    other.save(data(true)).unwrap();
    let entry = rows(&h).into_iter().find(|e| e.id == id).unwrap();
    assert_eq!(entry.point.unwrap().reason, Reason::Auto);
    assert_eq!(h.reader().unwrap().read(&id, None).unwrap(), body(&before));
}

#[test]
fn before_change_write_failure_preserves_work() {
    use crate::store::failures::inject;
    let (dir, s, h) = setup();
    let mut before = data(false);
    before.insert("cards/1".into(), "未記録".into());
    open(&dir).unwrap().save(before.clone()).unwrap();
    inject(1);
    let result = h.before_change(&s);
    inject(0);
    assert!(result.is_err());
    assert_eq!(s.raw(), &data(false));
    assert_eq!(open(&dir).unwrap().raw(), &before);
}

#[test]
fn before_change_rejects_another_work() {
    let (_dir, _s, h) = setup();
    let (_other, s, other) = setup();
    let ids = |h: &History| rows(h).into_iter().map(|e| e.id).collect::<Vec<_>>();
    let before = [ids(&h), ids(&other)];
    assert!(matches!(h.before_change(&s), Err(Error::Invalid(_))));
    assert_eq!([ids(&h), ids(&other)], before);
}

#[test]
fn writer_close_includes_the_other_window() {
    for edit_first in [false, true] {
        let (dir, mut a, h) = setup();
        let mut b = open(&dir).unwrap();
        let mut expected = data(false);
        if edit_first {
            expected.insert("cards/1".into(), "A".into());
            a.save(expected.clone()).unwrap();
        }
        let writer = Writer::start(a).unwrap();
        let mut next = data(false);
        next.insert("cards/2".into(), "B".into());
        b.save(next).unwrap();
        expected.insert("cards/2".into(), "B".into());
        writer.close().unwrap();
        assert_eq!(latest(&h), body(&expected));
    }
}

#[test]
fn explicit_points_and_conflicts_keep_the_local_baseline() {
    let (dir, mut a, h) = setup();
    let mut b = open(&dir).unwrap();
    let mut other = data(false);
    other.insert("cards/1".into(), "B".into());
    b.save(other.clone()).unwrap();
    for id in [
        h.named(&a, "記録".into()).unwrap(),
        h.saved(&a).unwrap(),
        h.before_ai(&a).unwrap(),
    ] {
        assert_eq!(h.reader().unwrap().read(&id, None).unwrap(), body(&other));
    }
    let mut mine = data(false);
    mine.insert("cards/1".into(), "A".into());
    assert!(matches!(a.save(mine.clone()), Err(Error::Changed(_))));
    h.close(&a).unwrap();
    assert_eq!(latest(&h), body(&other));
    assert_eq!(a.raw(), &data(false));
    assert_eq!(a.canonical(), &data(false));
    assert!(matches!(a.save(mine), Err(Error::Changed(_))));
}

#[test]
fn additions_and_checked_deletions() {
    let (dir, mut a, h) = setup();
    let mut b = open(&dir).unwrap();
    let mut other = data(false);
    other.insert("cards/3".into(), "追加".into());
    b.save(other.clone()).unwrap();
    h.close(&a).unwrap();
    assert_eq!(latest(&h), body(&other));
    a.check_record(|_| false);
    h.close(&a).unwrap();
    assert_eq!(latest(&h), body(a.raw()));
    other.remove("cards/2");
    b.save(other.clone()).unwrap();
    a.check_record(|f| f.contains_key("cards/3"));
    h.close(&a).unwrap();
    assert_eq!(latest(&h), body(&other));
}

#[test]
fn missing_or_unreadable_card_keeps_local_text() {
    let (dir, mut a, h) = setup();
    a.check_record(|_| panic!("同じ原文を検査した"));
    h.close(&a).unwrap();
    fs::write(dir.join("cards/2"), [255]).unwrap();
    h.close(&a).unwrap();
    assert_eq!(latest(&h), body(a.raw()));
    assert_eq!(fs::read(dir.join("cards/2")).unwrap(), [255]);

    let (dir, a, h) = setup();
    fs::remove_file(dir.join("cards/2")).unwrap();
    h.close(&a).unwrap();
    assert_eq!(latest(&h), body(a.raw()));
    assert!(!dir.join("cards/2").exists());
}

#[test]
fn closing_updates_the_backup_only_with_a_checked_whole_work() {
    // 0は検査なし。1から順に、使える形、検査に通らない形、読めないカード、消えたカード。
    for case in 0..5 {
        let (dir, mut a, h) = setup();
        let mut mine = data(false);
        mine.insert("cards/1".into(), "A".into());
        a.save(mine).unwrap();
        let path = dir.join(L.workspace).join("previous.json");
        let before = fs::read(&path).unwrap();
        let mut b = open(&dir).unwrap();
        let mut other = a.raw().clone();
        other.insert("cards/2".into(), "B".into());
        b.save(other.clone()).unwrap();
        // B の保存でも控えは変わるので、A の控えに戻してから閉じる。
        fs::write(&path, &before).unwrap();
        if case > 0 {
            a.check_record(move |f| case != 2 && f.contains_key("cards/2"));
        }
        match case {
            3 => fs::write(dir.join("cards/2"), [255]).unwrap(),
            4 => fs::remove_file(dir.join("cards/2")).unwrap(),
            _ => (),
        }
        Writer::start(a).unwrap().close().unwrap();
        if case == 1 {
            assert_eq!(Store::previous(&dir, L).unwrap(), other);
        } else {
            assert_eq!(fs::read(&path).unwrap(), before);
        }
        let known = if case < 2 { "B" } else { "前" };
        assert_eq!(latest(&h)["cards/2"], known);
    }
}

#[test]
fn records_and_backups_never_mix_two_versions() {
    use std::sync::atomic::AtomicBool;
    fn numbered(n: u64) -> Files {
        let mut raw = data(false);
        raw.insert("cards/1".into(), n.to_string());
        raw.insert("cards/2".into(), n.to_string());
        raw
    }
    fn whole(raw: &Files) {
        assert_eq!(raw["cards/1"], raw["cards/2"], "二つの版が混ざった");
    }
    let (dir, mut a, h) = setup();
    a.save(numbered(0)).unwrap();
    a.check_record(|f| f.contains_key("cards/1") && f.contains_key("cards/2"));
    let done = Arc::new(AtomicBool::new(false));
    let saves = Arc::new(AtomicU64::new(0));
    let other = {
        let mut b = open(&dir).unwrap();
        let (done, saves) = (done.clone(), saves.clone());
        thread::spawn(move || {
            while !done.load(Ordering::Relaxed) {
                match b.save(numbered(saves.load(Ordering::Relaxed) + 1)) {
                    Ok(_) => {
                        saves.fetch_add(1, Ordering::Relaxed);
                    }
                    Err(Error::Busy(..)) => (),
                    Err(e) => panic!("{e:?}"),
                }
                thread::sleep(Duration::from_millis(1));
            }
        })
    };
    let start = Instant::now();
    let (mut recorded, mut seen) = (0, 0);
    while recorded < 40 && start.elapsed() < Duration::from_secs(60) && !other.is_finished() {
        // 毎回、相手が次の版を書いてから記録し、続く保存と重ねる。
        let now = saves.load(Ordering::Relaxed);
        if now == seen {
            thread::sleep(Duration::from_millis(1));
            continue;
        }
        seen = now;
        let result = if recorded % 2 == 0 {
            h.close(&a)
        } else {
            h.saved(&a).map(|_| ())
        };
        match result {
            Ok(()) => recorded += 1,
            Err(Error::Busy(..)) => (),
            Err(e) => panic!("{e:?}"),
        }
        // 相手が控えを入れ替えている途中は、読めないことがある。
        if let Ok(previous) = Store::previous(&dir, L) {
            whole(&previous);
        }
    }
    done.store(true, Ordering::Relaxed);
    other.join().unwrap();
    assert!(recorded >= 20, "{recorded}");
    let mut reader = h.reader().unwrap();
    let ids: Vec<_> = reader.list().into_iter().map(|e| e.id).collect();
    assert!(ids.len() >= 10, "{}", ids.len());
    for id in ids {
        whole(&reader.read(&id, None).unwrap());
    }
    whole(&Store::previous(&dir, L).unwrap());
}

#[test]
fn closing_waits_a_second_for_the_other_window() {
    let (dir, mut a, h) = setup();
    let mut mine = data(false);
    mine.insert("cards/1".into(), "A".into());
    a.save(mine).unwrap();
    a.check_record(|_| true);
    let backup = dir.join(L.workspace).join("previous.json");
    let before = fs::read(&backup).unwrap();
    let hold = || {
        let file = File::options()
            .read(true)
            .write(true)
            .open(dir.join(L.workspace).join("lock"))
            .unwrap();
        file.lock().unwrap();
        file
    };
    fs::write(dir.join("cards/2"), "相手").unwrap();
    let file = hold();
    let start = Instant::now();
    assert!(matches!(h.close(&a), Err(Error::Busy(..))));
    let waited = start.elapsed();
    assert!(waited >= Duration::from_secs(1) && waited < Duration::from_secs(5));
    assert_eq!(fs::read(&backup).unwrap(), before);
    let release = thread::spawn(move || {
        thread::sleep(Duration::from_millis(600));
        drop(file);
    });
    h.close(&a).unwrap();
    release.join().unwrap();
    assert_eq!(latest(&h)["cards/2"], "相手");
    assert_eq!(Store::previous(&dir, L).unwrap()["cards/2"], "相手");
}

#[test]
fn pressed_actions_wait_a_second_for_the_other_window() {
    let (dir, mut s, h) = setup();
    let first = h.named(&s, "先".into()).unwrap();
    s.save(data(true)).unwrap();
    let home = h.branch().unwrap();
    let lock = dir.join(L.workspace).join("lock");
    let hold = || {
        let file = File::options().read(true).write(true).open(&lock).unwrap();
        file.lock().unwrap();
        file
    };
    type Act<'a> = Box<dyn Fn(&mut Store) -> Result<()> + 'a>;
    let acts: [(&str, Act); 7] = [
        ("変更前", Box::new(|s| h.before_change(s).map(drop))),
        ("名前", Box::new(|s| h.named(s, "後".into()).map(drop))),
        ("手動", Box::new(|s| h.saved(s).map(drop))),
        (
            "分ける",
            Box::new(|s| {
                let seen = s.stamp();
                h.fork(s, &seen, None, "別".into()).map(drop)
            }),
        ),
        (
            "切り替え",
            Box::new(|s| {
                let seen = s.stamp();
                h.switch(s, &seen, &home).map(|r| assert!(r.is_some()))
            }),
        ),
        (
            "戻す",
            Box::new(|s| {
                let seen = s.stamp();
                h.restore(s, &seen, &first).map(drop)
            }),
        ),
        (
            "控え",
            Box::new(|_| Store::restore(&dir, L, |_, _| Ok(vec![])).map(drop)),
        ),
    ];
    for (name, act) in &acts {
        let file = hold();
        let start = Instant::now();
        assert!(matches!(act(&mut s), Err(Error::Busy(..))), "{name}");
        let waited = start.elapsed();
        assert!(
            waited >= Duration::from_secs(1) && waited < Duration::from_secs(5),
            "{name} {waited:?}"
        );
        if *name == "変更前" {
            // 競合を観測したら、次の試行の前に相手のロックを放す。
            locking::RELEASE_ON_BUSY.set(Some(file));
            act(&mut s).unwrap();
            assert!(locking::RELEASE_ON_BUSY.take().is_none());
            continue;
        }
        let release = thread::spawn(move || {
            thread::sleep(Duration::from_millis(600));
            drop(file);
        });
        act(&mut s).unwrap_or_else(|e| panic!("{name}: {e:?}"));
        release.join().unwrap();
    }
}

#[test]
fn a_change_from_the_other_window_is_refused_without_waiting() {
    let (dir, mut s, h) = setup();
    let first = h.named(&s, "先".into()).unwrap();
    let seen = s.stamp();
    fs::write(dir.join("cards/2"), "相手").unwrap();
    let start = Instant::now();
    assert!(matches!(
        h.restore(&mut s, &seen, &first),
        Err(Error::Stale { .. })
    ));
    assert!(start.elapsed() < Duration::from_millis(900));
}

#[test]
fn unused_files_and_unfinished_writes_are_left_out() {
    let (dir, mut a, h) = setup();
    fs::write(dir.join("cards/9"), "使っていない").unwrap();
    a.check_record(|f| f.remove("cards/9").is_some());
    let count = rows(&h).len();
    h.close(&a).unwrap();
    assert_eq!(rows(&h).len(), count);
    fs::write(dir.join("cards/2"), "書きかけ").unwrap();
    let log = dir.join(L.workspace).join("commit.json");
    fs::write(&log, "{}").unwrap();
    h.close(&a).unwrap();
    assert_eq!(latest(&h), body(a.raw()));
    fs::remove_file(log).unwrap();
    h.close(&a).unwrap();
    assert_eq!(latest(&h)["cards/2"], "書きかけ");
}

#[test]
fn missing_work_is_not_recreated() {
    let dir = Folder::new();
    let root = dir.join("work");
    let mut a = Store::create(&root, L, data(false)).unwrap();
    let (h, _) = a.history(Options::default());
    fs::rename(&root, dir.join("moved")).unwrap();
    assert!(matches!(h.close(&a), Err(Error::Missing(..))));
    assert!(!root.exists());
}

#[test]
fn connected_auto_reads_only_when_due() {
    let dir = Folder::new();
    let mut a = Store::create(&dir, L, data(false)).unwrap();
    let mut b = open(&dir).unwrap();
    let time = Arc::new(AtomicU64::new(DAY));
    let checks = Arc::new(AtomicU64::new(0));
    let count = checks.clone();
    a.check_record(move |files| {
        count.fetch_add(1, Ordering::Relaxed);
        files[&view()] == "前"
    });
    let (h, _) = a.history(Options {
        interval: 100,
        ..options(&time)
    });
    let mut other = data(false);
    other.insert("cards/2".into(), "B".into());
    other.insert(view(), "別の視点".into());
    b.save(other.clone()).unwrap();
    let mut mine = data(false);
    mine.insert("cards/1".into(), "A".into());
    a.save(mine.clone()).unwrap();
    assert_eq!(rows(&h).len(), 1);
    assert_eq!(checks.load(Ordering::Relaxed), 0);
    time.fetch_add(101, Ordering::Relaxed);
    mine.insert("cards/1".into(), "続き".into());
    a.save(mine.clone()).unwrap();
    assert_eq!(checks.load(Ordering::Relaxed), 1);
    other.insert("cards/1".into(), "続き".into());
    assert_eq!(latest(&h), body(&other));
    assert_eq!(a.raw(), &mine);
    assert_eq!(Store::previous(&dir, L).unwrap()["cards/2"], "前");
    time.fetch_add(101, Ordering::Relaxed);
    h.auto(&mine).unwrap();
    assert_eq!(latest(&h), body(&mine));
    h.save(&data(false), Reason::Named, None).unwrap();
    assert_eq!(latest(&h), body(&data(false)));
}

#[test]
fn store_keeps_pending_warnings_until_received() {
    let (_dir, mut s, h) = setup();
    s.on_commit(|_| Err(Error::Corrupt("hook".into())));
    s.save(data(true)).unwrap();
    let path = h.0.dir.join("labels");
    fs::write(path, b"?").unwrap();
    h.reader().unwrap();
    s.save(data(false)).unwrap();
    assert!(matches!(s.take_warning(), Some(Error::Corrupt(name)) if name == "hook"));
    assert!(matches!(s.take_warning(), Some(Error::Corrupt(name)) if name.ends_with("labels")));
    s.save(data(true)).unwrap();
    assert!(s.take_warning().is_none());
    Writer::start(s).unwrap().close().unwrap();
}

#[test]
fn store_and_writer_share_history_warnings() {
    let (dir, mut s, h) = setup();
    let branch = h.branch().unwrap();
    s.save(data(true)).unwrap();
    let bad = h.before_ai(&s).unwrap();
    s.save(data(false)).unwrap();
    let good = h.named(&s, "元".into()).unwrap();
    fs::write(h.0.dir.join(format!("{bad}.point")), b"?").unwrap();
    drop((s, h));

    let mut s = open(&dir).unwrap();
    let (h, choice) = s.history(options(&Arc::new(AtomicU64::new(DAY))));
    assert_eq!(choice, Choice::Matching);
    assert!(matches!(s.take_warning(), Some(Error::Corrupt(_))));
    s.save(data(true)).unwrap();
    let auto = rows(&h).last().unwrap().id.clone();
    assert_eq!(h.named(&s, "次".into()).unwrap(), auto);
    let imported = h
        .import(&data(false), 1, Reason::Auto, None, "old")
        .unwrap();
    assert_eq!(
        h.import(&data(false), 1, Reason::Auto, None, "old")
            .unwrap(),
        imported
    );
    let seen = s.stamp();
    h.fork(&mut s, &seen, None, "別".into()).unwrap();
    h.switch(&mut s, &seen, &branch).unwrap().unwrap();
    assert!(matches!(
        h.restore(&mut s, &seen, &bad),
        Err(Error::Corrupt(_))
    ));
    h.restore(&mut s, &seen, &good).unwrap();
    // 視点は履歴に入らず、今のまま残る。
    let mut restored = data(false);
    restored.insert(view(), "後".into());
    assert_eq!(s.raw(), &restored);
    assert!(s.take_warning().is_none());
    Writer::start(s).unwrap().close().unwrap();
    drop(h);

    let mut s = open(&dir).unwrap();
    let (h, _) = s.history(Options::default());
    fs::write(h.0.dir.join(format!("{auto}.point")), b"?").unwrap();
    h.before_ai(&s).unwrap();
    for _ in 0..2 {
        assert!(matches!(s.take_warning(), Some(Error::Corrupt(_))));
    }
    assert!(s.take_warning().is_none());
    assert!(h.take_warning().is_none());
    Writer::start(s).unwrap().close().unwrap();
}

#[test]
fn later_damage_reaches_the_store() {
    let (dir, s, h) = setup();
    let id = h.named(&s, "先".into()).unwrap();
    let path = h.0.dir.join(format!("{id}.point"));
    drop((s, h));
    // 大きさと更新時刻が同じまま壊れた形。
    let time = fs::metadata(&path).unwrap().modified().unwrap();
    let mut bytes = fs::read(&path).unwrap();
    *bytes.last_mut().unwrap() ^= 1;
    fs::write(&path, bytes).unwrap();
    let file = File::options().write(true).open(&path).unwrap();
    file.set_modified(time).unwrap();
    drop(file);
    let mut s = open(&dir).unwrap();
    s.save(data(true)).unwrap();
    let (_h, _) = s.history(Options::default());
    let start = std::time::Instant::now();
    let warning = loop {
        if let Some(e) = s.take_warning() {
            break e;
        }
        assert!(start.elapsed().as_secs() < 10);
        thread::sleep(std::time::Duration::from_millis(5));
    };
    assert!(matches!(warning, Error::Corrupt(_)));
    assert!(s.take_warning().is_none());
}

// ほかのプログラムがファイルを開いていて入れ替えを断られても、中身が残り、続きから進める。
#[cfg(windows)]
#[test]
fn refused_replacement_keeps_everything() {
    use std::os::windows::fs::OpenOptionsExt;
    for name in ["project.json", "index", "labels", "state.json"] {
        let (dir, mut s, h) = setup();
        let first = h.named(&s, "先".into()).unwrap();
        s.save(data(true)).unwrap();
        let seen = s.stamp();
        h.restore(&mut s, &seen, &first).unwrap();
        assert!(s.take_warning().is_none());
        let path = match name {
            "project.json" => dir.join(name),
            "state.json" => h.0.dir.parent().unwrap().join(name),
            _ => h.0.dir.join(name),
        };
        let before = rows(&h).len();
        let held = File::options()
            .read(true)
            .share_mode(1)
            .open(&path)
            .unwrap();
        let mut refused = s.save(data(true)).is_err();
        refused |= h.named(&s, "後".into()).is_err();
        let seen = s.stamp();
        refused |= h.restore(&mut s, &seen, &first).is_err();
        refused |= s.take_warning().is_some();
        assert!(refused, "{name}");
        drop(held);
        drop((s, h));

        let mut s = open(&dir).unwrap();
        let either = [body(&data(false)), body(&data(true))];
        assert!(either.contains(&body(s.raw())), "{name}");
        let (h, choice) = s.history(Options::default());
        assert_eq!(choice, Choice::Recorded, "{name}");
        assert!(s.take_warning().is_none(), "{name}");
        s.save(data(true)).unwrap();
        let last = h.named(&s, "次".into()).unwrap();
        let mut r = h.reader().unwrap();
        let list = r.list();
        assert!(list.len() >= before);
        for e in list {
            e.point.unwrap();
            r.read(&e.id, None).unwrap();
        }
        assert_eq!(r.read(&last, None).unwrap(), body(s.raw()), "{name}");
        let seen = s.stamp();
        h.restore(&mut s, &seen, &first).unwrap();
        assert_eq!(body(s.raw()), body(&data(false)), "{name}");
    }
}

/// 前の物を退かした直後に落ちた形でも、写しと名前を失わない。
#[test]
fn a_stop_between_the_two_names_keeps_the_history() {
    for name in ["index", "labels"] {
        let (dir, mut s, h) = setup();
        let first = h.named(&s, "先".into()).unwrap();
        s.save(data(true)).unwrap();
        let second = h.named(&s, "後".into()).unwrap();
        let path = h.0.dir.join(name);
        if name == "labels" {
            // 控えは、退かす前に今の中身で書き終わっている。
            fs::copy(&path, h.0.dir.join("labels.old")).unwrap();
        }
        fs::rename(&path, h.0.dir.join(format!("{name}~RF12ab34.TMP"))).unwrap();
        drop((s, h));

        let mut s = open(&dir).unwrap();
        let (h, choice) = s.history(Options::default());
        assert_eq!(choice, Choice::Matching, "{name}");
        assert!(s.take_warning().is_none(), "{name}");
        let names: Vec<_> = rows(&h).into_iter().filter_map(|p| p.label).collect();
        assert_eq!(names, ["先", "後"], "{name}");
        h.label(&second, Some("次".into())).unwrap();
        assert_eq!(rows(&h).last().unwrap().label.as_deref(), Some("次"));
        let seen = s.stamp();
        h.restore(&mut s, &seen, &first).unwrap();
        assert_eq!(body(s.raw()), body(&data(false)));
    }
}

/// 入れ替えが断られ続けても、保存、名前付け、戻す、分けるが済む。
#[cfg(windows)]
#[test]
fn refused_names_are_put_aside() {
    let (dir, mut s, h) = setup();
    let first = h.named(&s, "先".into()).unwrap();
    crate::patient::REFUSE.set(true);
    let work = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        s.save(data(true)).unwrap();
        h.named(&s, "後".into()).unwrap();
        let seen = s.stamp();
        h.restore(&mut s, &seen, &first).unwrap();
        let seen = s.stamp();
        h.fork(&mut s, &seen, None, "別".into()).unwrap();
    }));
    crate::patient::REFUSE.set(false);
    work.unwrap();
    assert!(s.take_warning().is_none());
    let branch = h.branch();
    drop((s, h));
    let mut s = open(&dir).unwrap();
    assert_eq!(body(s.raw()), body(&data(false)));
    let (h, choice) = s.history(Options::default());
    assert_eq!((choice, h.branch()), (Choice::Recorded, branch));
    assert!(s.take_warning().is_none());
}

#[test]
fn raw_restore_and_old_writer() {
    let (dir, mut s, h) = setup();
    let first = h.named(&s, "先".into()).unwrap();
    assert_eq!(rows(&h).len(), 1);
    let seen = s.stamp();
    s.save(data(true)).unwrap();
    assert!(matches!(
        h.restore(&mut s, &seen, &first),
        Err(Error::Stale { .. })
    ));
    let mut canonical = data(true);
    canonical.insert(L.head.into(), "前".into());
    s.adopt(data(true), canonical).unwrap();
    let mark = s.stamp();
    let r = h.restore(&mut s, &mark, &first).unwrap();
    let mut expected = data(false);
    expected.insert(view(), "後".into());
    assert_eq!(r.raw, expected);
    assert_eq!(open(&dir).unwrap().raw(), &expected);
    let list = rows(&h);
    assert_eq!(list.len(), 3);
    assert_eq!(list[1].id, r.before);
    assert_eq!(list[2].id, r.after);
    let p = list[2].point.as_ref().unwrap();
    assert_eq!(p.parent.as_ref(), Some(&r.before));
    assert_eq!(p.from.as_ref(), Some(&first));
    assert_eq!(p.branch, first);
    let mut reader = h.reader().unwrap();
    assert_eq!(
        reader
            .read(&first, Some(&BTreeSet::from([L.head.into()])))
            .unwrap()
            .len(),
        1
    );
    assert!(
        reader
            .diff(&first, Against::Current(&expected))
            .unwrap()
            .is_empty()
    );
    assert!(
        !reader
            .diff(&first, Against::Point(&r.before))
            .unwrap()
            .contains(&view())
    );
    let mut old = open(&dir).unwrap();
    old.save(data(true)).unwrap();
    let mut again = open(&dir).unwrap();
    let (new, c) = again.history(Options::default());
    assert_eq!(c, Choice::Recorded);
    assert_eq!(
        rows(&new).last().unwrap().point.as_ref().unwrap().branch,
        first
    );
    assert_eq!(rows(&new).len(), 4);
}

#[test]
fn busy_restore_and_deferred_hook() {
    let (_dir, mut s, h) = setup();
    let id = h.branch().unwrap();
    let p = h.prepare(s.raw(), None, &id).unwrap();
    let seen = s.stamp();
    let start = std::time::Instant::now();
    assert!(matches!(
        h.restore(&mut s, &seen, &id),
        Err(Error::Busy(..))
    ));
    assert!(start.elapsed() < std::time::Duration::from_secs(1));
    drop(p);
    let auto = h.clone();
    s.on_commit(move |raw| {
        let _prepared = auto.prepare(&data(false), None, &id)?;
        auto.auto(raw).map(|_| ())
    });
    s.save(data(true)).unwrap();
    assert!(matches!(s.take_warning(), Some(Error::Busy(..))));
    assert_eq!(rows(&h).len(), 1);
    assert_eq!(*s.raw(), data(true));
    h.save(&data(false), Reason::Auto, None).unwrap();
    assert_eq!(rows(&h).len(), 3);
    h.close(&s).unwrap();
    assert_eq!(rows(&h).len(), 4);
}

#[test]
fn blocked_and_retry() {
    let (_dir, mut s, h) = setup();
    let id = rows(&h)[0].id.clone();
    let seen = s.stamp();
    h.fork(&mut s, &seen, None, "別".into()).unwrap();
    let active = h.branch();
    let path = &h.0.dir;
    let saved = path.with_file_name("saved");
    fs::rename(path, &saved).unwrap();
    fs::write(path, b"x").unwrap();
    s.save(data(true)).unwrap();
    assert!(s.take_warning().is_some());
    let seen = s.stamp();
    assert!(h.restore(&mut s, &seen, &id).is_err());
    assert!(h.fork(&mut s, &seen, None, "新".into()).is_err());
    assert!(h.switch(&mut s, &seen, &id).is_err());
    assert_eq!(h.branch(), active);
    assert_eq!(*s.raw(), data(true));
    fs::remove_file(path).unwrap();
    fs::rename(saved, path).unwrap();
    h.close(&s).unwrap();
    assert_eq!(rows(&h).len(), 3);
}

#[test]
fn interval_clock_and_deduplication() {
    let dir = Folder::new();
    let time = Arc::new(AtomicU64::new(DAY));
    let mut s = Store::create(&dir, L, data(false)).unwrap();
    let (h, _) = s.history(Options {
        now: options(&time).now,
        ..Options::default()
    });
    time.store(DAY - 1, Ordering::Relaxed);
    s.save(data(true)).unwrap();
    assert_eq!(rows(&h).len(), 1);
    time.store(DAY + 600_000, Ordering::Relaxed);
    let mut changed = data(true);
    changed.insert(view(), "視点".into());
    s.save(changed).unwrap();
    assert_eq!(rows(&h).len(), 2);
    time.store(0, Ordering::Relaxed);
    s.save(data(false)).unwrap();
    h.close(&s).unwrap();
    let list = rows(&h);
    assert_eq!(list.len(), 3);
    assert!(list[2].id > list[1].id);
    let mut hashes = BTreeSet::new();
    for e in fs::read_dir(&h.0.dir).unwrap() {
        let path = e.unwrap().path();
        if path.extension().is_some_and(|x| x == "pack") {
            for key in pack(&path).unwrap().into_keys() {
                assert!(hashes.insert(key))
            }
        }
    }
    assert_eq!(hashes.len(), 5);
}

#[test]
fn damaged_files_and_rebuild() {
    let (dir, mut s, h) = setup();
    let first = h.named(&s, "元".into()).unwrap();
    h.label(&first, Some("次".into())).unwrap();
    s.save(data(true)).unwrap();
    let second = h.before_ai(&s).unwrap();
    s.save(data(false)).unwrap();
    h.close(&s).unwrap();
    let path = &h.0.dir;
    let index = path.join("index");
    let bytes = fs::read(&index).unwrap();
    for remove in [true, false] {
        if remove {
            fs::remove_file(&index).unwrap()
        } else {
            fs::write(&index, b"?").unwrap()
        }
        open(&dir).unwrap().history(Options::default());
        assert_eq!(fs::read(&index).unwrap(), bytes);
    }
    fs::write(path.join("labels"), b"?").unwrap();
    assert_eq!(rows(&h)[0].label.as_deref(), Some("元"));
    for ext in ["pack", "point"] {
        let file = path.join(format!("{second}.{ext}"));
        let good = fs::read(&file).unwrap();
        fs::write(&file, b"?").unwrap();
        let list = rows(&h);
        assert!(list[0].point.is_ok() && list[1].point.is_err() && list[2].point.is_ok());
        assert!(h.used_blobs(|_| Ok(BTreeSet::new())).is_err());
        assert!(h.compact().is_err());
        fs::write(file, good).unwrap();
    }
    fs::write(
        path.join(format!("{second}.point")),
        b"theo-history 2 point x\n",
    )
    .unwrap();
    assert!(matches!(h.before_ai(&s), Err(Error::Newer(_))));
}

#[test]
fn branch_fallback_and_reader_thread() {
    let (dir, mut s, h) = setup();
    let mut reader = h.reader().unwrap();
    let id = reader.list()[0].id.clone();
    let worker = thread::spawn(move || {
        for _ in 0..50 {
            assert_eq!(reader.read(&id, None).unwrap()[L.head], "前");
        }
    });
    s.save(data(true)).unwrap();
    h.close(&s).unwrap();
    worker.join().unwrap();
    let state = dir.join(L.workspace).join("state.json");
    fs::write(
        &state,
        r#"{"format":1,"branch":"missing","views":{},"requests":[]}"#,
    )
    .unwrap();
    let mut s = open(&dir).unwrap();
    assert_eq!(s.history(Options::default()).1, Choice::Matching);
    assert_eq!(s.request_status("?", None).unwrap(), RequestStatus::Unknown);
    fs::write(&state, b"?").unwrap();
    fs::write(dir.join(L.head), "外").unwrap();
    let mut s = open(&dir).unwrap();
    assert_eq!(s.history(Options::default()).1, Choice::Latest);
    assert!(!state.exists());
}

#[test]
fn retention_boundaries() {
    let now = 40 * DAY + 1_800_000;
    let points = |ages: &[u64]| {
        ages.iter()
            .enumerate()
            .map(|(i, age)| Point {
                id: i.to_string(),
                time: now - age,
                reason: Reason::Auto,
                branch: "b".into(),
                parent: None,
                from: None,
                request: None,
                files: Files::new(),
            })
            .collect::<Vec<_>>()
    };
    let p = points(&[
        DAY + 1,
        DAY,
        DAY - 60_000,
        6 * DAY + 1,
        6 * DAY,
        7 * DAY + 1,
        7 * DAY,
        0,
    ]);
    assert_eq!(
        discard(&p, &Files::new(), now, 0),
        BTreeSet::from(["0".into(), "3".into(), "5".into()])
    );
    let p = points(&[8 * DAY + 1_800_001, 8 * DAY + 1_800_000, 0]);
    assert!(discard(&p, &Files::new(), now, 0).is_empty());
    assert_eq!(discard(&p, &Files::new(), now, 60).len(), 1);
    let mut p = points(&[30 * DAY + 1, 30 * DAY, 29 * DAY + 1, 29 * DAY, 0]);
    for q in &mut p {
        q.reason = Reason::Other
    }
    assert!(discard(&p, &Files::new(), now, 0).is_empty());
    for reason in [Reason::BeforeAi, Reason::External] {
        for q in &mut p {
            q.reason = reason
        }
        assert_eq!(
            discard(&p, &Files::new(), now, 0),
            BTreeSet::from(["0".into()])
        );
    }
    assert!(discard(&p, &Files::from([("0".into(), "名".into())]), now, 0).is_empty());
}

#[test]
#[ignore = "容量と時間を計測"]
fn thousand_files() {
    use std::time::Instant;
    for enabled in [false, true] {
        let dir = Folder::new();
        let mut raw = data(false);
        for i in 0..1000 {
            raw.insert(
                format!("cards/{i}"),
                format!("本文 {i} {}", "あ".repeat(100)),
            );
        }
        let mut s = Store::create(&dir, L, raw.clone()).unwrap();
        let start = Instant::now();
        let h = enabled.then(|| s.history(options(&Arc::new(AtomicU64::new(0)))).0);
        let first = start.elapsed();
        let start = Instant::now();
        for i in 1..100 {
            for j in 0..3 {
                raw.insert(format!("cards/{}", i * 3 + j), format!("編集 {i} {j}"));
            }
            s.save(raw.clone()).unwrap();
        }
        println!(
            "履歴 {enabled} 初回 {first:?} 保存99回 {:?}",
            start.elapsed()
        );
        if let Some(h) = h {
            let bytes: u64 = fs::read_dir(&h.0.dir)
                .unwrap()
                .map(|e| e.unwrap().metadata().unwrap().len())
                .sum();
            let start = Instant::now();
            let mut r = h.reader().unwrap();
            let list = r.list();
            assert_eq!(list.len(), 100);
            let elapsed = start.elapsed();
            let start = Instant::now();
            assert_eq!(r.read(&list[99].id, None).unwrap().len(), raw.len() - 1);
            println!("容量 {bytes} 一覧 {elapsed:?} 一時点 {:?}", start.elapsed());
        }
    }
}
#[test]
fn retry_after_commit() {
    for reopen in [false, true] {
        let (dir, mut s, h) = setup();
        let target = rows(&h)[0].id.clone();
        s.save(data(true)).unwrap();
        let path = h.0.dir.clone();
        let log = path.with_file_name("commit.json");
        s.on_step(move |n| {
            if n > 3 && !log.exists() {
                fs::rename(&path, path.with_file_name("offline"))?;
                fs::write(&path, b"x")?;
            }
            Ok(())
        });
        let seen = s.stamp();
        let restored = h.restore(&mut s, &seen, &target).unwrap();
        assert!(s.take_warning().is_some());
        assert_eq!(s.raw()[L.head], "前");
        fs::remove_file(&h.0.dir).unwrap();
        fs::rename(h.0.dir.with_file_name("offline"), &h.0.dir).unwrap();
        if reopen {
            let mut next = open(&dir).unwrap();
            next.history(Options::default());
            assert!(next.take_warning().is_none());
        } else {
            h.close(&s).unwrap();
        }
        let list = rows(&h);
        let p = list.last().unwrap().point.as_ref().unwrap();
        assert_eq!(p.id, restored.after);
        assert_eq!(p.reason, Reason::Restored);
        assert_eq!(p.parent.as_ref(), Some(&restored.before));
    }
}

#[test]
fn writer_close_and_references() {
    let (_dir, s, h) = setup();
    let writer = Writer::start(s).unwrap();
    writer.save(data(true)).unwrap().wait().unwrap();
    writer.close().unwrap();
    let list = rows(&h);
    assert_eq!(list.len(), 2);
    h.label(&list[1].id, Some("名前".into())).unwrap();
    h.label(&list[1].id, None).unwrap();
    assert_eq!(rows(&h)[1].label, None);
    assert_eq!(
        h.used_blobs(|raw| Ok(BTreeSet::from([raw[L.head].clone()])))
            .unwrap(),
        BTreeSet::from(["前".into(), "後".into()])
    );
}

#[cfg(feature = "fault")]
#[path = "fault.rs"]
mod fault;

#[test]
fn views_labels_and_recovery() {
    let (dir, mut s, h) = setup();
    let first = h.branch().unwrap();
    let seen = s.stamp();
    let fork = h.fork(&mut s, &seen, None, "同名".into()).unwrap();
    let second = fork.after;
    assert_eq!(fork.after_stamp, seen);
    assert!(h.switch(&mut s, &seen, &second).unwrap().is_none());
    let mut changed = s.raw().clone();
    changed.insert(view(), "別視点".into());
    s.save(changed.clone()).unwrap();
    h.switch(&mut s, &seen, &first).unwrap().unwrap();
    assert_eq!(s.raw(), &data(false));
    h.switch(&mut s, &seen, &second).unwrap().unwrap();
    assert_eq!(s.raw(), &changed);
    assert_eq!(rows(&h).len(), 2);
    h.rename_branch(&first, "同名".into()).unwrap();
    assert!(matches!(
        h.delete_branch(&second),
        Err(BranchError::Current)
    ));
    h.delete_branch(&first).unwrap();
    assert!(h.switch(&mut s, &seen, &first).is_err());
    h.undelete_branch(&first).unwrap();
    let labels = h.0.dir.join("labels");
    h.rename_branch(&second, "別".into()).unwrap();
    fs::write(&labels, b"?").unwrap();
    let list = h.reader().unwrap().branches();
    assert_eq!(list.len(), 2);
    assert!(list.iter().all(|b| b.labels_damaged));
    h.switch(&mut s, &seen, &first).unwrap().unwrap();
    fs::write(dir.join(L.workspace).join("state.json"), b"?").unwrap();
    let mut reopened = open(&dir).unwrap();
    let (h, choice) = reopened.history(Options::default());
    assert_eq!(choice, Choice::Matching);
    assert_eq!(
        h.reader()
            .unwrap()
            .branches()
            .iter()
            .filter(|b| b.current)
            .count(),
        1
    );
    let other = if h.branch().as_ref() == Some(&first) {
        &second
    } else {
        &first
    };
    h.switch(&mut reopened, &seen, other).unwrap().unwrap();
    let newer = br#"{"format":2}"#;
    fs::write(&labels, newer).unwrap();
    assert!(matches!(
        h.rename_branch(other, "不可".into()),
        Err(Error::Newer(_))
    ));
    assert!(matches!(
        h.fork(&mut reopened, &seen, None, "不可".into()),
        Err(Error::Newer(_))
    ));
    assert_eq!(fs::read(labels).unwrap(), newer);
}

#[test]
fn external_and_legacy_changes_follow_branch() {
    let (dir, mut s, h) = setup();
    let first = h.branch().unwrap();
    let seen = s.stamp();
    let second = h.fork(&mut s, &seen, None, "別".into()).unwrap().after;
    fs::write(dir.join(L.head), "外").unwrap();
    let mut s = open(&dir).unwrap();
    let (h, _) = s.history(Options::default());
    let seen = s.stamp();
    let r = h.switch(&mut s, &seen, &first).unwrap().unwrap();
    assert_eq!(r.before_stamp, seen);
    assert_eq!(
        h.reader().unwrap().read(&r.before, None).unwrap()[L.head],
        "外"
    );
    open(&dir).unwrap().save(data(true)).unwrap();
    let mut s = open(&dir).unwrap();
    let (h, _) = s.history(Options::default());
    let seen = s.stamp();
    h.switch(&mut s, &seen, &second).unwrap().unwrap();
    assert_eq!(s.raw()[L.head], "外");
    let seen = s.stamp();
    h.switch(&mut s, &seen, &first).unwrap().unwrap();
    assert_eq!(s.raw(), &data(true));
}

#[test]
fn names_and_outside_changes() {
    let (_dir, mut s, h) = setup();
    s.save(data(true)).unwrap();
    let id = h.save(s.raw(), Reason::External, None).unwrap();
    s.save(data(false)).unwrap();
    let last = h.named(&s, "後".into()).unwrap();
    let reason = |h: &History| {
        let row = rows(h).into_iter().find(|e| e.id == id).unwrap();
        row.point.unwrap().reason
    };
    assert_eq!(reason(&h), Reason::External);

    // この理由を知らない版が、写しだけを「その他」で書き直した形。
    let index = h.0.dir.join("index");
    let mut c = decode::<Catalog>(&index, "index").unwrap();
    for p in &mut c.points {
        if p.id == id {
            p.reason = Reason::Other
        }
    }
    put(&h.0.dir, "index", &encode("index", &c)).unwrap();
    assert_eq!(reason(&h), Reason::External);

    // 束がなくても名前は読める。
    for file in fs::read_dir(&h.0.dir).unwrap() {
        let path = file.unwrap().path();
        if path.extension().is_some_and(|x| x == "pack") {
            fs::remove_file(path).unwrap()
        }
    }
    let r = h.reader().unwrap();
    let expected: BTreeSet<_> = body(&data(true)).into_keys().collect();
    assert_eq!(r.names(&id).unwrap(), expected);
    assert!(matches!(r.names("000999-00000000"), Err(Error::Unknown(_))));
    fs::write(h.0.dir.join(format!("{last}.point")), b"?").unwrap();
    let r = h.reader().unwrap();
    assert!(matches!(r.names(&last), Err(Error::Corrupt(_))));
    assert_eq!(r.names(&id).unwrap(), expected);
}

#[test]
fn reading_writes_nothing() {
    type Seen = BTreeMap<PathBuf, (Vec<u8>, std::time::SystemTime)>;
    fn all(dir: &Path) -> Seen {
        let mut found = Seen::new();
        for e in fs::read_dir(dir).unwrap() {
            let path = e.unwrap().path();
            let time = path.metadata().unwrap().modified().unwrap();
            if path.is_dir() {
                found.extend(all(&path));
                found.insert(path, (vec![], time));
            } else {
                found.insert(path.clone(), (fs::read(path).unwrap(), time));
            }
        }
        found
    }
    #[allow(clippy::permissions_set_readonly_false)]
    fn protect(dir: &Path, on: bool) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::Permissions::from_mode(if on { 0o555 } else { 0o755 });
            fs::set_permissions(dir, mode).unwrap();
        }
        for path in all(dir).into_keys().filter(|p| p.is_file()) {
            let mut mode = path.metadata().unwrap().permissions();
            mode.set_readonly(on);
            fs::set_permissions(path, mode).unwrap();
        }
    }

    let empty = Folder::new();
    let root: &Path = &empty;
    fs::create_dir_all(root).unwrap();
    for path in ["history", "inner/history"] {
        let r = History::new(&root.join(path), |_| false, Options::default());
        let r = r.reader().unwrap();
        assert!(r.missing() && r.list().is_empty() && r.branches().is_empty());
    }
    assert!(all(root).is_empty());

    let (_dir, mut s, h) = setup();
    s.save(data(true)).unwrap();
    let id = h.named(&s, "前".into()).unwrap();
    let dir = h.0.dir.clone();
    drop((s, h));
    // 一覧の写しが壊れていても、ロックがなくても、直さずに読む。
    for broken in [false, true] {
        if broken {
            fs::write(dir.join("index"), b"?").unwrap();
        }
        protect(&dir, true);
        let before = all(&dir);
        let mut r = History::new(&dir, |_| false, Options::default())
            .reader()
            .unwrap();
        assert!(!r.missing());
        assert!(r.list().iter().any(|e| e.id == id));
        assert!(!r.names(&id).unwrap().is_empty());
        assert!(!r.read(&id, None).unwrap().is_empty());
        let after = all(&dir);
        protect(&dir, false);
        assert_eq!(before, after);
    }
}

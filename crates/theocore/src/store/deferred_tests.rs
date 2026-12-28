//! 自動の記録がほかの窓の保存と重なった時に、形が必ず後で残ることを確かめる。
use super::failures::support::{Folder, L, data};
use super::*;
use crate::history::{History, Options};
use std::{
    sync::Arc,
    sync::atomic::{AtomicU64, Ordering},
};

fn work(text: &str) -> Files {
    let mut raw = data(false);
    raw.insert("cards/2".into(), text.into());
    raw
}
fn connect(s: &mut Store) -> History {
    let time = AtomicU64::new(1);
    let (h, _) = s.history(Options {
        interval: 0,
        now: Arc::new(move || time.fetch_add(1, Ordering::Relaxed)),
    });
    assert!(s.take_warning().is_none());
    h
}
fn setup() -> (Folder, Store, History) {
    let dir = Folder::new();
    let mut s = Store::create(&dir, L, work("始め")).unwrap();
    // 保存と自動の記録の間に、ほかの窓のロックを挟めるようにする。
    s.queued = true;
    let h = connect(&mut s);
    (dir, s, h)
}
fn hold(dir: &Path) -> File {
    let file = File::options()
        .read(true)
        .write(true)
        .open(dir.join(L.workspace).join("lock"))
        .unwrap();
    file.lock().unwrap();
    file
}
/// 保存はできて、続く自動の記録だけが重なる。
fn overlap(dir: &Path, s: &mut Store, text: &str) {
    s.save(work(text)).unwrap();
    let held = hold(dir);
    s.flush_hook();
    drop(held);
    assert!(s.take_warning().is_none(), "{text}");
}
fn texts(h: &History, branch: &str) -> Vec<String> {
    let mut r = h.reader().unwrap();
    let ids: Vec<_> = r
        .list()
        .into_iter()
        .filter(|e| e.point.as_ref().unwrap().branch == branch)
        .map(|e| e.id)
        .collect();
    ids.iter()
        .map(|id| r.read(id, None).unwrap()["cards/2"].clone())
        .collect()
}

#[test]
fn an_overlapped_record_is_kept_until_the_next_chance() {
    for next in ["保存", "名前", "戻す前", "閉じる", "つなぎ直す"] {
        let (dir, mut s, mut h) = setup();
        let branch = h.branch().unwrap();
        for text in ["一", "二", "三"] {
            overlap(&dir, &mut s, text);
        }
        assert_eq!(texts(&h, &branch), ["始め"], "{next}");
        match next {
            "保存" => {
                s.save(work("四")).unwrap();
                s.flush_hook();
            }
            "名前" => drop(h.named(&s, "印".into()).unwrap()),
            "戻す前" => {
                let seen = s.stamp();
                h.restore(&mut s, &seen, &branch).unwrap();
            }
            "閉じる" => Writer::start(s).unwrap().close().unwrap(),
            _ => h = connect(&mut s),
        }
        let texts = texts(&h, &branch);
        let expected: &[&str] = match next {
            "保存" => &["始め", "三", "四"],
            "戻す前" => &["始め", "三", "始め"],
            _ => &["始め", "三"],
        };
        assert_eq!(texts, expected, "{next}");
    }
}

#[test]
fn an_overlapped_record_stays_in_its_own_branch() {
    let (dir, mut s, h) = setup();
    let first = h.branch().unwrap();
    overlap(&dir, &mut s, "一の案");
    let seen = s.stamp();
    let held = hold(&dir);
    assert!(matches!(
        h.fork(&mut s, &seen, None, "別".into()),
        Err(Error::Busy(..))
    ));
    drop(held);
    h.fork(&mut s, &seen, None, "別".into()).unwrap();
    let second = h.branch().unwrap();
    assert_ne!(first, second);
    overlap(&dir, &mut s, "二の案");
    let seen = s.stamp();
    let back = h.switch(&mut s, &seen, &first).unwrap().unwrap();
    assert_eq!(back.raw["cards/2"], "一の案");
    assert_eq!(texts(&h, &first).last().unwrap(), "一の案");
    assert_eq!(texts(&h, &second).last().unwrap(), "二の案");
}

#[test]
fn closing_reports_a_record_that_never_got_its_turn() {
    let (dir, mut s, h) = setup();
    let branch = h.branch().unwrap();
    overlap(&dir, &mut s, "一");
    let held = hold(&dir);
    assert!(matches!(
        Writer::start(s).unwrap().close(),
        Err(Error::Busy(..))
    ));
    drop(held);
    assert_eq!(texts(&h, &branch), ["始め"]);
}

#[test]
fn other_failures_are_told_at_once() {
    let (dir, mut s, _h) = setup();
    let path = dir.join(L.workspace).join("history");
    fs::rename(&path, dir.join(L.workspace).join("saved")).unwrap();
    fs::write(&path, "x").unwrap();
    s.save(work("一")).unwrap();
    s.flush_hook();
    let warning = s.take_warning().unwrap();
    assert!(!matches!(warning, Error::Busy(..)), "{warning:?}");
}

#![cfg(all(feature = "history", feature = "store"))]
//! 1,000枚、100時点での時間と容量。手動で、ほかの試験とは分けて流す。
use std::{
    fs,
    path::PathBuf,
    time::{Duration, Instant},
};
use theocore::{
    history::{Files, History, Options},
    store::{Layout, Store, Writer},
};
const LAYOUT: Layout = Layout {
    workspace: ".measure",
    dirs: &["cards"],
    head: "head.json",
    accepts: |k| k == "head.json" || k.starts_with("cards/"),
    ephemeral: |_| false,
};
struct Temp(PathBuf);
impl Temp {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("履歴の計測 {} {name}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
fn edit(raw: &mut Files, mark: &str, i: usize) {
    for j in 0..3 {
        raw.insert(
            format!("cards/{}.md", (i * 3 + j) % 1000),
            format!("編集 {mark} {i} {j} {}", "い".repeat(100)),
        );
    }
}
#[test]
#[ignore = "1,000枚の作品を読み直す時間を含めて測る"]
fn connected_record_times() {
    use std::sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    };
    let dir = Temp::new("読み直し");
    let mut raw = Files::from([("head.json".into(), "{}".into())]);
    for i in 0..1000 {
        raw.insert(format!("cards/{i}.md"), format!("{i} {}", "あ".repeat(340)));
    }
    let mut store = Store::create(&dir.0, LAYOUT, raw.clone()).unwrap();
    let time = Arc::new(AtomicU64::new(0));
    let clock = time.clone();
    let (h, _) = store.history(Options {
        interval: 600_000,
        now: Arc::new(move || clock.load(Ordering::Relaxed)),
    });
    let (mut ordinary, mut due, mut close) = (Vec::new(), Vec::new(), Vec::new());
    for i in 0..5 {
        let mut save = |mark: &str, times: &mut Vec<Duration>| {
            raw.insert(
                "cards/0.md".into(),
                format!("{mark}{i} {}", "あ".repeat(340)),
            );
            let next = raw.clone();
            timed(times, || store.save(next)).unwrap();
            assert!(store.take_warning().is_none());
        };
        save("通常", &mut ordinary);
        time.fetch_add(600_001, Ordering::Relaxed);
        save("自動", &mut due);
        save("閉じる前", &mut ordinary);
        timed(&mut close, || h.close(&store)).unwrap();
    }
    assert_eq!(h.reader().unwrap().list().len(), 11);
    // 相手の窓の保存が、閉じる時の記録をどれだけ待つか。
    store.check_record(|_| true);
    let other =
        Writer::start(Store::open(&dir.0, LAYOUT, |_| Ok((raw.clone(), raw.clone()))).unwrap())
            .unwrap();
    let (mut alone, mut waiting, mut held) = (Vec::new(), Vec::new(), Vec::new());
    for i in 0..10 {
        raw.insert("cards/1.md".into(), format!("相手{i}"));
        let next = raw.clone();
        let save = || other.save_latest(move || Ok(next)).unwrap().wait().unwrap();
        if i % 2 == 0 {
            timed(&mut alone, save);
            continue;
        }
        std::thread::scope(|s| {
            let waiting = &mut waiting;
            s.spawn(move || {
                std::thread::sleep(Duration::from_millis(20));
                timed(waiting, save)
            });
            timed(&mut held, || h.close(&store)).unwrap();
        });
    }
    show("相手の窓の保存（重なりなし）", alone);
    show("相手の窓の保存（閉じる記録と重なる）", waiting);
    show("その時の閉じる記録（控えの書き込みあり）", held);
    show("通常の保存（全件読み直しなし）", ordinary);
    show("間隔経過後の保存（全件読み直しあり）", due);
    show("閉じる時の記録（全件読み直しあり）", close);
}

fn every(interval: u64) -> Options {
    Options {
        interval,
        ..Default::default()
    }
}
fn show(name: &str, mut times: Vec<Duration>) {
    times.sort();
    let ms = |d: Duration| d.as_secs_f64() * 1000.0;
    println!(
        "{name}: 中央 {:.1}ms 最大 {:.1}ms ({}回)",
        ms(times[times.len() / 2]),
        ms(times[times.len() - 1]),
        times.len()
    );
}
fn timed<T>(times: &mut Vec<Duration>, f: impl FnOnce() -> T) -> T {
    let start = Instant::now();
    let value = f();
    times.push(start.elapsed());
    value
}

#[test]
#[ignore = "1,000枚、100時点の時間と容量を測る"]
fn thousand_cards() {
    let mut raw = Files::from([("head.json".into(), "{}".into())]);
    for i in 0..1000 {
        raw.insert(
            format!("cards/{i}.md"),
            format!("本文 {i} {}", "あ".repeat(100)),
        );
    }
    let dir = Temp::new("一つのファイル");
    let place = dir.0.join("history");
    let h = History::new(&place, |_| false, every(0));
    h.open(&raw, None).unwrap();
    let mut auto = Vec::new();
    for i in 1..100 {
        edit(&mut raw, "自動", i);
        timed(&mut auto, || h.auto(&raw)).unwrap();
    }
    show("自動の記録", auto);
    let mut skipped = Vec::new();
    let idle = History::new(&place, |_| false, every(600_000));
    idle.open(&raw, None).unwrap();
    for i in 0..20 {
        edit(&mut raw, "間隔", i);
        timed(&mut skipped, || idle.auto(&raw)).unwrap();
    }
    show("間隔の中での自動の記録", skipped);
    let mut sizes = [0u64; 3];
    let mut count = [0; 3];
    for e in fs::read_dir(&place).unwrap() {
        let e = e.unwrap();
        let n = match e.path().extension().and_then(|x| x.to_str()) {
            Some("point") => 0,
            Some("pack") => 1,
            _ => 2,
        };
        sizes[n] += e.metadata().unwrap().len();
        count[n] += 1;
    }
    println!(
        "容量 {}KB 時点{}個 {}KB 束{}個 {}KB ほか{}個 {}KB",
        sizes.iter().sum::<u64>() / 1024,
        count[0],
        sizes[0] / 1024,
        count[1],
        sizes[1] / 1024,
        count[2],
        sizes[2] / 1024
    );
    let mut open = Vec::new();
    for _ in 0..5 {
        let again = History::new(&place, |_| false, every(600_000));
        timed(&mut open, || again.open(&raw, None)).unwrap();
    }
    show("作品を開いたときの確認", open);
    let mut list = Vec::new();
    for _ in 0..10 {
        timed(&mut list, || h.reader().unwrap().list());
    }
    show("一覧", list);
    let mut branches = Vec::new();
    let mut history = Vec::new();
    let mut filtered = Vec::new();
    let card_names = ["cards/5.md".to_owned()].into();
    let mut search = Vec::new();
    let allowed = raw.keys().cloned().collect();
    for _ in 0..3 {
        timed(&mut branches, || h.reader().unwrap().branches());
        for (times, names) in [(&mut filtered, Some(&card_names)), (&mut history, None)] {
            timed(times, || {
                for event in h
                    .reader()
                    .unwrap()
                    .object_history("cards/5.md", names, |files| Ok(files.clone()))
                {
                    event.value.unwrap();
                }
            });
        }
        timed(&mut search, || {
            for hit in h
                .reader()
                .unwrap()
                .search(&allowed, |text| text.contains("編集"))
            {
                hit.unwrap();
            }
        });
    }
    show("案の一覧", branches);
    show("一枚の履歴（名前を指定）", filtered);
    show("一枚の履歴（全件）", history);
    show("過去の検索", search);
    fs::rename(place.join("index"), place.join("index.off")).unwrap();
    let mut rebuilt = Vec::new();
    let points = timed(&mut rebuilt, || h.reader().unwrap().list());
    fs::rename(place.join("index.off"), place.join("index")).unwrap();
    show("写しがないときの一覧", rebuilt);
    let mut card = Vec::new();
    let mut whole = Vec::new();
    let names = ["cards/500.md".to_string()].into();
    for p in points.iter().step_by(10) {
        timed(&mut card, || h.reader().unwrap().read(&p.id, Some(&names))).unwrap();
        timed(&mut whole, || h.reader().unwrap().read(&p.id, None)).unwrap();
    }
    show("一枚を読む(一覧を開くのを含む)", card);
    let mut reader = h.reader().unwrap();
    let mut next = Vec::new();
    for p in points.iter().skip(5).step_by(10) {
        timed(&mut next, || reader.read(&p.id, Some(&names))).unwrap();
    }
    show("一覧を開いた後に一枚を読む", next);
    show("一時点の全部を読む", whole);
    let (mut prepare, mut done) = (Vec::new(), Vec::new());
    let mut text = None;
    for p in points.iter().step_by(20) {
        let next = timed(&mut prepare, || h.prepare(&raw, text.as_deref(), &p.id)).unwrap();
        raw = next.restored.raw.clone();
        text = Some(next.state.clone());
        timed(&mut done, || next.done()).unwrap();
    }
    show("戻す用意", prepare);
    show("済んだ", done);

    // PCの混み具合を等しく受けるよう、三つを交互に保存する。
    let mut runs: Vec<_> = [
        ("履歴なし", None),
        ("履歴あり(10分ごと)", Some(600_000)),
        ("履歴あり(毎回)", Some(0)),
    ]
    .into_iter()
    .map(|(name, interval)| {
        let dir = Temp::new(name);
        let mut s = Store::create(&dir.0, LAYOUT, raw.clone()).unwrap();
        let history = interval.map(|n| s.history(every(n)).0);
        assert!(s.take_warning().is_none());
        let w = Writer::start(s).unwrap();
        (name, dir, history, w, raw.clone(), Vec::new(), Vec::new())
    })
    .collect();
    for i in 0..30 {
        for (name, _, _, w, raw, one, second) in &mut runs {
            edit(raw, name, i * 2);
            timed(one, || w.save(raw.clone()).unwrap().wait()).unwrap();
            // 直後の保存は、前の自動の記録が終わるのを待つことがある。
            edit(raw, name, i * 2 + 1);
            timed(second, || w.save(raw.clone()).unwrap().wait()).unwrap();
            std::thread::sleep(Duration::from_millis(400));
        }
    }
    for (name, _dir, history, w, _, one, second) in runs {
        w.close().unwrap();
        if let Some(h) = history {
            println!("{name} 時点 {}個", h.reader().unwrap().list().len());
        }
        show(&format!("{name} 保存"), one);
        show(&format!("{name} 直後の保存"), second);
    }
}

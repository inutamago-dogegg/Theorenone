use super::*;
use crate::shelf::{Error, Shelf};
use serde_json::{Value, json};
use std::{
    fs,
    io::Read,
    path::PathBuf,
    sync::{
        Barrier,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "theo-ref-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }
    fn shelf(&self) -> Shelf {
        Shelf::open(&self.0, "a").unwrap()
    }
    fn put(&self, n: usize, mut v: Value) -> String {
        let id = format!("00000000-0000-0000-0000-{n:012x}");
        let path = self.0.join(&id);
        fs::create_dir(&path).unwrap();
        v["version"] = json!(1);
        v["id"] = json!(id);
        fs::write(path.join("clip.json"), serde_json::to_vec(&v).unwrap()).unwrap();
        id
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
fn sample() -> Reference {
    Reference {
        url: Some("https://example.com/a?utm_source=x".into()),
        ..Reference::default()
    }
}

/// 架空のリンク。サイトの名前と番号を分けて持ち、実在の作品へのリンクと見分けられるようにする。
pub(super) fn work(host: &str, id: &str) -> String {
    format!("{host}/{id}")
}

#[test]
fn sites() {
    for (host, id, site) in [
        ("youtu.be", "zzzzzzzzzzz", "youtube"),
        ("music.youtube.com", "watch?v=zzzzzzzzzzz", "youtube"),
        ("m.youtube.com", "shorts/zzzzzzzzzzz", "youtube"),
        ("www.youtube-nocookie.com", "embed/zzzzzzzzzzz", "youtube"),
        ("youtube.com", "live/zzzzzzzzzzz", "youtube"),
        ("vimeo.com", "00000/abc", "vimeo"),
        ("player.vimeo.com", "video/00000?h=abc", "vimeo"),
        ("sp.nicovideo.jp", "watch/sm00000", "nicovideo"),
        ("nico.ms", "sm00000", "nicovideo"),
        ("www.nicovideo.jp", "watch/sm00000", "nicovideo"),
        ("soundcloud.com", "zzzz/aaaa", "soundcloud"),
        ("soundcloud.com", "zzzz/sets/aaaa", "soundcloud"),
        ("on.soundcloud.com", "aaaa", "page"),
        ("open.spotify.com", "intl-ja/track/zzzz", "spotify"),
        ("music.apple.com", "jp/album/zzzz/0000?i=0001", "apple"),
        ("zzzz.bandcamp.com", "album/aaaa", "bandcamp"),
        ("youtube.com.example", "watch?v=zzzzzzzzzzz", "page"),
        ("youtu.be", "short", "page"),
        ("youtu.be", "0000000000!", "page"),
    ] {
        let path = work(host, id);
        let l = link::read(&format!("https://{path}")).unwrap();
        assert_eq!(l.site, site, "{path}");
        assert_eq!(l.embed.is_some(), !matches!(site, "page" | "bandcamp"));
        if site == "youtube" {
            assert_eq!(l.ref_key, "youtube:zzzzzzzzzzz");
            assert_eq!(
                l.url,
                format!("https://{}", work("www.youtube.com", "watch?v=zzzzzzzzzzz"))
            );
            assert_eq!(
                l.embed_at(90.).unwrap(),
                "https://www.youtube.com/embed/zzzzzzzzzzz?start=90"
            )
        }
        if site == "vimeo" {
            assert_eq!(
                l.embed.unwrap(),
                "https://player.vimeo.com/video/00000?h=abc"
            )
        }
    }
    for (from, to) in [
        (
            work("youtu.be", "zzzzzzzzzzz?si=a&t=9"),
            work("www.youtube.com", "watch?v=zzzzzzzzzzz"),
        ),
        (
            work("open.spotify.com", "intl-ja/track/zzzz?si=a"),
            work("open.spotify.com", "track/zzzz"),
        ),
        (
            work("m.soundcloud.com", "zzzz/aaaa?si=a"),
            work("soundcloud.com", "zzzz/aaaa"),
        ),
        (
            work("music.apple.com", "jp/album/a/000?i=001&l=ja"),
            work("music.apple.com", "jp/album/a/000?i=001"),
        ),
        (
            work("zzzz.bandcamp.com", "track/aaaa?from=a"),
            work("zzzz.bandcamp.com", "track/aaaa"),
        ),
    ] {
        let l = link::read(&format!("https://{from}")).unwrap();
        assert_eq!(l.url, format!("https://{to}"));
    }
    for bad in [
        "",
        "https:///a",
        "ftp://example.com",
        "https://",
        "spotify:track:000",
        "file:///x",
    ] {
        assert!(link::read(bad).is_err())
    }
    for kind in ["track", "playlist", "album", "episode", "show", "artist"] {
        assert_eq!(
            link::read(&format!("https://open.spotify.com/{kind}/000"))
                .unwrap()
                .site,
            "spotify"
        )
    }
    assert_eq!(
        link::read("https://music.apple.com/jp/album/a/000?i=001")
            .unwrap()
            .ref_key,
        link::read("https://music.apple.com/us/song/b/001")
            .unwrap()
            .ref_key
    );
    assert!(link::bandcamp_embed("track", "000").is_some());
}
#[test]
fn clean_and_time() {
    let l = link::read(" http://a:b@www.example.com/x/?b=%20&utm_x=x&fbclid=y&a=2&b=3&ref=q#part ")
        .unwrap();
    assert_eq!(l.url, "http://www.example.com/x/?b=%20&a=2&b=3&ref=q");
    assert_eq!(l.ref_key, "https://example.com/x?b=%20&a=2&b=3&ref=q");
    for hash in ["#/a", "#!a"] {
        assert!(
            link::read(&format!("https://example.com/{hash}"))
                .unwrap()
                .url
                .ends_with(hash)
        )
    }
    for (suffix, n) in [
        ("?t=90", 90.),
        ("?start=90s", 90.),
        ("#t=1m30s", 90.),
        ("?t=1h2m3s", 3723.),
    ] {
        assert_eq!(
            link::read(&format!("https://vimeo.com/000{suffix}"))
                .unwrap()
                .start,
            Some(n)
        )
    }
    assert_eq!(
        link::read("https://nico.ms/sm000?from=12").unwrap().start,
        Some(12.)
    );
    assert!(!format!("{:?}", sample()).contains("example"));
}
#[test]
fn again() {
    let dir = Temp::new();
    let s = dir.shelf();
    let mut r = sample();
    r.title = Some("前".into());
    r.moments.push(Moment {
        at: 1.,
        ..Default::default()
    });
    let a = keep(&s, &r, Body::Link).unwrap();
    assert!(a.new);
    assert_eq!(
        fs::read_to_string(dir.0.join(&a.id).join("original.txt")).unwrap(),
        "https://example.com/a"
    );
    s.hide(&a.id).unwrap();
    r.title = Some("後".into());
    r.author = Some("甲".into());
    r.moments.push(Moment {
        at: 2.,
        ..Default::default()
    });
    let b = keep(&s, &r, Body::Link).unwrap();
    assert!(!b.new);
    assert_eq!(a.id, b.id);
    let v = s.info(&b.id).unwrap();
    assert_eq!(v["title"], "前");
    assert_eq!(v["author"], "甲");
    assert_eq!(v["medium"], "page");
    let mut own = Own::open(dir.shelf());
    own.refresh().unwrap();
    assert_eq!(own.kept("https://example.com/a").unwrap().id, a.id);
    assert!(own.kept("https://example.com/b").is_none());
    assert_eq!(v["moments"].as_array().unwrap().len(), 2);
    assert!(v["moments"][0]["id"].is_string());
    assert!(v.get("memo").is_none());
}
#[test]
fn older_number() {
    let dir = Temp::new();
    let s = dir.shelf();
    let id = dir.put(1, json!({"refKey":"https://example.com/a","extra":7}));
    s.hide(&id).unwrap();
    assert_eq!(keep(&s, &sample(), Body::Link).unwrap().id, id);
    assert_eq!(s.info(&id).unwrap()["extra"], 7);
    assert_eq!(s.list().unwrap().items.len(), 1);
    // 読んである棚からも、隠した物まで同じ一件を見分ける。
    s.hide(&id).unwrap();
    let mut own = Own::open(dir.shelf());
    own.refresh().unwrap();
    assert!(own.kept("https://example.com/a").is_none());
    let k = own.keep(&sample(), Body::Link, &mut |_, _| true).unwrap();
    assert!(!k.new && k.id == id);
    assert_eq!(own.kept("https://example.com/a").unwrap().id, id);
    assert_eq!(own.search("", 9).len(), 1);
    assert_eq!(s.list().unwrap().items.len(), 1)
}
#[test]
fn together() {
    let dir = Temp::new();
    let gate = Barrier::new(8);
    thread::scope(|scope| {
        let jobs: Vec<_> = (0..8)
            .map(|i| {
                let s = Shelf::open(&dir.0, ["a", "b"][i % 2]).unwrap();
                let gate = &gate;
                scope.spawn(move || {
                    let mut r = sample();
                    r.moments.push(Moment {
                        at: i as f64,
                        ..Default::default()
                    });
                    gate.wait();
                    keep(&s, &r, Body::Link).unwrap()
                })
            })
            .collect();
        assert_eq!(
            jobs.into_iter()
                .map(|j| j.join().unwrap())
                .filter(|k| k.new)
                .count(),
            1
        )
    });
    let s = dir.shelf();
    let items = s.list().unwrap().items;
    assert_eq!(items.len(), 1);
    assert_eq!(
        s.info(&items[0].id).unwrap()["moments"]
            .as_array()
            .unwrap()
            .len(),
        8
    )
}
#[test]
fn originals() {
    let dir = Temp::new();
    let s = dir.shelf();
    for ext in ["flac", "m4a", "aac", "opus", "avif", "bmp"] {
        let k = keep(
            &s,
            &sample(),
            Body::Bytes {
                ext,
                bytes: ext.as_bytes(),
            },
        )
        .unwrap();
        assert!(k.new);
        assert!(s.source(&k.id).is_ok())
    }
    let id = dir.put(9, json!({"ext":"future","size":1}));
    assert_eq!(s.list().unwrap().items.len(), 7);
    assert!(s.source(&id).is_err());
    assert!(s.info(&id).is_ok());
    let path = dir.0.join("a.FLAC");
    let bytes = vec![42; 200000];
    fs::write(&path, &bytes).unwrap();
    let r = Reference::default();
    assert!(matches!(
        keep_with(&s, &r, Body::File(&path), &mut |_, _| false),
        Err(Error::Cancelled)
    ));
    assert_eq!(s.list().unwrap().items.len(), 7);
    let k = keep(&s, &r, Body::File(&path)).unwrap();
    let mut copy = Vec::new();
    s.source(&k.id).unwrap().read_to_end(&mut copy).unwrap();
    assert_eq!(copy, bytes);
    assert_eq!(
        keep(
            &s,
            &r,
            Body::Bytes {
                ext: "flac",
                bytes: &bytes
            }
        )
        .unwrap()
        .id,
        k.id
    );
}
#[test]
fn own_refresh() {
    let dir = Temp::new();
    let a = dir.put(1, json!({"title":"Ａｂ がぱ","tags":["夜"],"created":1}));
    let b = dir.put(
        2,
        json!({"memo":"ab ガパ","found":{"near":"夜"},"created":2}),
    );
    let c = dir.put(
        3,
        json!({"title":"AB","moments":[{"at":0,"words":"朝"}],"created":3}),
    );
    let mut own = Own::open(dir.shelf());
    assert_eq!(own.refresh().unwrap(), 0);
    assert_eq!(own.reads, 3);
    assert!(own.search("カ", 5).is_empty());
    assert_eq!(own.search("ｶﾞﾊﾟ", 5).len(), 2);
    assert_eq!(
        own.search("ab ｶﾞﾊﾟ 夜", 5)
            .into_iter()
            .map(|h| h.id)
            .collect::<Vec<_>>(),
        [a.clone(), b.clone(), c.clone()]
    );
    assert_eq!(own.search("", 1)[0].id, c);
    assert_eq!(own.search("朝", 1)[0].id, c);
    own.refresh().unwrap();
    assert_eq!(own.reads, 0);
    let s = dir.shelf();
    s.hide(&a).unwrap();
    let (mut info, mark) = s.inspect(&b).unwrap();
    info["author"] = json!("乙");
    s.update(&b, &mark, info).unwrap();
    fs::remove_file(dir.0.join(c).join("clip.json")).unwrap();
    assert_eq!(own.refresh().unwrap(), 1);
    assert_eq!(own.reads, 1);
    assert_eq!(own.search("乙", 1)[0].id, b);
    assert_eq!(own.search("", 9).len(), 1);
    let added = dir.put(4, json!({"title":"追加","tags":["棚"]}));
    assert_eq!(own.refresh().unwrap(), 1);
    assert_eq!(own.reads, 1);
    assert_eq!(own.search("棚", 1)[0].id, added);
    fs::remove_dir_all(dir.0.join(added)).unwrap();
    own.refresh().unwrap();
    assert_eq!(own.reads, 0);
    assert!(own.search("棚", 1).is_empty());
}
#[test]
fn jobs() {
    for cancel in [true, false] {
        let (tx, rx) = std::sync::mpsc::channel();
        let mut job = Job::start(move |out| {
            while !out.cancelled() {
                thread::yield_now()
            }
            tx.send(out.send(1)).unwrap()
        });
        assert!(matches!(job.poll(), Step::Waiting));
        if cancel {
            job.cancel();
            assert!(matches!(job.poll(), Step::Done))
        }
        drop(job);
        assert!(!rx.recv_timeout(Duration::from_secs(3)).unwrap())
    }
    let mut job = Job::start(|out| {
        out.send(1);
        panic!("中断")
    });
    let start = Instant::now();
    let mut items = vec![];
    loop {
        assert!(start.elapsed() < Duration::from_secs(3));
        match job.poll() {
            Step::Item(n) => items.push(n),
            Step::Waiting => thread::yield_now(),
            Step::Done => break,
        }
    }
    assert_eq!(items, [1])
}
#[test]
#[ignore]
fn five_thousand() {
    let dir = Temp::new();
    for i in 0..5000 {
        dir.put(
            i,
            json!({"title":format!("架空 {i}"),"memo":"ｶﾞﾗｽ","created":i}),
        );
    }
    let mut own = Own::open(dir.shelf());
    let start = Instant::now();
    assert_eq!(own.refresh().unwrap(), 0);
    eprintln!("初回 {:?}", start.elapsed());
    let start = Instant::now();
    let hits = own.search("がらす 架空", 5000);
    let elapsed = start.elapsed();
    eprintln!("検索 {elapsed:?}");
    assert_eq!(hits.len(), 5000);
    let start = Instant::now();
    own.refresh().unwrap();
    eprintln!("変わりなしの読み直し {:?}", start.elapsed());
    let start = Instant::now();
    assert!(keep(&dir.shelf(), &sample(), Body::Link).unwrap().new);
    eprintln!("全件を読んで新しく残す {:?}", start.elapsed());
    let mut other = sample();
    other.url = Some("https://example.com/b".into());
    let start = Instant::now();
    assert!(own.keep(&other, Body::Link, &mut |_, _| true).unwrap().new);
    let elapsed = start.elapsed();
    eprintln!("読んである棚へ新しく残す {elapsed:?}");
    assert!(elapsed < Duration::from_millis(300));
    assert!(elapsed < Duration::from_millis(100))
}

#[test]
fn query_chunks() {
    use own::Query;
    for (sentence, parts) in [
        ("雨の夜に合う静かなピアノ", "雨 夜 静か ピアノ"),
        (
            "静かに鳴る柔らかなベルと華やかな音",
            "静か 鳴 柔らか ベル 華やか 音",
        ),
        (
            "あのしずくの きらきらした ゆっくりしている",
            "シズク キラキラ ユックリ",
        ),
        ("しずかな ピアノ", "シズカ ピアノ"),
        ("ピアノ風の音", "ピアノ 風 音"),
        ("ジャズ風 風の音", "ジャズ 風 音"),
        ("ジャズ風", "ジャズ"),
        ("森に合った感じの曲に似てるやつが欲しい", "森 曲"),
        ("使える音を聴く 聞く 見る 探す", "音"),
        ("ﾍﾞｰｽＢ２とベースb2のループ", "ベース b2 ループ"),
        ("some music like the Rain in a Forest", "rain forest"),
        ("時々の〆とメール", "時々 〆 メール"),
    ] {
        assert_eq!(Query::new(sentence), Query::new(parts), "{sentence}");
    }
}

#[test]
fn query_rank() {
    use own::{Query, Text};
    let text = |title: &str, memo: &str, site: &str| {
        Text::new(&Reference {
            title: Some(title.into()),
            memo: Some(memo.into()),
            site: Some(site.into()),
            ..Reference::default()
        })
    };
    let t = text("party", "bell 風景", "のに");
    let empty = Query::new("　 ");
    assert!(empty.is_empty());
    assert_eq!(
        empty.rank(&t).unwrap(),
        empty.rank(&Text::default()).unwrap()
    );
    for q in ["のに", "the bells", "風景画", "par"] {
        assert!(Query::new(q).rank(&t).is_some(), "{q}");
        assert!(Query::new(q).rank(&Text::default()).is_none(), "{q}");
    }
    assert!(Query::new("art").rank(&t).is_none());
    let q = Query::new("雨 雨 夜 森");
    let rank = |a, b, c| q.rank(&text(a, b, c)).unwrap();
    assert!(rank("", "", "夜 森") < rank("雨", "雨", "雨"));
    assert!(rank("", "雨 夜", "") < rank("夜", "", "森"));
    assert!(rank("森 夜", "", "") < rank("雨", "夜", ""));
}

#[test]
fn recalled_sentences() {
    let dir = Temp::new();
    let cases = [
        (
            "雨の夜に合う静かなピアノ",
            "静かに降る雨",
            "夜",
            "ピアノの入り",
            "",
            "",
        ),
        (
            "森で聞く柔らかな笛の音",
            "柔らかい音色",
            "森",
            "笛が重なる",
            "",
            "",
        ),
        (
            "夜の海みたいな青いベル",
            "青の印象",
            "ベル",
            "",
            "夜明け前の海",
            "",
        ),
        (
            "雨に似た細かい砂の音",
            "砂を落とす",
            "細かい",
            "雨音",
            "",
            "",
        ),
        (
            "森の奥で響く低い太鼓",
            "低い響き",
            "太鼓",
            "",
            "",
            "奥深い森",
        ),
        (
            "静かな朝に合うガラスのしずく",
            "朝の静かさ",
            "ガラス",
            "しずくが落ちる",
            "",
            "",
        ),
        (
            "夜にきらきらした星とピアノ",
            "星がきらきら",
            "夜",
            "",
            "ピアノ独奏",
            "",
        ),
        (
            "雨の街でゆっくり走る電車",
            "街を走る",
            "雨",
            "",
            "",
            "ゆっくり進む電車",
        ),
    ];
    let mut targets = Vec::new();
    for (i, (sentence, memo, tag, moment, near, words)) in cases.into_iter().enumerate() {
        let id = dir.put(
            i + 1,
            json!({
                "title":format!("架空標本第{i}号"), "url":format!("https://example.test/item/{i}"),
                "created":i, "memo":memo, "tags":[tag], "moments":[{"at":12,"words":moment}],
                "found":{"near":near,"words":words}
            }),
        );
        targets.push((sentence, id));
    }
    let noise = [
        "雨 夜 ピアノ",
        "森 笛 音",
        "夜 海 ベル",
        "雨 砂 音",
        "森 奥 太鼓",
        "静か 朝 ガラス",
        "夜 星 ピアノ",
        "雨 街 電車",
    ];
    for i in 8..300 {
        dir.put(
            i + 1,
            json!({
                "title":format!("架空標本第{i}号"), "url":format!("https://example.test/item/{i}"),
                "created":i, "memo":noise[i % noise.len()]
            }),
        );
    }
    let mut own = Own::open(dir.shelf());
    assert_eq!(own.refresh().unwrap(), 0);
    assert_eq!(own.search("", 300).len(), 300);
    for (sentence, id) in targets {
        assert!(
            own.search(sentence, 5).iter().any(|hit| hit.id == id),
            "{sentence}"
        );
    }
}

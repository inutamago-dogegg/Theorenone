use super::super::{
    Step,
    page::tests::{response, server},
};
use super::*;
use std::time::Instant;

pub(in crate::references) fn collect(mut job: Job<Candidate>) -> Vec<Candidate> {
    let mut items = Vec::new();
    let start = Instant::now();
    loop {
        assert!(start.elapsed() < Duration::from_millis(1500));
        match job.poll() {
            Step::Item(item) => items.push(item),
            Step::Waiting => thread::sleep(Duration::from_millis(2)),
            Step::Done => return items,
        }
    }
}
fn words() -> Words {
    Words {
        original: "test".into(),
        ja: Some("空".into()),
        en: Some("sky".into()),
        media: Vec::new(),
    }
}
fn fixture(req: &str) -> Vec<u8> {
    let data = if req.starts_with("GET /search?")
        && (req.contains("country=JP&term=%E7%A9%BA") || req.contains("country=US&term=sky"))
    {
        json!({"results":[null,{"trackName":"missing"},{"trackName":"空の歌","artistName":"B","trackTimeMillis":1234,"artworkUrl100":"https://img.test/a","trackViewUrl":"https://music.apple.com/jp/song/fiction/0000"},{"trackName":"空の歌 (Live)","artistName":"b","trackViewUrl":"https://music.apple.com/jp/song/fiction/0001"}]})
    } else if req.starts_with("POST ") && req.contains("isAdult:false") {
        json!({"data":{"Page":{"media":[{"type":"MANGA","title":{"native":"M"},"siteUrl":"https://fiction.test/m"},{"type":"ANIME","title":{"romaji":"N"},"duration":2,"siteUrl":"https://fiction.test/n","staff":{"nodes":[{"name":{"full":"F"}}]}}]}}})
    } else {
        return response(400, "", b"");
    };
    response(200, "", &serde_json::to_vec(&data).unwrap())
}
#[test]
fn results() {
    let items = collect(search(server(fixture), words(), 10));
    assert_eq!(items.len(), 3);
    let item = |kind| {
        &items
            .iter()
            .find(|c| c.link.medium == kind)
            .unwrap()
            .reference
    };
    assert_eq!(item(Medium::Song).length, Some(1.234));
    assert_eq!(item(Medium::Song).author.as_deref(), Some("B"));
    assert_eq!(item(Medium::Comic).title.as_deref(), Some("M"));
    assert_eq!(item(Medium::Video).length, Some(120.));
    assert_eq!(item(Medium::Video).author.as_deref(), Some("F"));
}
#[test]
fn songs_by_name() {
    let song = |title: &str, author: &str| Reference {
        title: Some(title.into()),
        author: Some(author.into()),
        ..Reference::default()
    };
    for (words, title, author, hit) in [
        ("懐かしい夏の終わり", "夏の終わり", "架空", true),
        ("架空 夏", "夏の終わり", "架空", true),
        ("Summer's End", "SUMMER’S END (Live)", "Nobody", true),
        ("静かで夜っぽいピアノ", "特別", "架空", false),
        ("Fast, urgent electronic sounds", "Urgent", "Nobody", false),
        ("…", "…", "架空", false),
    ] {
        assert_eq!(named(&[words], &song(title, author)), hit, "{words}");
    }
}
#[test]
fn failures() {
    let net = server(|req| {
        if req.starts_with("POST ") {
            response(503, "", b"")
        } else {
            fixture(req)
        }
    });
    assert_eq!(collect(search(net, words(), 10)).len(), 1);
    assert!(collect(search(server(|_| response(200, "", b"{")), words(), 10)).is_empty());
    let job = search(server(fixture), words(), 10);
    job.cancel();
    assert!(collect(job).is_empty());
}
#[test]
fn selected() {
    let mut w = words();
    w.media = vec![Medium::Comic];
    let calls = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let counter = calls.clone();
    let net = server(move |r| {
        counter.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        fixture(r)
    });
    let items = collect(search(net, w, 1));
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].link.medium, Medium::Comic);
    assert_eq!(calls.load(std::sync::atomic::Ordering::Relaxed), 1);
}
#[test]
fn tags_that_overlap_come_first() {
    let net = server(|req| {
        assert!(
            req.starts_with("POST ")
                && req.contains(r#""tags":["Food","Work","Inn"]"#)
                && req.contains("MANGA")
        );
        let row = |n: &str, tags: &[(&str, u64)]| {
            let tags: Vec<_> = tags
                .iter()
                .map(|t| json!({"name":t.0,"rank":t.1}))
                .collect();
            json!({"type":"MANGA","title":{"native":n},"siteUrl":format!("https://fiction.test/{n}"),"tags":tags})
        };
        let media = [
            row("a", &[("Food", 90)]),
            row("b", &[("Food", 60), ("Work", 60)]),
            row("c", &[("Food", 90), ("Work", 80), ("Inn", 20)]),
        ];
        response(
            200,
            "",
            json!({"data":{"Page":{"media":media}}})
                .to_string()
                .as_bytes(),
        )
    });
    let tags = ["Food", "Work", "Inn"].map(String::from).to_vec();
    let items = collect(by_tags(net, tags, Medium::Comic, 9));
    let titles: Vec<_> = items
        .iter()
        .map(|c| c.reference.title.as_deref().unwrap())
        .collect();
    assert_eq!(titles, ["c", "b", "a"]);
}

use super::super::page::tests::{response, server};
use super::super::web::tests::collect;
use super::*;
use serde_json::json;
use std::sync::Arc;

fn words() -> Words {
    Words {
        many_en: vec!["ship cat".into(), "sailor cat".into()],
        many_ja: vec!["船 猫".into()],
        ..Default::default()
    }
}
#[test]
fn every_phrase_takes_turns_and_openverse_is_asked_once() {
    static REFUSED: Mutex<Option<Instant>> = Mutex::new(None);
    let asked = Arc::new(Mutex::new(vec![]));
    let gone = |times: usize, answer: u16| {
        let log = asked.clone();
        log.lock().unwrap().clear();
        for _ in 0..times {
            let log = log.clone();
            let net = server(move |r| {
                log.lock()
                    .unwrap()
                    .push(r.lines().next().unwrap().to_owned());
                let rows = |host: &str, key: &str| {
                    let second = r.contains("sailor");
                    (0..2).map(|i| {
                        let url = format!("https://{host}.test/{}", if second { i + 1 } else { i });
                        match key {
                            "data" => json!({"title":"C","url":url,"images":{"web":{"url":"https://img.test/c"}}}),
                            _ => json!({"title":"O","creator":"空井","foreign_landing_url":url,"thumbnail":"https://img.test/o"}),
                        }
                    }).collect::<Vec<_>>()
                };
                if r.starts_with("GET /api/artworks/") {
                    response(
                        200,
                        "",
                        json!({"data":rows("cleveland","data")})
                            .to_string()
                            .as_bytes(),
                    )
                } else if r.starts_with("GET /v1/images/?q=ship+cat&page_size=20") && answer == 200
                {
                    response(
                        200,
                        "",
                        json!({"results":rows("photo","results")})
                            .to_string()
                            .as_bytes(),
                    )
                } else {
                    response(429, "", b"")
                }
            });
            let items = collect(gather(net, words(), vec![Medium::Picture], 75, &REFUSED));
            let sites: Vec<_> = items
                .iter()
                .map(|c| c.reference.site.as_deref().unwrap())
                .collect();
            // 二つ目の言葉で重なった一件は、一度だけ。
            assert_eq!(sites.iter().filter(|s| s.contains("Cleveland")).count(), 3);
            let open = sites.iter().filter(|s| s.ends_with("(Openverse)")).count();
            assert_eq!(open, if answer == 200 { 2 } else { 0 });
        }
        let list = log.lock().unwrap();
        list.iter().filter(|r| r.contains("/v1/images/")).count()
    };
    assert_eq!(gone(2, 200), 2);
    // 断られたら、しばらく尋ねない。
    assert_eq!(gone(3, 429), 1);
}
#[test]
fn only_wanted_kinds_are_asked() {
    static REFUSED: Mutex<Option<Instant>> = Mutex::new(None);
    for (media, expected) in [
        (
            vec![Medium::Video],
            vec![
                "/api/v1/search/videos",
                "/api/v1/search/videos",
                "/api/v2/snapshot/video/contents/search",
            ],
        ),
        (vec![Medium::Song], vec!["/search", "/search", "/search"]),
        (vec![Medium::Comic], vec![]),
    ] {
        let log = Arc::new(Mutex::new(vec![]));
        let kept = log.clone();
        let net = server(move |r| {
            kept.lock()
                .unwrap()
                .push(r.split(['?', ' ']).nth(1).unwrap_or_default().to_owned());
            response(200, "", br#"{"results":[{"trackName":"T","artistName":"A","trackViewUrl":"https://music.apple.com/jp/song/fiction/0000"}]}"#)
        });
        let items = collect(gather(net, words(), media.clone(), 75, &REFUSED));
        assert_eq!(items.len(), usize::from(media == [Medium::Song]));
        let mut list = log.lock().unwrap().clone();
        list.sort();
        assert_eq!(list, expected);
    }
}
#[test]
fn busy_commons_is_asked_once_more() {
    static REFUSED: Mutex<Option<Instant>> = Mutex::new(None);
    let count = Arc::new(Mutex::new(0));
    let asked = count.clone();
    let net = server(move |r| {
        if !r.starts_with("GET /w/api.php") {
            return response(404, "", b"");
        }
        let mut n = asked.lock().unwrap();
        *n += 1;
        let body = if *n == 1 {
            json!({"error":{"code":"cirrussearch-too-busy-error"}})
        } else {
            json!({"query":{"pages":[{"index":1,"title":"File:遠い岬.jpg","imageinfo":[{"descriptionurl":format!("https://commons.wikimedia.org/wiki/File:{n}.jpg"),"thumburl":"https://img.test/c","extmetadata":{}}]}]}})
        };
        response(200, "", body.to_string().as_bytes())
    });
    let words = Words {
        many_ja: vec![],
        ..words()
    };
    let items = collect(gather(net, words, vec![Medium::Picture], 75, &REFUSED));
    assert_eq!((items.len(), *count.lock().unwrap()), (2, 3));
}
#[test]
fn the_same_words_are_not_asked_again() {
    static REFUSED: Mutex<Option<Instant>> = Mutex::new(None);
    let count = Arc::new(Mutex::new(0));
    let asked = count.clone();
    let net = server(move |r| {
        if !r.starts_with("GET /w/api.php") {
            return response(404, "", b"");
        }
        *asked.lock().unwrap() += 1;
        let body = json!({"query":{"pages":[{"index":1,"title":"File:遠い岬.jpg","imageinfo":[{"descriptionurl":"https://commons.wikimedia.org/wiki/File:1.jpg","thumburl":"https://img.test/c","extmetadata":{}}]}]}});
        response(200, "", body.to_string().as_bytes())
    });
    for _ in 0..2 {
        let items = collect(gather(net, words(), vec![Medium::Picture], 75, &REFUSED));
        assert_eq!(items.len(), 1);
    }
    assert_eq!(*count.lock().unwrap(), 2);
}
#[test]
fn refused_words_are_asked_later_and_told_when_none_answers() {
    for answers in [true, false] {
        let count = Arc::new(Mutex::new(0));
        let asked = count.clone();
        let net = server(move |r| {
            if !r.starts_with("GET /w/api.php") {
                return response(200, "", br#"{"objectIDs":[]}"#);
            }
            let mut n = asked.lock().unwrap();
            *n += 1;
            let body = if *n < 4 || !answers {
                json!({"error":{"code":"cirrussearch-too-busy-error"}})
            } else {
                json!({"query":{"pages":[{"index":1,"title":"File:遠い岬.jpg","imageinfo":[{"descriptionurl":format!("https://commons.wikimedia.org/wiki/File:{n}.jpg"),"thumburl":"https://img.test/c","extmetadata":{}}]}]}})
            };
            response(200, "", body.to_string().as_bytes())
        });
        let items = collect(retry(move || net, words()));
        let found = items.iter().flatten().count();
        assert_eq!(items.iter().any(Option::is_none), !answers);
        // 二つの言葉を、読めるまで。読めた言葉は尋ね直さない。
        let expected = if answers { (2, 5) } else { (0, 8) };
        assert_eq!((found, *count.lock().unwrap()), expected);
    }
}

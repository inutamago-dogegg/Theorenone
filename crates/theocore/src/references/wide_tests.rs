use super::super::page::tests::{response, server};
use super::super::web::tests::collect;
use super::*;
use serde_json::json;

fn terms(ja: &str, en: &str, media: Vec<Medium>) -> Terms {
    Terms::split(ja, en, media)
}
/// 五つの口の偽の返事。欠けた行、絵の無い行、重なる行を混ぜる。
fn museums(req: &str) -> Vec<u8> {
    let data = if req.starts_with("GET /api/artworks/?q=sky&has_image=1&limit=3") {
        json!({"data":[null,{"title":"絵の無い物","url":"https://clevelandart.test/0"},
            {"title":"Sky C","url":"https://clevelandart.test/1","creators":[{"description":"P"}],"images":{"web":{"url":"https://img.test/c"}}}]})
    } else if req.starts_with("GET /public/collection/v1.1/search?q=sky&hasImages=true") {
        json!({"total":4,"objectIDs":[1,2,3,4]})
    } else if let Some(id) = ["1", "2", "3"]
        .iter()
        .find(|id| req.starts_with(&format!("GET /public/collection/v1/objects/{id} ")))
    {
        if *id == "2" {
            return response(404, "", b"");
        }
        json!({"title":format!("Sky {id}"),"artistDisplayName":"","objectURL":format!("https://met.test/{id}"),"primaryImageSmall":"https://img.test/m"})
    } else if req.starts_with("GET /w/api.php?") && req.contains("gsrsearch=sky+filetype") {
        json!({"query":{"pages":[
            {"index":2,"title":"File:Ciel é.jpg","imageinfo":[{"descriptionurl":"https://commons.test/2","thumburl":"https://img.test/2"}]},
            {"index":1,"title":"File:x","imageinfo":[{"descriptionurl":"https://commons.test/1","thumburl":"https://img.test/1","extmetadata":{"ObjectName":{"value":"<b>Sky</b> &amp; B"},"Artist":{"value":"<a href=\"x\">R</a> S"}}}]}]}})
    } else if req.starts_with("GET /api/v2/snapshot/") && req.contains("q=%E7%A9%BA") {
        json!({"data":[{"contentId":"sm0","title":"空 &quot;夜&quot;","thumbnailUrl":"https://img.test/n","lengthSeconds":61},{"contentId":"sm0","title":"N"}]})
    } else if req.starts_with("GET /api/v1/search/videos?search=sky") && req.contains("nsfw=false")
    {
        json!({"data":[{"name":"Skies","url":"https://tube.test/s","duration":9,"account":{"displayName":"水野"},"thumbnailUrl":"https://img.test/s"}]})
    } else {
        return response(400, "", b"");
    };
    response(200, "", &serde_json::to_vec(&data).unwrap())
}
fn shapes(items: &[Candidate]) -> Vec<(&str, &str, Option<&str>, Option<f64>)> {
    items
        .iter()
        .map(|c| {
            let r = &c.reference;
            assert!(r.cover.is_some());
            (
                r.site.as_deref().unwrap(),
                r.title.as_deref().unwrap(),
                r.author.as_deref(),
                r.length,
            )
        })
        .collect()
}
#[test]
fn sources_share_one_shape() {
    let items = collect(broad(server(museums), terms("空", "sky", vec![]), 3));
    let mut found = shapes(&items);
    // 読めない言葉の題は、最後に残る。
    assert_eq!(
        found.pop(),
        Some(("Wikimedia Commons", "Ciel é.jpg", None, None))
    );
    found.sort_by_key(|r| (r.0, r.1));
    assert_eq!(
        found,
        [
            ("Cleveland Museum of Art", "Sky C", Some("P"), None),
            ("PeerTube", "Skies", Some("水野"), Some(9.)),
            ("The Met", "Sky 1", None, None),
            ("The Met", "Sky 3", None, None),
            ("Wikimedia Commons", "Sky & B", Some("R S"), None),
            ("ニコニコ動画", "空 \"夜\"", None, Some(61.)),
        ]
    );
}
#[test]
fn both_words_come_first() {
    let net = server(|req| {
        if !req.starts_with("GET /api/artworks/") {
            return response(429, "", b"");
        }
        let titles: &[&str] = if req.contains("q=rain+station") {
            &["Veil", "A Station", "Station in the Rain"]
        } else if req.contains("q=rain&") {
            &["Rain", "Veil"]
        } else {
            &["Station in the Rain", "Rainy"]
        };
        let rows: Vec<_> = titles
            .iter()
            .map(|t| json!({"title":t,"url":format!("https://clevelandart.test/{}",t.replace(' ',"-")),"images":{"web":{"url":"https://img.test/c"}}}))
            .collect();
        response(200, "", &serde_json::to_vec(&json!({"data":rows})).unwrap())
    });
    let picture = vec![Medium::Picture];
    let items = collect(broad(net, terms("雨 駅", "rain station", picture), 9));
    let titles: Vec<_> = shapes(&items).into_iter().map(|r| r.1).collect();
    assert_eq!(titles[0], "Station in the Rain");
    assert_eq!(titles[1..], ["A Station", "Rain"]);
}
#[test]
fn refused_sources_are_asked_once() {
    let asked = |t: Terms| {
        let log = std::sync::Arc::new(Mutex::new(Vec::new()));
        let kept = log.clone();
        let net = server(move |r| {
            kept.lock()
                .unwrap()
                .push(r.split(['?', ' ']).nth(1).unwrap_or_default().to_owned());
            response(429, "", b"")
        });
        assert!(collect(broad(net, t, 3)).is_empty());
        let mut list = log.lock().unwrap().clone();
        list.sort();
        list
    };
    assert!(asked(terms("雨 駅", "rain station", vec![Medium::Comic])).is_empty());
    assert_eq!(
        asked(terms("雨 駅", "rain station", vec![Medium::Video])),
        [
            "/api/v1/search/videos",
            "/api/v2/snapshot/video/contents/search"
        ]
    );
    // 英語が無い時は、日本語で探せない所へ尋ねない。
    assert_eq!(
        asked(terms("空", "", vec![Medium::Picture])),
        ["/w/api.php"]
    );
}
/// 一覧の小さな絵とは別に、残す時に読む絵そのものの番地を渡す。
#[test]
fn the_picture_itself_is_known_beside_the_small_one() {
    let picture = |source, v: Value| {
        let r = convert(source, &v).unwrap().reference;
        assert_eq!(r.cover.as_deref(), Some("https://img.test/a/250px-s.jpg"));
        r.picture
    };
    let small = "https://img.test/a/250px-s.jpg";
    let large = Some("https://img.test/large.jpg".to_owned());
    let page = "https://site.test/1";
    let openverse = json!({"title":"空","foreign_landing_url":page,"thumbnail":small,"url":large});
    assert_eq!(picture(Source::Openverse, openverse), large);
    let cleveland = json!({"title":"空","url":page,"images":{"web":{"url":small},"print":{"url":large},"full":{"url":"https://img.test/f.tif"}}});
    assert_eq!(picture(Source::Cleveland, cleveland), large);
    let met =
        |url| json!({"title":"空","objectURL":page,"primaryImageSmall":small,"primaryImage":url});
    assert_eq!(
        picture(Source::Metropolitan, met("https://img.test/large.jpg")),
        large
    );
    assert_eq!(picture(Source::Metropolitan, met("")), None);
    let commons = |mime: &str, size: u64, width: u32| {
        let v = json!({"title":"File:空","imageinfo":[{"descriptionurl":page,"thumburl":small,"url":large,"mime":mime,"size":size,"width":width}]});
        picture(Source::Commons, v)
    };
    assert_eq!(commons("image/jpeg", 9 << 20, 6000), large);
    // 開けない形と、重すぎる物。
    let middle = Some("https://img.test/a/1920px-s.jpg".to_owned());
    assert_eq!(commons("image/tiff", 9 << 20, 6000), middle);
    assert_eq!(commons("image/jpeg", 90 << 20, 6000), middle);
    assert_eq!(commons("image/tiff", 9 << 20, 800), None);
}

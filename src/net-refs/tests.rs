use super::*;
#[test]
fn admission_and_backpressure() {
    assert!(allowed(true, true, true, false));
    for (p, x, o, c) in [
        (false, true, true, false),
        (true, false, true, false),
        (true, true, false, false),
        (true, true, true, true),
    ] {
        assert!(!allowed(p, x, o, c))
    }
    let (tx, _rx) = mpsc::sync_channel(1);
    assert_eq!(enqueue(&tx, 1), Ok(()));
    assert_eq!(enqueue(&tx, 2), Err(2));
    assert_eq!(filename("%E6%B3%A2.wav").as_deref(), Some("波.wav"));
    assert_eq!(filename("..%2Fx.wav"), None);
    assert!(handle("site", &json!({"url":"file:///x"}), "localhost").is_err());
}
#[test]
fn own_order_and_total() {
    let cache = Cache {
        rows: vec![
            json!({"id":"a","site":"海","tool":"箱"}),
            json!({"id":"b","site":"海","tool":"箱"}),
        ],
        loading: true,
        ..Default::default()
    };
    let q = json!({"ids":["b","gone","a"],"count":1,"site":"海","tool":"箱"});
    let v = select(&cache, &q);
    assert_eq!(v["total"], 2);
    assert_eq!(v["loading"], true);
    assert_eq!(v["rows"][0]["id"], "b");
    assert_eq!(select(&cache, &json!({"tool":"紙"}))["total"], 0);
    assert_eq!(v["sites"], json!(["海"]));
    assert_eq!(v["tools"], json!(["箱"]));
    assert!(v["ratios"].is_null());
    let mut wide = cache;
    wide.rows[1]["_ratio"] = json!(1.5);
    let v = select(&wide, &json!({"count":1,"ratios":true}));
    assert_eq!(v["ratios"], json!([null, 1.5]));
    assert!(v["rows"][0].get("_ratio").is_none());
}
#[test]
fn half_remembered_words() {
    let items = [
        ("片方", "波", "ピアノ"),
        ("メモ", "森", "しずかな ピアノ"),
        ("題", "静かなぴあの", "しずかな"),
        ("別", "嵐", ""),
    ];
    let cache = Cache {
        rows: items.iter().map(|p| json!({"id":p.0,"_ext":""})).collect(),
        texts: items
            .iter()
            .map(|p| (p.0.into(), Text::read(&json!({"title":p.1,"memo":p.2}))))
            .collect(),
        refreshed: Some(Instant::now()),
        ..Default::default()
    };
    let v = select(&cache, &json!({"text":"しずかな ピアノ"}));
    let ids: Vec<_> = v["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| string(&r["id"]))
        .collect();
    assert_eq!(ids, ["題", "メモ", "片方"]);
    assert!(v["rows"][0].get("_ext").is_none());
    assert_eq!(v["loading"], false);
}
#[test]
fn marks_preserve_other_fields() {
    let dir = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let s = Shelf::open(&dir, "test").unwrap();
    let r = Reference {
        url: Some("https://example.invalid/".into()),
        title: Some("架空の森".into()),
        ..Default::default()
    };
    let id = references::keep(&s, &r, Body::Link).unwrap().id;
    let (mut info, seen) = s.inspect(&id).unwrap();
    info["extra"] = json!({"x":1});
    let mark = s.update(&id, &seen, info).unwrap();
    let q = json!({"id":id,"seen":mark,"memo":"鳥"});
    let updated = edit(&s, "change", &q, "localhost").unwrap();
    assert_ne!(updated["seen"], mark);
    let current = edit(&s, "change", &q, "localhost").unwrap();
    assert_eq!(current["row"]["id"], id);
    assert_eq!(current["memo"], "鳥");
    assert_eq!(current["seen"], updated["seen"]);
    assert_eq!(s.inspect(&id).unwrap().0["extra"]["x"], 1);
    s.hide(&id).unwrap();
    assert!(s.inspect(&id).is_err());
    s.show(&id).unwrap();
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn local_and_remote_rows() {
    let url = "https://example.invalid/sky";
    let answer = handle("look", &json!({"url":url}), "localhost").unwrap();
    let row = &answer["row"];
    assert_eq!(row["url"], url);
    assert_eq!(row["kept"], false);
    assert_eq!(row["here"], false);
    assert_eq!(row["embed"], "");
    let image = saved(
        "a",
        &json!({"title":"架空の空","ext":"png","cover":url}),
        "localhost",
    );
    assert_eq!(image["medium"], "picture");
    assert_eq!(image["cover"], "/beside/a");
    assert_eq!(image["kept"], true);
}
#[test]
fn the_picture_itself_is_kept_first() {
    let c = Candidate {
        reference: Reference {
            cover: Some("https://example.invalid/small".into()),
            picture: Some("https://example.invalid/large".into()),
            ..Default::default()
        },
        link: link::read("https://example.invalid/page").unwrap(),
    };
    let shown = candidate(&c, "localhost");
    assert_eq!(shown["cover"], "https://example.invalid/small");
    assert_eq!(shown["picture"], "https://example.invalid/large");
    let got = |bad: &str| whole(&c.reference, |url| (!url.ends_with(bad)).then(|| url.to_owned()));
    assert!(got("none").unwrap().ends_with("large"));
    assert!(got("large").unwrap().ends_with("small"));
}
#[test]
fn links_that_leave_the_window() {
    let home = "http://localhost:1/";
    for uri in [
        "",
        "about:blank",
        "http://localhost:1/a",
        "file:///x",
        "blob:x",
        "calc:",
    ] {
        assert_eq!(outside(uri, home), None, "{uri}");
    }
    for uri in ["https://mock.invalid/a?b=c", "http://localhost:10/a"] {
        assert_eq!(outside(uri, home), Some(uri));
    }
    for host in [
        "www.youtube-nocookie.com",
        "player.vimeo.com",
        "embed.nicovideo.jp",
        "w.soundcloud.com",
        "open.spotify.com",
        "embed.music.apple.com",
    ] {
        assert!(player(&format!("https://{host}/")), "{host}");
    }
    assert!(player("http://localhost:10/refs/nico/sm0?jsapi=1"));
    assert!(!player("http://localhost:10/") && !player("http://localhost.invalid/refs/nico/sm0"));
    let page = nico("/refs/nico/sm0?jsapi=1&from=5", "127.0.0.1:10").unwrap();
    assert!(page.contains("/sm0?jsapi=1&from=5\""));
    for bad in ["/refs/nico/sm0", "/refs/nico/a\"b?x=1", "/refs/nico/sm0?x=\"", "/refs/own?x=1"] {
        assert!(nico(bad, "127.0.0.1:10").is_none(), "{bad}");
    }
    assert!(!player("https://mock.invalid/") && !player("http://open.spotify.com/"));
}

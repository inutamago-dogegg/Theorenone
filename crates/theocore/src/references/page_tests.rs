use super::super::{net, tests::work};
use super::*;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    thread,
    time::Instant,
};

pub(crate) fn response(status: u16, headers: &str, body: &[u8]) -> Vec<u8> {
    let mut bytes = format!(
        "HTTP/1.1 {status} Test\r\nConnection: close\r\n{headers}Content-Length: {}\r\n\r\n",
        body.len()
    )
    .into_bytes();
    bytes.extend_from_slice(body);
    bytes
}

pub(crate) fn server(handler: impl Fn(&str) -> Vec<u8> + Send + 'static) -> Net {
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    listener.set_nonblocking(true).unwrap();
    let mut net = Net::new(Duration::from_millis(900));
    net.local = Some(listener.local_addr().unwrap().port());
    thread::spawn(move || {
        let end = Instant::now() + Duration::from_secs(1);
        while Instant::now() < end {
            let Ok((mut socket, _)) = listener.accept() else {
                thread::sleep(Duration::from_millis(1));
                continue;
            };
            socket.set_nonblocking(false).unwrap();
            socket
                .set_read_timeout(Some(Duration::from_millis(300)))
                .unwrap();
            let mut reader = BufReader::new(&socket);
            let mut request = String::new();
            let mut size = 0;
            loop {
                let start = request.len();
                if reader.read_line(&mut request).unwrap_or(0) == 0 {
                    return;
                }
                let line = request[start..].trim();
                if line.is_empty() {
                    break;
                }
                if let Some(s) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    size = s.trim().parse().unwrap()
                }
            }
            let mut body = vec![0; size];
            if reader.read_exact(&mut body).is_err() {
                continue;
            }
            request.push_str(&String::from_utf8_lossy(&body));
            let _ = socket.write_all(&handler(&request));
        }
    });
    net
}
fn page(net: Net) -> Result<Candidate, Failure> {
    lookup(net, "https://site.test/a", &|| false)
}
#[test]
fn addresses() {
    for ip in [
        "0.1.2.3",
        "10.0.0.1",
        "100.127.0.1",
        "127.0.0.1",
        "169.254.0.1",
        "172.31.0.1",
        "192.0.0.2",
        "192.0.2.1",
        "192.168.1.1",
        "198.19.1.1",
        "198.51.100.1",
        "203.0.113.1",
        "224.0.0.1",
        "255.255.255.255",
        "::",
        "::1",
        "fc00::1",
        "fe80::1",
        "fec0::1",
        "ff00::1",
        "2001:db8::1",
        "::ffff:127.0.0.1",
        "64:ff9b::a00:1",
        "2002:c0a8:101::",
    ] {
        assert!(!net::public(ip.parse().unwrap()), "{ip}");
    }
    let mixed = [
        "10.1.1.1",
        "8.8.8.8",
        "::ffff:8.8.8.8",
        "2002:0808:0808::",
        "64:ff9b::808:808",
        "::1",
    ];
    assert_eq!(
        mixed
            .iter()
            .filter(|s| net::public(s.parse().unwrap()))
            .count(),
        4
    );
    for url in ["http://127.0.0.1", "http://[::1]", "http://192.168.1.1"] {
        assert_eq!(look(url, &|| false).unwrap_err(), Failure::Private)
    }
}
#[test]
fn redirects() {
    let mixed = server(|_| response(200, "", b"<title>ok</title>"));
    assert!(lookup(mixed, "https://mixed.test", &|| false).is_ok());
    for (target, error) in [
        ("https://10.0.0.1/", Failure::Private),
        ("https://private.test/", Failure::Private),
        ("http://site.test/", Failure::Refused),
        ("/a", Failure::Other),
    ] {
        let net = server(move |_| response(302, &format!("Location: {target}\r\n"), b""));
        assert_eq!(page(net).unwrap_err(), error);
    }
    let net = server(|r| {
        if r.starts_with("GET /s ") {
            response(
                301,
                &format!(
                    "Location: https://{}\r\n",
                    work("soundcloud.com", "test/fiction")
                ),
                b"",
            )
        } else {
            response(200, "", b"<meta property=og:image content=/art>")
        }
    });
    let c = lookup(net, "https://on.soundcloud.com/s", &|| false).unwrap();
    assert_eq!(c.link.site, "soundcloud");
    assert_eq!(
        c.reference.cover.as_deref(),
        Some("https://soundcloud.com/art")
    );
}
#[test]
fn limits() {
    // gzipを解くと1000バイトのゼロになる。
    let compressed = server(|_| {
        response(
            200,
            "Content-Encoding: gzip\r\n",
            &[
                31, 139, 8, 0, 0, 0, 0, 0, 4, 0, 99, 96, 24, 5, 163, 96, 20, 12, 119, 0, 0, 128,
                23, 11, 6, 232, 3, 0, 0,
            ],
        )
    });
    assert_eq!(
        compressed
            .image("https://site.test/image", None, 100, &|| false)
            .unwrap_err(),
        Failure::TooLarge
    );
    assert!(
        page(server(|_| {
            b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\nx".to_vec()
        }))
        .is_err()
    );
    assert_eq!(
        page(server(|_| {
            let mut long = "<title>長い</title>".as_bytes().to_vec();
            long.resize(LIMIT + 1, b' ');
            response(200, "", &long)
        }))
        .unwrap()
        .reference
        .title
        .as_deref(),
        Some("長い")
    );
    let mut net = Net::new(Duration::from_millis(45));
    net.local = server(|_| {
        thread::sleep(Duration::from_millis(150));
        response(200, "", b"")
    })
    .local;
    assert_eq!(page(net).unwrap_err(), Failure::Timeout);
    let net = server(|_| response(200, "", &vec![0; 50000]));
    let calls = std::cell::Cell::new(0);
    assert_eq!(
        lookup(net, "https://site.test", &|| {
            calls.set(calls.get() + 1);
            calls.get() > 3
        })
        .unwrap_err(),
        Failure::Cancelled
    );
}
#[test]
fn metadata() {
    let c=page(server(|_|response(200,"",br#"<HEAD><!-- <title>bad</title> --><broken <TITLE>fallback</TITLE>
    <META content=' A  &amp; &#x42; &#67; - Test'
    PROPERTY=OG:TITLE><meta name=og:site_name content=Test>
    <link href=/b rel=canonical><meta content=./pic property=og:image>
    <script type="application/ld+json">{"author":[{"name":" Test  Author "}],"duration":"PT1H2M3.5S"}</script>
    </HEAD><meta name=author content=wrong>"#))).unwrap();
    assert_eq!(c.link.url, "https://site.test/b");
    assert_eq!(c.reference.title.as_deref(), Some("A & B C"));
    assert_eq!(c.reference.author.as_deref(), Some("Test Author"));
    assert_eq!(c.reference.length, Some(3723.5));
    assert_eq!(c.reference.cover.as_deref(), Some("https://site.test/pic"));
    for enc in [encoding_rs::SHIFT_JIS, encoding_rs::EUC_JP] {
        let c=page(server(move |_|{
            let html=format!("<meta charset={}><link rel=canonical href=https://other.test/><title>架空の題</title>",enc.name());
            response(200,"",&enc.encode(&html).0)
        })).unwrap();
        assert_eq!(c.reference.title.as_deref(), Some("架空の題"));
        assert_eq!(c.link.url, "https://site.test/a");
    }
}
#[test]
fn embeds() {
    for (host, id) in [
        ("youtu.be", "FAKE_____01"),
        ("vimeo.com", "000000"),
        ("soundcloud.com", "test/fiction"),
        ("open.spotify.com", "track/fiction"),
    ] {
        let net = server(|r| {
            if r.contains("oembed") {
                response(
                    200,
                    "",
                    br#"{"title":"Test","author_name":"Author","duration":12}"#,
                )
            } else {
                response(500, "", b"")
            }
        });
        let c = lookup(net, &format!("https://{}", work(host, id)), &|| false).unwrap();
        assert_eq!(c.reference.author.as_deref(), Some("Author"));
        assert!(c.link.embed.is_some());
    }
    for status in [401, 403, 404, 500] {
        let net = server(move |r| {
            if r.contains("oembed") {
                response(status, "", b"")
            } else {
                response(200, "", b"<title>Test</title>")
            }
        });
        let result = lookup(
            net,
            &format!("https://{}", work("youtu.be", "FAKE_____01")),
            &|| false,
        );
        match status {
            404 => assert_eq!(result.unwrap_err(), Failure::Gone),
            403 => assert_eq!(result.unwrap_err(), Failure::Refused),
            401 => assert!(result.unwrap().link.embed.is_none()),
            _ => assert!(result.unwrap().link.embed.is_some()),
        }
    }
    let net = server(|_| {
        response(
            200,
            "",
            br#"<script data-tralbum='{"current":{"type":"track","id":0}}'></script>"#,
        )
    });
    let url = format!("https://{}", work("fiction.bandcamp.com", "track/test"));
    let c = lookup(net, &url, &|| false).unwrap();
    assert_eq!(c.link.embed, link::bandcamp_embed("track", "0"));
    let c = lookup(
        server(|_| {
            response(
                200,
                "",
                br#"<meta property="og:title" content="Moon, by day, by Someone"><meta property="og:site_name" content="Someone">"#,
            )
        }),
        &url,
        &|| false,
    )
    .unwrap()
    .reference;
    assert_eq!(c.title.as_deref(), Some("Moon, by day"));
    assert_eq!(c.author.as_deref(), Some("Someone"));
    assert_eq!(c.site.as_deref(), Some("Bandcamp"));
}
#[test]
fn names_of_sites() {
    for (title, author, site, expected) in [
        (
            "青い塔 | Mock Test",
            "",
            "Mock Test",
            ("青い塔", None, "Mock Test"),
        ),
        (
            "青い塔, Painting by A / MockTest",
            "MockTest",
            "MockTest Online Art Gallery",
            ("青い塔, Painting by A", None, "MockTest Online Art Gallery"),
        ),
        (
            "青い塔 [119616897] - SITE",
            "架空の人",
            "",
            ("青い塔", Some("架空の人"), "site.test"),
        ),
        (
            "青い塔 : 架空の輪",
            "site.test, 架空の人",
            "架空の輪 - 作品を集めた、とても長い紹介の文が続く場所",
            ("青い塔", Some("架空の人"), "架空の輪"),
        ),
        (
            "青い塔 /",
            "架空の人",
            "@mock",
            ("青い塔", Some("架空の人"), "site.test"),
        ),
        (
            "青い塔 - 赤い橋 [改]",
            "架空の人",
            "",
            ("青い塔 - 赤い橋 [改]", Some("架空の人"), "site.test"),
        ),
    ] {
        let mut html = format!("<title>{title}</title>");
        for (key, value) in [("author", author), ("og:site_name", site)] {
            if !value.is_empty() {
                html += &format!("<meta property=\"{key}\" content=\"{value}\">")
            }
        }
        let r = page(server(move |_| response(200, "", html.as_bytes())))
            .unwrap()
            .reference;
        assert_eq!(
            (r.title.as_deref(), r.author.as_deref(), r.site.as_deref()),
            (Some(expected.0), expected.1, Some(expected.2)),
            "{title}"
        );
    }
    let r = page(server(|_| {
        response(
            200,
            "",
            "<meta property=og:title content=架空社><title>青い塔 | 架空社</title>".as_bytes(),
        )
    }))
    .unwrap()
    .reference;
    assert_eq!(
        (r.title.as_deref(), r.site.as_deref()),
        (Some("青い塔"), Some("架空社"))
    );
}
#[test]
fn images() {
    for (mime, bytes, ext) in [
        ("png", b"\x89PNG\r\n\x1a\n".as_slice(), "png"),
        ("jpeg", b"\xff\xd8\xff", "jpg"),
        ("webp", b"RIFF0000WEBP", "webp"),
        ("gif", b"GIF89a", "gif"),
        ("avif", b"0000ftypavif", "avif"),
        ("bmp", b"BM", "bmp"),
        ("svg+xml", b"<svg/>", ""),
        ("jpeg", b"GIF89a", ""),
        ("png", b"<html>", ""),
    ] {
        let net = server(move |_| response(200, &format!("Content-Type: image/{mime}\r\n"), bytes));
        assert_eq!(
            net.image("https://site.test/file.jpg", None, 0, &|| false)
                .ok()
                .map(|r| r.0)
                .unwrap_or_default(),
            ext
        )
    }
}

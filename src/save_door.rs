//! 保存だけを受け取る、もう一つの入口。
//!
//! 画面は、下書き、記録、キーの保存の返事が来るまで止まって待つ。同じ入口を使うと、作りかけの音や絵が
//! 接続を使い切った時に、保存は空きを、音は画面が動き出すのを待ち、どちらも進まなくなる。
//! 番地が違えばブラウザーの接続の数え方も別になるので、保存は必ずすぐ通る。
use std::{io::Read, sync::OnceLock};
use tiny_http::{Header, Method, Request, Response, Server};

static ADDRESS: OnceLock<String> = OnceLock::new();

/// 画面に書き込む番地。開けなかった時は空で、画面は元の入口へ保存する。
pub fn address() -> &'static str {
    ADDRESS.get().map_or("", String::as_str)
}
pub fn open(page: &str) {
    let Ok(server) = Server::http(("127.0.0.1", 0)) else { return };
    let Some(at) = server.server_addr().to_ip() else { return };
    let _ = ADDRESS.set(format!("http://{at}"));
    let page = format!("http://{page}");
    let server = std::sync::Arc::new(server);
    // 窓を分けた時も、互いを待たせない。
    for _ in 0..2 {
        let (server, page, host) = (server.clone(), page.clone(), at.to_string());
        std::thread::spawn(move || {
            for req in server.incoming_requests() {
                answer(req, &page, &host);
            }
        });
    }
}
fn accepts(url: &str) -> bool {
    url == "/songs/draft" || url.starts_with("/records/") || url.starts_with("/keys/")
        || matches!(url, "/control/commit" | "/control/connect" | "/control/disconnect" | "/control/start")
}
fn answer(mut req: Request, page: &str, host: &str) {
    let has = |key: &'static str, value: &str| {
        let mut found = req.headers().iter().filter(|h| h.field.equiv(key));
        found.next().is_some_and(|h| h.value.as_str() == value) && found.next().is_none()
    };
    // 画面から来た物だけを受け取る。ほかのサイトの頁は、この Origin を名乗れない。
    if !has("Host", host) || !has("Origin", page) || req.method() != &Method::Post || !accepts(req.url()) {
        let _ = req.respond(Response::empty(403));
        return;
    }
    let limit = 350_000_000;
    let mut data = vec![];
    let read = req.as_reader().take(limit + 1).read_to_end(&mut data);
    let (code, body) = if read.is_err() || data.len() as u64 > limit {
        (413, vec![])
    } else {
        match crate::api(req.url(), &data) {
            Ok(bytes) => (200, bytes),
            Err(e) => (400, e.into_bytes()),
        }
    };
    let mut reply = Response::from_data(body).with_status_code(code);
    for (key, value) in [("Access-Control-Allow-Origin", page), ("Cache-Control", "no-store"),
        ("Content-Type", "application/octet-stream")] {
        reply.add_header(Header::from_bytes(key, value).unwrap());
    }
    let _ = req.respond(reply);
}

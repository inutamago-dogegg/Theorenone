use serde_json::{Value, json};
use std::io::{Read, Seek, SeekFrom};
use theocore::shelf::{Shelf, stream};
use tiny_http::{Header, Method, Request, Response, StatusCode};

fn mime(info: &Value) -> Option<&'static str> {
    Some(match info["ext"].as_str()?.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "ogg" => "audio/ogg",
        "flac" => "audio/flac",
        _ => return None,
    })
}

fn list() -> Result<Value, &'static str> {
    let (_, dir) = crate::moments::locations().map_err(|_| "棚の場所が見つかりません")?;
    let shelf = Shelf::open(&dir, "theorenone").map_err(|_| "棚の場所を開けません")?;
    let listing = shelf.list().map_err(|_| "棚の一覧を読み取れません")?;
    let mut rows = vec![];
    for item in listing.items.into_iter().filter(|i| !i.removed) {
        let title = item.title.as_deref().filter(|s| !s.is_empty()).unwrap_or("無題");
        let id = &item.id;
        let Ok((info, _)) = shelf.inspect(id) else {
            rows.push(json!({"title":title}));
            continue;
        };
        let Some(ty) = mime(&info) else { continue };
        if ty.starts_with("audio/") { continue; }
        let Ok((count, missing)) = stream::frames(&dir, id, true) else {
            rows.push(json!({"title":title}));
            continue;
        };
        if !missing.is_empty() || stream::source(&dir, id, true).is_err() {
            rows.push(json!({"title":title}));
            continue;
        }
        let kind = if ty.starts_with("video/") { "video" }
            else if count > 1 { "sequence" } else { "image" };
        let durations: Vec<_> = info["frames"].as_array().into_iter().flatten()
            .map(|v| v["duration"].as_f64().unwrap_or(1.0 / 24.0)).collect();
        rows.push(json!({"id":id,"title":title,"memo":info["memo"].as_str().unwrap_or(""),
            "tool":item.tool,"created":item.created,"kind":kind,"count":count,"durations":durations}));
    }
    rows.sort_by_cached_key(|v| std::cmp::Reverse((
        !v["created"].is_null(), v["created"].as_u64(), v["created"].as_str().unwrap_or("").to_owned()
    )));
    for _ in listing.unreadable.into_iter().filter(|i| !i.removed) {
        rows.push(json!({"title":"読み取れない項目"}));
    }
    Ok(Value::Array(rows))
}

// Inclusive byte offsets, including suffix ranges.
fn range(header: &str, size: u64) -> Option<(u64, u64)> {
    let last = size.checked_sub(1)?;
    let (a, b) = header.strip_prefix("bytes=")?.split_once('-')?;
    let number = |s: &str| s.bytes().all(|c| c.is_ascii_digit()).then(|| s.parse::<u64>().ok()).flatten();
    if a.is_empty() {
        let n = number(b)?;
        return (n > 0).then_some((size.saturating_sub(n), last));
    }
    let start = number(a)?;
    let end = if b.is_empty() { last } else { number(b)?.min(last) };
    (start <= end).then_some((start, end))
}

fn open(path: &str) -> Option<(std::fs::File, &'static str)> {
    let mut parts = path.split('/');
    let id = parts.next()?;
    // stream validates the shelf UUID before joining it to the directory.
    let (_, dir) = crate::moments::locations().ok()?;
    let (info, first) = stream::source(&dir, id, true).ok()?;
    let ty = mime(&info)?;
    let Some(index) = parts.next() else { return Some((first, ty)) };
    if parts.next().is_some() || !index.bytes().all(|c| c.is_ascii_digit()) || !info["frames"].is_array() {
        return None;
    }
    let file = stream::frame(&dir, id, true, index.parse().ok()?).ok()?;
    Some((file, ty))
}

/// 一覧に並べる時の、小さくした絵。元が小さい物と読めない形は `None` で、元のまま返す。
const EDGE: u32 = 480;
const LIGHT: u64 = 200_000;
fn shrink(file: &mut std::fs::File) -> Option<(Vec<u8>, &'static str)> {
    use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, codecs::jpeg::JpegEncoder};
    let mut reader = ImageReader::new(std::io::BufReader::new(file)).with_guessed_format().ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(30_000);
    limits.max_image_height = Some(30_000);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().ok()?;
    let turn = decoder.orientation().ok()?;
    let mut picture = DynamicImage::from_decoder(decoder).ok()?;
    if picture.width() > EDGE || picture.height() > EDGE {
        picture = picture.thumbnail(EDGE, EDGE);
    }
    picture.apply_orientation(turn);
    let mut out = std::io::Cursor::new(vec![]);
    let clear = picture.color().has_alpha() && picture.to_rgba8().pixels().any(|p| p[3] < 255);
    if clear {
        picture.to_rgba8().write_to(&mut out, ImageFormat::Png).ok()?;
    } else {
        picture.to_rgb8().write_with_encoder(JpegEncoder::new_with_quality(&mut out, 82)).ok()?;
    }
    Some((out.into_inner(), if clear { "image/png" } else { "image/jpeg" }))
}
type Small = (std::sync::Arc<Vec<u8>>, &'static str);
/// 新しく使った順に64MBまで覚え、並べ直すたびに作り直さない。
fn small(id: &str, file: &mut std::fs::File) -> Option<Small> {
    use std::sync::Mutex;
    static KEPT: Mutex<Vec<(String, Small)>> = Mutex::new(vec![]);
    static MAKING: [Mutex<()>; 2] = [const { Mutex::new(()) }; 2];
    let known = || {
        let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
        let at = kept.iter().position(|(k, _)| k == id)?;
        let row = kept.remove(at);
        kept.push(row.clone());
        Some(row.1)
    };
    if let Some(found) = known() { return Some(found) }
    let turn = id.bytes().fold(0, |n, b| n ^ b) as usize % MAKING.len();
    let _making = MAKING[turn].lock().unwrap_or_else(|e| e.into_inner());
    if let Some(found) = known() { return Some(found) }
    let (data, ty) = shrink(file)?;
    let made = (std::sync::Arc::new(data), ty);
    let mut kept = KEPT.lock().unwrap_or_else(|e| e.into_inner());
    kept.push((id.to_owned(), made.clone()));
    while kept.iter().map(|(_, (data, _))| data.len()).sum::<usize>() > 64 << 20 { kept.remove(0); }
    Some(made)
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).unwrap()
}

fn respond(req: Request) {
    let path = req.url().split('?').next().unwrap().strip_prefix("/beside/").unwrap();
    if path == "list" {
        let result = list();
        let code = if result.is_ok() { 200 } else { 500 };
        let data = result.unwrap_or_else(|e| json!({"error":e}));
        let _ = req.respond(Response::from_string(data.to_string()).with_status_code(code)
            .with_header(header("Content-Type", "application/json")));
        return;
    }
    let Some((mut file, ty)) = open(path) else {
        let _ = req.respond(Response::empty(404));
        return;
    };
    let Ok(size) = file.metadata().map(|m| m.len()) else {
        let _ = req.respond(Response::empty(500));
        return;
    };
    if size > LIGHT && ty.starts_with("image/") && req.url().ends_with("?small") {
        if let Some((data, ty)) = small(path, &mut file) {
            let _ = req.respond(Response::from_data(data.as_slice())
                .with_header(header("Content-Type", ty)).with_header(header("Cache-Control", "no-store"))
                .with_header(header("X-Content-Type-Options", "nosniff"))
                .with_header(header("Cross-Origin-Resource-Policy", "same-origin")));
            return;
        }
        if file.rewind().is_err() {
            let _ = req.respond(Response::empty(500));
            return;
        }
    }
    let mut headers = vec![header("Content-Type", ty), header("Accept-Ranges", "bytes"),
        header("X-Content-Type-Options", "nosniff"), header("Cache-Control", "no-store"),
        header("Cross-Origin-Resource-Policy", "same-origin")];
    let (code, len) = if let Some(h) = req.headers().iter().find(|h| h.field.equiv("Range")) {
        let Some((start, end)) = range(h.value.as_str(), size) else {
            let _ = req.respond(Response::empty(416)
                .with_header(header("Content-Range", &format!("bytes */{size}"))));
            return;
        };
        if file.seek(SeekFrom::Start(start)).is_err() {
            let _ = req.respond(Response::empty(500));
            return;
        }
        headers.push(header("Content-Range", &format!("bytes {start}-{end}/{size}")));
        (206, end - start + 1)
    } else {
        (200, size)
    };
    let _ = req.respond(Response::new(StatusCode(code), headers, file.take(len), len.try_into().ok(), None));
}

// Never wait for a slow video client on one of the four song workers.
pub fn dispatch(req: Request) {
    use std::sync::{LazyLock, Mutex, mpsc};
    let has = |key: &'static str, value: &str| req.headers().iter()
        .any(|h| h.field.equiv(key) && h.value.as_str() == value);
    let allowed = if req.url() == "/beside/list" {
        req.method() == &Method::Post && has("X-Theorenone", "1")
    } else {
        req.method() == &Method::Get && (has("Sec-Fetch-Site", "same-origin")
            || req.headers().iter().any(|h| h.field.equiv("Origin")))
    };
    if !allowed || req.headers().iter().any(|h| h.field.equiv("Sec-Fetch-Site") && h.value.as_str() != "same-origin") {
        let _ = req.respond(Response::empty(403));
        return;
    }
    static QUEUE: LazyLock<mpsc::SyncSender<Request>> = LazyLock::new(|| {
        let (tx, rx) = mpsc::sync_channel(32);
        let rx = std::sync::Arc::new(Mutex::new(rx));
        for _ in 0..6 {
            let rx = rx.clone();
            std::thread::spawn(move || loop {
                let next = rx.lock().unwrap().recv();
                let Ok(req) = next else { break };
                respond(req);
            });
        }
        tx
    });
    if let Err(mpsc::TrySendError::Full(req) | mpsc::TrySendError::Disconnected(req)) = QUEUE.try_send(req) {
        let _ = req.respond(Response::empty(503));
    }
}

#[test]
fn audio_types() {
    for (ext, ty) in [("wav","wav"), ("MP3","mpeg"), ("m4a","mp4"), ("ogg","ogg"), ("flac","flac")] {
        assert_eq!(mime(&json!({"ext":ext})).unwrap(), format!("audio/{ty}"));
    }
}

#[test]
fn byte_ranges() {
    let n = 3_u64 << 30;
    assert_eq!(range("bytes=-3", n), Some((n-3, n-1)));
    assert_eq!(range("bytes=2-", n), Some((2, n-1)));
    assert_eq!(range("bytes=1-8", 4), Some((1, 3)));
    for bad in ["bytes=3-2", "bytes=4-", "bytes=-0", "bytes=1-2,3-4", "bytes=+1-"] {
        assert_eq!(range(bad, 4), None);
    }
    assert_eq!(range("bytes=0-", 0), None);
}

#[test]
fn list_pictures_are_small_and_upright() {
    let path = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let made = |bytes: &[u8]| {
        std::fs::write(&path, bytes).unwrap();
        shrink(&mut std::fs::File::open(&path).unwrap())
    };
    let encode = |picture: &image::DynamicImage, format| {
        let mut out = std::io::Cursor::new(vec![]);
        picture.write_to(&mut out, format).unwrap();
        out.into_inner()
    };
    // 雑音の絵なので、元は数MBになる。
    let mut n = 1u32;
    let noise = image::RgbImage::from_fn(2400, 1200, |_, _| {
        n = n.wrapping_mul(1664525).wrapping_add(1013904223);
        image::Rgb([(n >> 24) as u8, (n >> 16) as u8, (n >> 8) as u8])
    });
    let whole = encode(&noise.into(), image::ImageFormat::Jpeg);
    let (small, ty) = made(&whole).unwrap();
    let seen = image::load_from_memory(&small).unwrap();
    assert_eq!((seen.width(), seen.height(), ty), (480, 240, "image/jpeg"));
    assert!(whole.len() as u64 > LIGHT && (small.len() as u64) < LIGHT);
    // スマートフォンの縦の写真は、向きの印どおりに起こす。
    let mut turned = whole[..2].to_vec();
    turned.extend(b"\xff\xe1\0\x22Exif\0\0MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0");
    turned.extend(&whole[2..]);
    let seen = image::load_from_memory(&made(&turned).unwrap().0).unwrap();
    assert_eq!((seen.width(), seen.height()), (240, 480));
    // 透ける所は残す。
    let clear = image::RgbaImage::from_pixel(900, 900, image::Rgba([1, 2, 3, 0]));
    assert_eq!(made(&encode(&clear.into(), image::ImageFormat::Png)).unwrap().1, "image/png");
    assert!(made(b"broken").is_none());
    std::fs::remove_file(path).unwrap();
}

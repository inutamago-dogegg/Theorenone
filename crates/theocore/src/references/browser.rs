//! ブラウザーから一押しで残す。
use super::{Body, Medium, Moment, Reference, keep, link, net};
use crate::shelf::Shelf;
use base64::prelude::*;
use serde_json::{Value, json};
use std::{
    ffi::OsStr,
    io::{self, Read, Write},
    path::Path,
};

mod registration;
pub use registration::{Place, State, install, refresh, remove, state};
#[cfg(windows)]
mod registry;
#[cfg(test)]
mod tests;

const ORIGIN: &str = "chrome-extension://gfolefapbpcmpgpahgddlkdahcnakbgn/";
const MAX_MESSAGE: usize = 64 * 1024 * 1024;
const MAX_IMAGE: usize = 45 * 1024 * 1024;

/// 実行ファイル名を含む引数列から、棚の拡張機能による起動を見分ける。
pub fn called(args: &[impl AsRef<OsStr>]) -> bool {
    args.get(1)
        .is_some_and(|arg| arg.as_ref() == OsStr::new(ORIGIN))
}

/// 棚と、接続の印を残す場合の拡張機能の書き出し先。
pub struct Receiver<'a>(&'a Shelf, Option<&'a Path>);

impl<'a> From<&'a Shelf> for Receiver<'a> {
    fn from(shelf: &'a Shelf) -> Self {
        Self(shelf, None)
    }
}
impl<'a, P: AsRef<Path> + ?Sized> From<(&'a Shelf, &'a P)> for Receiver<'a> {
    fn from((shelf, dir): (&'a Shelf, &'a P)) -> Self {
        Self(shelf, Some(dir.as_ref()))
    }
}

/// 一通だけ受け取る。接続時刻を記録するには棚を (&shelf, &dir) で渡す。
pub fn serve<'a>(
    args: &[impl AsRef<OsStr>],
    shelf: impl Into<Receiver<'a>>,
    input: impl Read,
    mut output: impl Write,
) -> io::Result<()> {
    if !called(args) {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let Receiver(shelf, dir) = shelf.into();
    if let Some(dir) = dir {
        let _ = registration::mark(dir);
    }
    let mut stale = false;
    let mut reply = read(input)
        .and_then(|data| {
            stale = data["version"]
                .as_str()
                .is_some_and(|v| v != registration::version());
            save(shelf, &data, |url, page| {
                net::picture(url, Some(page), MAX_IMAGE, &|| false).ok()
            })
        })
        .unwrap_or_else(|reason| json!({"ok":false,"reason":reason}));
    // ブラウザーは、開き直しても前に読み込んだ中身を動かし続ける。
    if stale && dir.is_some_and(registration::exported) {
        reply["reload"] = json!(true);
    }
    let bytes = serde_json::to_vec(&reply)?;
    if bytes.len() > 1024 * 1024 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    output.write_all(&(bytes.len() as u32).to_ne_bytes())?;
    output.write_all(&bytes)?;
    output.flush()
}

fn read(mut input: impl Read) -> Result<Value, &'static str> {
    let mut len = [0; 4];
    input.read_exact(&mut len).map_err(|_| "short")?;
    let len = u32::from_ne_bytes(len) as usize;
    if len > MAX_MESSAGE {
        return Err("size");
    }
    let mut bytes = vec![0; len];
    input.read_exact(&mut bytes).map_err(|_| "short")?;
    serde_json::from_slice(&bytes).map_err(|_| "json")
}

fn image(data: &str) -> Option<(&'static str, Vec<u8>)> {
    if data.len() > MAX_IMAGE / 3 * 4 {
        return None;
    }
    let bytes = BASE64_STANDARD.decode(data).ok()?;
    let ext = match bytes.as_slice() {
        [137, 80, 78, 71, 13, 10, 26, 10, ..] => "png",
        [0xff, 0xd8, 0xff, ..] => "jpg",
        b if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") => "gif",
        b if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") => "webp",
        b if matches!(b.get(4..12), Some(b"ftypavif" | b"ftypavis")) => "avif",
        b if b.starts_with(b"BM") => "bmp",
        _ => return None,
    };
    Some((ext, bytes))
}

fn save(
    shelf: &Shelf,
    data: &Value,
    fetch: impl FnOnce(&str, &str) -> Option<(&'static str, Vec<u8>)>,
) -> Result<Value, &'static str> {
    let url = |key: &str| {
        let raw = data[key].as_str().filter(|s| s.len() <= 65536)?;
        Some(link::read(raw).ok()?.url)
    };
    let text = |key: &str| {
        data[key]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.chars().take(512).collect())
    };
    let page = url("url").ok_or("url")?;
    let mut r = Reference {
        title: text("title"),
        author: text("author"),
        site: text("site"),
        cover: url("cover"),
        ..Reference::default()
    };
    let mut picture = None;
    if data.get("image").is_some() {
        r.medium = Some(Medium::Picture);
        r.cover = url("image");
        picture = data["bytes"]
            .as_str()
            .and_then(image)
            .or_else(|| fetch(r.cover.as_deref()?, &page));
    } else if let Some(at) = data.get("at") {
        let at = at
            .as_f64()
            .filter(|n| n.is_finite() && *n >= 0.)
            .ok_or("time")?;
        r.medium = Some(Medium::Video);
        r.moments.push(Moment {
            at,
            ..Moment::default()
        });
    }
    r.url = Some(page);
    let body = match &picture {
        Some((ext, bytes)) => Body::Bytes { ext, bytes },
        None => Body::Link,
    };
    let kept = keep(shelf, &r, body).map_err(|_| "shelf")?;
    Ok(json!({"ok":true,"already":!kept.new,"picture":picture.is_some()}))
}

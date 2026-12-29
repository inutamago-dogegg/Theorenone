use super::{Reference, link};
use crate::{
    abreast::abreast,
    shelf::{self, At, Error, Progress, Shelf, Watch, check, safe, stage},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fmt::Write as _,
    fs::File,
    io::{Read, Write},
    path::Path,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Copy)]
pub enum Body<'a> {
    Link,
    Bytes { ext: &'a str, bytes: &'a [u8] },
    File(&'a Path),
}
#[derive(Debug)]
pub struct Kept {
    pub id: String,
    pub new: bool,
}

fn hex(hash: Sha256) -> String {
    let mut s = String::with_capacity(64);
    for b in hash.finalize() {
        write!(s, "{b:02x}").unwrap()
    }
    s
}
fn digest(bytes: &[u8]) -> String {
    hex(Sha256::new().chain_update(bytes))
}
fn number(key: &str) -> String {
    let h = digest(key.as_bytes());
    format!(
        "{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..32]
    )
}

fn empty(v: &Value) -> bool {
    v.is_null() || v.as_str().is_some_and(str::is_empty) || v.as_array().is_some_and(Vec::is_empty)
}
fn fill(v: &mut Value, key: &str, value: Value) {
    if empty(&v[key]) && !empty(&value) {
        v[key] = value
    }
}
fn merge(v: &mut Value, r: &Reference) -> Result<(), Error> {
    fill(v, "url", json!(r.url));
    fill(v, "medium", json!(r.medium.map(|m| m.as_str())));
    fill(v, "title", json!(r.title));
    fill(v, "author", json!(r.author));
    fill(v, "site", json!(r.site));
    fill(v, "memo", json!(r.memo));
    if !r.tags.is_empty() {
        fill(v, "tags", json!(r.tags))
    }
    if let Some(cover) = &r.cover
        && let Ok(c) = link::read(cover)
        && c.url.starts_with("https://")
    {
        fill(v, "cover", json!(c.url))
    }
    if let Some(length) = r.length {
        check(length.is_finite() && length >= 0.)?;
        fill(v, "length", json!(length))
    }
    if let Some(found) = &r.found
        && (empty(&v["found"]) || v["found"].is_object())
    {
        let mut f = if v["found"].is_object() {
            v["found"].clone()
        } else {
            json!({})
        };
        fill(&mut f, "words", json!(found.words));
        fill(&mut f, "near", json!(found.near));
        if f != json!({}) {
            v["found"] = f
        }
    }
    for m in &r.moments {
        check(m.at.is_finite() && m.at >= 0. && m.end.is_none_or(|n| n.is_finite() && n >= m.at))?;
        if v["moments"].is_null() {
            v["moments"] = json!([])
        }
        let moment_id = number(&format!("{}:{}", v["id"], m.at));
        let rows = v["moments"].as_array_mut().ok_or(Error::Invalid)?;
        if !rows.iter().any(|row| row["at"].as_f64() == Some(m.at)) {
            let mut row = json!({"at":m.at,"id":moment_id});
            fill(&mut row, "end", json!(m.end));
            fill(&mut row, "words", json!(m.words));
            rows.push(row)
        }
    }
    Ok(())
}

/// 番号の作り方が違う一件を、refKey からどう探すか。
#[derive(Clone, Copy)]
pub(super) enum Older<'a> {
    /// 棚の全件を読む。
    Scan,
    /// 読んである番号だけを確かめる。
    Known(&'a dyn Fn(&str) -> Option<String>),
}

fn find(s: &Shelf, id: &str, key: &str, older: Older<'_>) -> Result<Option<(String, bool)>, Error> {
    match safe(&s.dir) {
        Err(Error::Missing(_)) => return Ok(None),
        r => r?,
    }
    let one = |id: &str| {
        for (hidden, path) in [
            (false, s.dir.join(id)),
            (true, s.dir.join(format!(".{id}.removed"))),
        ] {
            match shelf::entry_info(&path, id, true) {
                Ok(v) => {
                    shelf::public(&v)?;
                    return Ok(Some((v["refKey"] == key, hidden)));
                }
                Err(Error::Missing(_)) => (),
                Err(e) => return Err(e),
            }
        }
        Ok(None)
    };
    if let Some((same, hidden)) = one(id)? {
        check(same)?;
        return Ok(Some((id.into(), hidden)));
    }
    if let Older::Known(known) = older {
        let Some(old) = known(key) else {
            return Ok(None);
        };
        return Ok(one(&old)?
            .filter(|(same, _)| *same)
            .map(|(_, hidden)| (old, hidden)));
    }
    // 古い番号の一件も、隠した物まで探す。
    let entries = s.entries()?;
    abreast(&entries, |(id, hidden, path)| {
        let v = match shelf::entry_info(path, id, true) {
            Ok(v) => v,
            // 一覧を取ってから復帰した一件を見落とさない。
            Err(Error::Missing(p)) if !path.exists() => return Some(Err(Error::Missing(p))),
            Err(_) => return None,
        };
        (v["refKey"] == key).then(|| shelf::public(&v).map(|_| (id.clone(), *hidden)))
    })
    .into_iter()
    .flatten()
    .next()
    .transpose()
}

fn stream(
    path: &Path,
    mut target: Option<(&mut File, &Path)>,
    watch: &mut Watch<'_>,
) -> Result<String, Error> {
    safe(path)?;
    let mut src = File::open(path).at(path)?;
    let mut hash = Sha256::new();
    let mut buf = [0; 64 * 1024];
    loop {
        let n = src.read(&mut buf).at(path)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        if let Some((out, to)) = &mut target {
            out.write_all(&buf[..n]).at(to)?
        }
        watch.step(n as u64)?;
    }
    Ok(hex(hash))
}

pub fn keep(s: &Shelf, r: &Reference, body: Body<'_>) -> Result<Kept, Error> {
    keep_with(s, r, body, &mut |_, _| true)
}
pub fn keep_with(
    s: &Shelf,
    r: &Reference,
    body: Body<'_>,
    progress: Progress<'_>,
) -> Result<Kept, Error> {
    keep_older(s, r, body, progress, Older::Scan)
}
pub(super) fn keep_older(
    s: &Shelf,
    r: &Reference,
    body: Body<'_>,
    progress: Progress<'_>,
    older: Older<'_>,
) -> Result<Kept, Error> {
    let mut r = r.clone();
    let link = r
        .url
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(link::read)
        .transpose()
        .map_err(|_| Error::Invalid)?;
    r.url = link.as_ref().map(|l| l.url.clone());
    if let Some(l) = &link {
        r.medium.get_or_insert(l.medium);
        r.site.get_or_insert_with(|| l.name.clone());
    }
    let mut watch = Watch::new(Some(progress));
    let (ext, size, key, bytes) = match body {
        Body::Link => {
            let l = link.as_ref().ok_or(Error::Invalid)?;
            (
                "txt".into(),
                l.url.len() as u64,
                l.ref_key.clone(),
                l.url.as_bytes(),
            )
        }
        Body::Bytes { ext, bytes } => (
            ext.to_ascii_lowercase(),
            bytes.len() as u64,
            format!("file:{}", digest(bytes)),
            bytes,
        ),
        Body::File(path) => {
            let ext = path
                .extension()
                .and_then(|s| s.to_str())
                .ok_or(Error::Invalid)?
                .to_ascii_lowercase();
            shelf::original(&ext)?;
            safe(path)?;
            let meta = path.metadata().at(path)?;
            check(meta.is_file())?;
            // 番号を決める読み取りと、公開前の写しの二回分。
            watch.total = meta.len().checked_mul(2).ok_or(Error::Invalid)?;
            let hash = stream(path, None, &mut watch)?;
            (ext, meta.len(), format!("file:{hash}"), &[][..])
        }
    };
    let original = shelf::original(&ext)?;
    let id = number(&key);
    stage::clean(&s.dir);
    let deadline = Instant::now() + Duration::from_secs(2);
    let mut changes = 0;
    loop {
        let mut attempt = || -> Result<Kept, Error> {
            if let Some((old, hidden)) = find(s, &id, &key, older)? {
                if matches!(body, Body::File(_)) {
                    watch.total = size;
                }
                watch.call()?;
                if hidden {
                    s.show(&old)?
                }
                let (mut info, mark) = s.inspect(&old)?;
                check(info["refKey"] == key)?;
                merge(&mut info, &r)?;
                s.update(&old, &mark, info)?;
                return Ok(Kept {
                    id: old,
                    new: false,
                });
            }
            let created = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64;
            let mut info = json!({
                "id":id, "version":1, "refKey":key, "ext":ext,
                "size":size, "tool":s.tool, "created":created
            });
            merge(&mut info, &r)?;
            shelf::public(&info)?;
            let data = serde_json::to_vec(&info).map_err(|_| Error::Invalid)?;
            if data.len() > shelf::LIMIT {
                return Err(Error::TooLarge(s.dir.join(&id).join("clip.json")));
            }
            stage::publish(&s.dir, &id, |temp| {
                let path = temp.join(&original);
                let mut out = File::create_new(&path).at(&path)?;
                if let Body::File(src) = body {
                    let hash = stream(src, Some((&mut out, &path)), &mut watch)?;
                    if format!("file:{hash}") != key || out.metadata().at(&path)?.len() != size {
                        return Err(Error::Changed(src.into()));
                    }
                } else {
                    watch.total = size;
                    out.write_all(bytes).at(&path)?;
                    watch.step(size)?;
                }
                out.sync_all().at(&path)?;
                stage::record(temp, true, &data)?;
                watch.call()
            })?;
            stage::keep_local(&s.dir);
            Ok(Kept {
                id: id.clone(),
                new: true,
            })
        };
        match attempt() {
            Err(Error::Changed(p)) if p.ends_with("clip.json") => {
                changes += 1;
                if changes >= 8 {
                    return Err(Error::Busy(p));
                }
            }
            Err(Error::Unfinished(_) | Error::Exists(_) | Error::Missing(_)) => (),
            other => return other,
        }
        if Instant::now() >= deadline {
            return Err(Error::Busy(s.dir.join(&id)));
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

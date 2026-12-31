use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    env, fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock, mpsc},
    thread,
    time::{Duration, Instant},
};
use theocore::{
    references::{
        self, Body, Candidate, Found, Medium, Own, Reference, ask, browser, link,
        own::{Query, Text},
        page,
    },
    shelf::{Error, Shelf, stream},
};
use tiny_http::{Header, Method, Request, Response};

#[path = "net-refs/search.rs"]
mod search;
#[path = "net-refs/shape.rs"]
mod shape;
#[cfg(test)]
#[path = "net-refs/tests.rs"]
mod tests;

type Answer = Result<Value, &'static str>;
const BAD: &str = "other";
fn string(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn headless() -> bool {
    cfg!(test) || env::args().any(|s| s == "--headless")
}
/// 試験の置き場で動く時は、窓を開いていても、外のサイトと本物のCodexへつながない。
fn offline() -> bool {
    cfg!(test) || env::var_os("THEORENONE_TEST_DIR").is_some() || crate::codex::faked()
}
fn shelf() -> Result<Shelf, &'static str> {
    let (_, dir) = crate::moments::locations().map_err(|_| BAD)?;
    Shelf::open(dir, "theorenone").map_err(|_| BAD)
}
fn root() -> Result<PathBuf, &'static str> {
    crate::moments::locations().map(|p| p.0).map_err(|_| BAD)
}
pub fn called() -> bool {
    let args: Vec<_> = env::args_os().collect();
    if !browser::called(&args) {
        return false;
    }
    if let (Ok(s), Ok(dir)) = (shelf(), root()) {
        let dir = dir.join("browser-extension");
        let mut input = std::io::stdin().lock();
        let output = std::io::stdout().lock();
        if offline() {
            // Native messaging does not receive --headless. Never let a test image trigger a download.
            let mut len = [0; 4];
            if input.read_exact(&mut len).is_ok() && u32::from_ne_bytes(len) <= 64 * 1024 * 1024 {
                let mut message = vec![0; u32::from_ne_bytes(len) as usize];
                if input.read_exact(&mut message).is_ok()
                    && serde_json::from_slice::<Value>(&message)
                        .is_ok_and(|v| v.get("image").is_none())
                {
                    let _ = browser::serve(
                        &args,
                        (&s, &dir),
                        len.as_slice().chain(message.as_slice()),
                        output,
                    );
                } else {
                    let _ = browser::serve(&args, (&s, &dir), std::io::empty(), output);
                }
            }
        } else {
            let _ = browser::serve(&args, (&s, &dir), input, output);
        }
    }
    true
}
pub fn launch(target: &std::ffi::OsStr) -> Result<(), &'static str> {
    if headless() {
        return Ok(());
    }
    #[cfg(windows)]
    {
        use windows::{
            Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
            core::HSTRING,
        };
        let path = HSTRING::from(target);
        let result = unsafe {
            ShellExecuteW(
                None,
                windows::core::w!("open"),
                &path,
                None,
                None,
                SW_SHOWNORMAL,
            )
        };
        if result.0 as usize <= 32 {
            return Err(BAD);
        }
    }
    #[cfg(not(windows))]
    std::process::Command::new(if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    })
    .arg(target)
    .spawn()
    .map_err(|_| BAD)?;
    Ok(())
}
/// 窓を開かず本人のブラウザーへ渡す番地。自分の番地と別窓のパネルは渡さない。
pub fn outside<'a>(uri: &'a str, home: &str) -> Option<&'a str> {
    let web = ["http://", "https://"].iter().any(|s| uri.starts_with(s));
    (web && !uri.starts_with(home)).then_some(uri)
}
/// 右の列に出す、サイトの公式の画面。
#[cfg(any(test, not(windows)))]
pub fn player(uri: &str) -> bool {
    [
        "www.youtube.com",
        "www.youtube-nocookie.com",
        "player.vimeo.com",
        "embed.nicovideo.jp",
        "w.soundcloud.com",
        "open.spotify.com",
        "embed.music.apple.com",
        "bandcamp.com",
    ]
    .iter()
    .any(|host| uri.starts_with(&format!("https://{host}/")))
        || uri
            .strip_prefix("http://localhost:")
            .and_then(|s| s.split_once('/'))
            .is_some_and(|(_, path)| path.starts_with("refs/nico/"))
}
/// ニコニコの公式の画面は、番地が数字だけのページの中では開けない。
/// localhostの名で、公式の画面と知らせの受け渡しだけを持つページを返す。
pub fn nico(url: &str, host: &str) -> Option<String> {
    let (id, query) = url.strip_prefix("/refs/nico/")?.split_once('?')?;
    let plain = |s: &str, more: &str| {
        !s.is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || more.contains(c))
    };
    (plain(id, "") && plain(query, "=&")).then(|| {
        format!(
            r#"<!doctype html><meta charset="utf-8"><title>ニコニコ動画</title><style>html,body,iframe{{margin:0;border:0;width:100%;height:100%;display:block;overflow:hidden}}</style><iframe src="https://embed.nicovideo.jp/watch/{id}?{query}" allow="autoplay; encrypted-media"></iframe><script>
const inner=document.querySelector("iframe").contentWindow,site="https://embed.nicovideo.jp",app="http://{host}";
addEventListener("message",e=>{{
  if(e.source===inner&&e.origin===site)parent.postMessage(e.data,app);
  if(e.source===parent&&e.origin===app)inner.postMessage(e.data,site);
}});</script>"#
        )
    })
}
fn browser_place() -> Result<Option<browser::Place>, &'static str> {
    if let Some(base) = env::var_os("THEORENONE_TEST_BROWSER_ROOT") {
        return Ok(Some(browser::Place::new(base)));
    }
    if headless() {
        return Ok(None);
    }
    if cfg!(windows) {
        return Ok(Some(browser::Place::new("Software")));
    }
    let home = PathBuf::from(env::var_os("HOME").ok_or(BAD)?);
    Ok(Some(browser::Place::new(home.join(
        if cfg!(target_os = "macos") {
            "Library/Application Support"
        } else {
            ".config"
        },
    ))))
}
/// 前に入れた拡張機能を、替わった後の版と exe の場所に合わせる。入れ直しを頼まない。
pub fn follow_version() {
    if let (Ok(root), Ok(exe), Ok(Some(place))) = (root(), env::current_exe(), browser_place()) {
        let _ = browser::refresh(&exe, &root.join("browser-extension"), &place);
    }
}
fn registration(action: &str) -> Answer {
    let dir = root()?.join("browser-extension");
    let exe = env::current_exe().map_err(|_| BAD)?;
    let Some(place) = browser_place()? else {
        return if action == "state" {
            Ok(json!({"browsers":[],"folder":null}))
        } else {
            Err(BAD)
        };
    };
    match action {
        "install" => {
            browser::install(&exe, &dir, &place).map_err(|_| BAD)?;
            launch(dir.as_os_str())?;
        }
        "remove" => browser::remove(&exe, &place).map_err(|_| BAD)?,
        "state" => (),
        _ => return Err(BAD),
    }
    let states = browser::state(&exe, &dir, &place).map_err(|_| BAD)?;
    let browsers: Vec<_> = states
        .iter()
        .filter(|s| s.ours && s.current && s.last_called.is_some())
        .map(|s| s.browser)
        .collect();
    Ok(
        json!({"browsers":browsers,"folder":(action!="remove" && states.iter().any(|s|s.ours || action=="install")).then_some(dir)}),
    )
}

fn embed(l: &link::Link, host: &str) -> String {
    let Some(mut url) = l.embed.clone() else {
        return String::new();
    };
    if l.site == "youtube" {
        let sep = if url.contains('?') { '&' } else { '?' };
        url.push_str(&format!("{sep}enablejsapi=1&origin=http://{host}"));
    }
    url
}
fn row(id: &str, v: &Value, l: Option<&link::Link>, host: &str) -> Value {
    let ext = string(&v["ext"]).to_ascii_lowercase();
    let kind = match ext.as_str() {
        "wav" | "mp3" | "m4a" | "ogg" | "flac" | "aac" | "opus" => "audio",
        "mid" | "midi" => "midi",
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "avif" | "bmp" => "picture",
        "mp4" | "mov" | "webm" | "m4v" => "video",
        _ => "",
    };
    let medium = if !kind.is_empty() {
        kind
    } else {
        v["medium"]
            .as_str()
            .or_else(|| l.map(|x| x.medium.as_str()))
            .unwrap_or("page")
    };
    let cover = if !id.is_empty() && matches!(kind, "picture" | "video") {
        format!("/beside/{id}")
    } else {
        v["cover"]
            .as_str()
            .filter(|s| s.starts_with("https://"))
            .unwrap_or_default()
            .to_owned()
    };
    let site = v["site"]
        .as_str()
        .or_else(|| l.map(|x| x.name.as_str()))
        .unwrap_or_default();
    let title = v["title"]
        .as_str()
        .or(v["snapshot"]["work"]["title"].as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(if site.is_empty() { "無題" } else { site });
    json!({"id":id,"title":title,"author":string(&v["author"]),"site":site,"medium":medium,"cover":cover,"length":v["length"],
 "at":l.and_then(|x|x.start).or(v["moments"][0]["at"].as_f64()).unwrap_or_default(),"near":string(&v["found"]["near"]),
 "kept":!id.is_empty(),"here":false,"url":string(&v["url"]),"embed":l.map(|x|embed(x,host)).unwrap_or_default(),"tool":string(&v["tool"])})
}
fn candidate(c: &Candidate, host: &str) -> Value {
    let r = &c.reference;
    let mut v = row(
        "",
        &json!({"url":c.link.url,"title":r.title,"author":r.author,"site":r.site,"cover":r.cover,"length":r.length,
 "medium":r.medium.map(Medium::as_str),"found":{"near":r.found.as_ref().and_then(|f|f.near.as_ref())}}),
        Some(&c.link),
        host,
    );
    v["picture"] = json!(r.picture);
    v
}
fn saved(id: &str, v: &Value, host: &str) -> Value {
    row(id, v, link::read(string(&v["url"])).ok().as_ref(), host)
}

#[derive(Default)]
struct Cache {
    rows: Vec<Value>,
    texts: BTreeMap<String, Text>,
    loading: bool,
    refreshed: Option<Instant>,
    took: Duration,
}
static CACHE: Mutex<Cache> = Mutex::new(Cache {
    rows: Vec::new(),
    texts: BTreeMap::new(),
    loading: false,
    refreshed: None,
    took: Duration::ZERO,
});
static OWN: Mutex<Option<Own>> = Mutex::new(None);
fn refresh(host: &str) {
    let mut cache = CACHE.lock().unwrap();
    if cache.loading
        || cache
            .refreshed
            .is_some_and(|t| t.elapsed() < (cache.took * 10).max(Duration::from_secs(1)))
    {
        return;
    }
    cache.loading = true;
    let host = host.to_owned();
    thread::spawn(move || {
        let start = Instant::now();
        let mut guard = OWN.lock().unwrap();
        let result = reload(&host, &mut guard);
        let mut cache = CACHE.lock().unwrap();
        if let Ok((rows, texts)) = result {
            (cache.rows, cache.texts) = (rows, texts)
        }
        cache.loading = false;
        cache.refreshed = Some(Instant::now());
        cache.took = start.elapsed();
    });
}
type Loaded = (Vec<Value>, BTreeMap<String, Text>);
fn reload(host: &str, lock: &mut Option<Own>) -> Result<Loaded, &'static str> {
    if lock.is_none() {
        *lock = Some(Own::open(shelf()?))
    }
    let own = lock.as_mut().unwrap();
    let bad = own.refresh().map_err(|_| BAD)?;
    let s = shelf()?;
    // Hit omits immutable shelf metadata. Read it only for newly visible IDs.
    let previous: std::collections::HashMap<_, _> = CACHE
        .lock()
        .unwrap()
        .rows
        .iter()
        .map(|v| {
            (
                string(&v["id"]).to_owned(),
                [&v["_ext"], &v["tool"], &v["_created"], &v["_ratio"]].map(Value::clone),
            )
        })
        .collect();
    let mut rows = Vec::new();
    let mut texts = BTreeMap::new();
    for hit in own.search("", usize::MAX) {
        let id = hit.id;
        let [ext, tool, created, ratio] = if let Some(pair) = previous.get(&id) {
            pair.clone()
        } else {
            let Ok(info) = s.info(&id) else { continue };
            let ext = string(&info["ext"]).to_ascii_lowercase();
            let ratio = ["png", "jpg", "jpeg", "webp", "gif", "bmp"]
                .contains(&ext.as_str())
                .then(|| shape::ratio(s.source(&id).ok()?))
                .flatten();
            [
                info["ext"].clone(),
                info["tool"].clone(),
                info["created"].clone(),
                json!(ratio),
            ]
        };
        let r = hit.reference;
        let text = Text::new(&r);
        let info = json!({"ext":ext,"tool":tool,"title":r.title,"site":r.site,"url":r.url,"author":r.author,"medium":r.medium.map(Medium::as_str),"cover":r.cover,"length":r.length,"moments":[{"at":r.moments.first().map(|m|m.at)}],"found":{"near":r.found.as_ref().and_then(|f|f.near.as_ref())}});
        let mut v = saved(&id, &info, host);
        v["_ext"] = ext;
        v["_created"] = created;
        v["_ratio"] = ratio;
        texts.insert(id, text);
        rows.push(v);
        if previous.is_empty() && rows.len() % 128 == 0 {
            let new = &rows[rows.len() - 128..];
            let mut cache = CACHE.lock().unwrap();
            cache.rows.extend_from_slice(new);
            for v in new {
                let id = string(&v["id"]);
                cache.texts.insert(id.to_owned(), texts[id].clone());
            }
        }
    }
    // 壊れた物も数だけは見せ、黙って減ったように見せない。
    for _ in 0..bad {
        let mut v = saved("", &json!({"title":"読み取れない項目"}), host);
        v["missing"] = json!(true);
        texts.insert(String::new(), Text::read(&v));
        rows.push(v);
    }
    Ok((rows, texts))
}
/// 中身のファイルがなくなった物。出す分だけ確かめる。
fn mark_missing(v: &mut Value) {
    let Ok((_, dir)) = crate::moments::locations() else {
        return;
    };
    for row in v["rows"].as_array_mut().into_iter().flatten() {
        let id = string(&row["id"]).to_owned();
        if string(&row["cover"]).starts_with("/beside/")
            && (!stream::frames(&dir, &id, true).is_ok_and(|(_, missing)| missing.is_empty())
                || stream::source(&dir, &id, true).is_err())
        {
            row["missing"] = json!(true)
        }
    }
}
/// 今ある物を、多い順に。
fn common<'a>(rows: &'a [Value], key: &str) -> Vec<&'a str> {
    let mut counts = BTreeMap::new();
    for name in rows
        .iter()
        .map(|v| string(&v[key]))
        .filter(|s| !s.is_empty())
    {
        *counts.entry(name).or_insert(0usize) += 1;
    }
    let mut names: Vec<_> = counts.into_iter().collect();
    names.sort_by_key(|p| std::cmp::Reverse(p.1));
    names.into_iter().map(|p| p.0).collect()
}
fn select(cache: &Cache, q: &Value) -> Value {
    let words = string(&q["text"]).trim();
    let ids = q["ids"].as_array().filter(|a| !a.is_empty());
    let mut rows: Vec<_> = cache
        .rows
        .iter()
        .filter(|v| {
            ["site", "tool"]
                .iter()
                .all(|&k| string(&q[k]).is_empty() || v[k] == q[k])
                && q["media"].as_array().is_none_or(|a| {
                    a.is_empty() || string(&v["id"]).is_empty() || a.contains(&v["medium"])
                })
        })
        .collect();
    if !words.is_empty() {
        let query = Query::new(words);
        let mut ranked: Vec<_> = rows
            .into_iter()
            .filter_map(|v| Some((query.rank(cache.texts.get(string(&v["id"]))?)?, v)))
            .collect();
        // 同じなら新しい順のまま。
        ranked.sort_by_key(|p| p.0);
        rows = ranked.into_iter().map(|p| p.1).collect();
    }
    if let Some(ids) = ids {
        let map: std::collections::HashMap<_, _> =
            rows.iter().map(|v| (string(&v["id"]), *v)).collect();
        rows = ids
            .iter()
            .filter_map(|id| map.get(string(id)).copied())
            .collect();
    }
    let total = rows.len();
    let ratios: Option<Vec<_>> =
        (q["ratios"] == true).then(|| rows.iter().map(|v| v["_ratio"].clone()).collect());
    let page: Vec<_> = rows
        .into_iter()
        .skip(q["from"].as_u64().unwrap_or(0) as usize)
        .take(q["count"].as_u64().unwrap_or(300) as usize)
        .cloned()
        .map(|mut v| {
            v.as_object_mut()
                .unwrap()
                .retain(|k, _| !k.starts_with('_'));
            v
        })
        .collect();
    json!({"rows":page,"total":total,"ratios":ratios,"sites":common(&cache.rows, "site"),"tools":common(&cache.rows, "tool"),"loading":cache.refreshed.is_none(),"stale":cache.loading})
}

fn created(v: &Value) -> u64 {
    v.as_u64()
        .or_else(|| v.as_str()?.parse().ok())
        .unwrap_or_default()
}
fn publish(id: &str, v: &Value, host: &str) -> Value {
    let result = saved(id, v, host);
    let mut cache = CACHE.lock().unwrap();
    let pos = cache
        .rows
        .iter()
        .position(|r| r["id"] == id)
        .unwrap_or_else(|| {
            cache
                .rows
                .partition_point(|r| created(&r["_created"]) > created(&v["created"]))
        });
    cache.rows.retain(|r| r["id"] != id);
    let mut view = result.clone();
    view["_ext"] = v["ext"].clone();
    view["_created"] = v["created"].clone();
    cache.texts.insert(id.to_owned(), Text::read(v));
    cache.rows.insert(pos, view);
    result
}
fn edit(s: &Shelf, action: &str, q: &Value, host: &str) -> Answer {
    let id = string(&q["id"]);
    let (mut v, seen) = s.inspect(id).map_err(|_| BAD)?;
    if action == "change" && q["seen"] == seen {
        for k in ["title", "memo", "tags", "moments"] {
            if let Some(value) = q.get(k) {
                let valid = match k {
                    "tags" => value
                        .as_array()
                        .is_some_and(|a| a.iter().all(Value::is_string)),
                    "moments" => value.as_array().is_some_and(|a| {
                        a.iter().all(|m| {
                            m["at"].as_f64().is_some_and(|at| {
                                at >= 0.
                                    && (m["end"].is_null()
                                        || m["end"].as_f64().is_some_and(|n| n >= at))
                            })
                        })
                    }),
                    _ => value.is_string(),
                };
                if !valid {
                    return Err(BAD);
                }
                v[k] = value.clone();
                if k == "moments" {
                    for m in v[k].as_array_mut().unwrap() {
                        if let Some(text) = m.as_object_mut().unwrap().remove("text") {
                            m["words"] = text
                        }
                        if m["id"].is_null() {
                            m["id"] = json!(uuid::Uuid::new_v4().to_string())
                        }
                    }
                }
            }
        }
        match s.update(id, &seen, v.clone()) {
            Ok(mark) => {
                publish(id, &v, host);
                return Ok(json!({"seen":mark}));
            }
            Err(Error::Changed(_)) => return edit(s, "item", q, host),
            Err(_) => return Err(BAD),
        }
    }
    if let Some(items) = v["moments"].as_array_mut() {
        for m in items {
            if m["words"].is_string() {
                m["text"] = m["words"].clone()
            }
        }
    }
    Ok(
        json!({"row":saved(id,&v,host),"seen":seen,"memo":string(&v["memo"]),"tags":v["tags"].as_array().cloned().unwrap_or_default(),"moments":v["moments"].as_array().cloned().unwrap_or_default()}),
    )
}
fn keep(r: Reference, body: Body<'_>, host: &str) -> Answer {
    let mut guard = OWN.lock().unwrap();
    if guard.is_none() {
        *guard = Some(Own::open(shelf()?))
    }
    let k = guard
        .as_mut()
        .unwrap()
        .keep(&r, body, &mut |_, _| true)
        .map_err(|_| BAD)?;
    let (v, _) = shelf()?.inspect(&k.id).map_err(|_| BAD)?;
    Ok(json!({"row":publish(&k.id,&v,host),"already":!k.new}))
}
/// 絵そのものを先に読み、読めない時だけ一覧用の小さな絵にする。
fn whole<T>(r: &Reference, read: impl Fn(&str) -> Option<T>) -> Option<T> {
    [&r.picture, &r.cover]
        .into_iter()
        .flatten()
        .find_map(|url| read(url))
}
fn keep_url(v: &Value, host: &str) -> Answer {
    let l = link::read(string(&v["url"])).map_err(|_| BAD)?;
    let field = |k: &str| v[k].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
    let mut r = Reference {
        url: Some(l.url),
        title: field("title"),
        author: field("author"),
        site: field("site"),
        medium: string(&v["medium"]).parse().ok().or(Some(l.medium)),
        cover: field("cover"),
        picture: field("picture"),
        length: v["length"].as_f64(),
        found: Some(Found {
            near: field("near"),
            words: field("words"),
        }),
        ..Default::default()
    };
    if let Some(at) = v["at"].as_f64().filter(|n| *n > 0.) {
        r.moments.push(references::Moment {
            at,
            ..Default::default()
        });
    }
    if r.medium == Some(Medium::Picture) {
        // 絵を読ませないサイトもある。その時は、題とリンクだけでも残す。
        let picture = whole(&r, |url| {
            if offline() {
                return None;
            }
            references::picture(url, r.url.as_deref(), 45 * 1024 * 1024, &|| false).ok()
        });
        match &picture {
            Some((ext, bytes)) => keep(r, Body::Bytes { ext, bytes }, host),
            None => keep(r, Body::Link, host),
        }
    } else {
        keep(r, Body::Link, host)
    }
}
fn filename(encoded: &str) -> Option<String> {
    let mut bytes = encoded.bytes();
    let mut raw = Vec::new();
    while let Some(b) = bytes.next() {
        raw.push(if b == b'%' {
            let hex = |n: u8| (n as char).to_digit(16).map(|x| x as u8);
            hex(bytes.next()?)? * 16 + hex(bytes.next()?)?
        } else {
            b
        });
    }
    String::from_utf8(raw)
        .ok()
        .filter(|s| !s.contains(['/', '\\', ':', '\0']))
}
fn file(encoded: &str, bytes: &[u8], host: &str) -> Answer {
    let name = filename(encoded).ok_or(BAD)?;
    let (title, ext) = name.rsplit_once('.').ok_or(BAD)?;
    let ext = ext.to_ascii_lowercase();
    let medium = match ext.as_str() {
        "wav" | "mp3" | "m4a" | "ogg" | "flac" => Some(Medium::Audio),
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "avif" | "bmp" => Some(Medium::Picture),
        _ => return Err(BAD),
    };
    keep(
        Reference {
            title: Some(title.into()),
            medium,
            ..Default::default()
        },
        Body::Bytes { ext: &ext, bytes },
        host,
    )
}
fn handle(action: &str, q: &Value, host: &str) -> Answer {
    match action {
        "own" => {
            refresh(host);
            let mut v = select(&CACHE.lock().unwrap(), q);
            mark_missing(&mut v);
            Ok(v)
        }
        "look" => {
            let url = string(&q["url"]);
            let l = link::read(url).map_err(|_| BAD)?;
            let c = if offline() {
                None
            } else {
                page::look(url, &|| false).ok()
            };
            Ok(
                json!({"row":candidate(&c.unwrap_or(Candidate{link:l,reference:Reference::default()}),host)}),
            )
        }
        "keep" => keep_url(&q["row"], host),
        "item" => edit(&shelf()?, action, q, host),
        "change" => {
            let _guard = OWN.lock().unwrap();
            edit(&shelf()?, action, q, host)
        }
        "hide" | "show" => {
            let s = shelf()?;
            let _lock = OWN.lock().unwrap();
            for id in q["ids"].as_array().ok_or(BAD)? {
                let id = id.as_str().ok_or(BAD)?;
                if action == "hide" {
                    s.hide(id).map_err(|_| BAD)?;
                    CACHE.lock().unwrap().rows.retain(|r| r["id"] != id);
                } else {
                    s.show(id).map_err(|_| BAD)?;
                    publish(id, &s.inspect(id).map_err(|_| BAD)?.0, host);
                }
            }
            Ok(json!({}))
        }
        "site" => {
            let l = link::read(string(&q["url"])).map_err(|_| BAD)?;
            launch(std::ffi::OsStr::new(&l.url))?;
            Ok(json!({}))
        }
        "browser" => registration(string(&q["do"])),
        "find" | "more" | "stop" | "past" => search::handle(action, q, host),
        _ => Err(BAD),
    }
}

fn allowed(post: bool, marked: bool, origin: bool, cross: bool) -> bool {
    post && marked && origin && !cross
}
type Queue = mpsc::SyncSender<Request>;
fn queue(n: usize, host: &str) -> Queue {
    let (tx, rx) = mpsc::sync_channel(16);
    let rx = Arc::new(Mutex::new(rx));
    for _ in 0..n {
        let rx = rx.clone();
        let host = host.to_owned();
        thread::spawn(move || {
            loop {
                let next = rx.lock().unwrap().recv();
                let Ok(req) = next else { break };
                respond(req, &host);
            }
        });
    }
    tx
}
fn enqueue<T>(tx: &mpsc::SyncSender<T>, value: T) -> Result<(), T> {
    tx.try_send(value).map_err(|e| match e {
        mpsc::TrySendError::Full(v) | mpsc::TrySendError::Disconnected(v) => v,
    })
}
pub fn dispatch(req: Request, host: &str) {
    let has = |k: &'static str, v: &str| {
        req.headers()
            .iter()
            .any(|h| h.field.equiv(k) && h.value.as_str() == v)
    };
    if !allowed(
        req.method() == &Method::Post,
        has("X-Theorenone", "1"),
        has("Origin", &format!("http://{host}")),
        req.headers()
            .iter()
            .any(|h| h.field.equiv("Sec-Fetch-Site") && h.value.as_str() != "same-origin"),
    ) {
        let _ = req.respond(Response::empty(403));
        return;
    }
    static FAST: OnceLock<Queue> = OnceLock::new();
    static SLOW: OnceLock<Queue> = OnceLock::new();
    let tx = match req.url() {
        "/refs/own" | "/refs/more" | "/refs/stop" | "/refs/find" | "/refs/past" => {
            FAST.get_or_init(|| queue(3, host))
        }
        _ => SLOW.get_or_init(|| queue(3, host)),
    };
    if let Err(req) = enqueue(tx, req) {
        let _ = req.respond(Response::empty(503));
    }
}
fn respond(mut req: Request, host: &str) {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| {
        refresh(host);
        search::start();
    });
    let action = req.url()[6..].to_owned();
    let name = action.strip_prefix("file/");
    let limit = if name.is_some() { 350_000_000 } else { 1 << 20 };
    let mut bytes = Vec::new();
    if req.body_length().is_some_and(|n| n > limit)
        || req
            .as_reader()
            .take(limit as u64 + 1)
            .read_to_end(&mut bytes)
            .is_err()
        || bytes.len() > limit
    {
        let _ = req.respond(Response::empty(413));
        return;
    }
    let result = if let Some(name) = name {
        file(name, &bytes, host)
    } else {
        serde_json::from_slice::<Value>(&bytes)
            .map_err(|_| BAD)
            .and_then(|v| handle(&action, &v, host))
    };
    let status = if result.is_ok() { 200 } else { 400 };
    let body = result.unwrap_or_else(|problem| json!({"problem":problem}));
    let _ = req.respond(
        Response::from_string(body.to_string())
            .with_status_code(status)
            .with_header(Header::from_bytes("Content-Type", "application/json").unwrap())
            .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap()),
    );
}
pub fn shutdown() {
    search::shutdown()
}

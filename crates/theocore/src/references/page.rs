//! 開いたページから、題や作者を読む。
use super::{
    Candidate, Reference,
    link::{self, Link},
    net::Net,
};
use serde_json::Value;
use std::{collections::HashMap, time::Duration};
use url::Url;
#[cfg(test)]
#[path = "page_tests.rs"]
pub(super) mod tests;

/// ページを開けなかった理由。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    Invalid,
    Offline,
    Gone,
    Refused,
    TooLarge,
    Private,
    Timeout,
    Cancelled,
    Other,
}

/// ページを開き、一件の形にする。
pub fn look(url: &str, cancelled: &dyn Fn() -> bool) -> Result<Candidate, Failure> {
    lookup(Net::new(Duration::from_secs(6)), url, cancelled)
}
const LIMIT: usize = 1024 * 1024;
fn lookup(net: Net, url: &str, cancelled: &dyn Fn() -> bool) -> Result<Candidate, Failure> {
    let mut link = link::read(url).map_err(|_| Failure::Invalid)?;
    let endpoint = match link.site.as_str() {
        "youtube" => Some("https://www.youtube.com/oembed"),
        "vimeo" => Some("https://vimeo.com/api/oembed.json"),
        "soundcloud" => Some("https://soundcloud.com/oembed"),
        "spotify" => Some("https://open.spotify.com/oembed"),
        _ => None,
    };
    let mut disabled = false;
    if let Some(endpoint) = endpoint {
        let mut api = Url::parse(endpoint).unwrap();
        api.query_pairs_mut()
            .append_pair("url", &link.url)
            .append_pair("format", "json");
        match net.request(api, None, None, LIMIT, cancelled) {
            Ok(r) if r.status == 401 && link.site == "youtube" => disabled = true,
            Ok(r) => {
                if let Ok(v) = serde_json::from_slice::<Value>(&r.bytes)
                    && let Some(title) = v["title"].as_str().filter(|s| !s.trim().is_empty())
                {
                    let info = Reference {
                        title: Some(title.into()),
                        author: v["author_name"].as_str().map(String::from),
                        cover: v["thumbnail_url"].as_str().map(String::from),
                        length: v["duration"].as_f64(),
                        ..Reference::default()
                    };
                    return Ok(candidate(link, info));
                }
            }
            Err(
                e @ (Failure::Cancelled | Failure::Timeout | Failure::Private | Failure::TooLarge),
            ) => return Err(e),
            Err(Failure::Gone) if link.site == "youtube" => return Err(Failure::Gone),
            Err(Failure::Refused) if link.site == "youtube" => return Err(Failure::Refused),
            _ => (),
        }
    }
    let base = Url::parse(&link.url).map_err(|_| Failure::Invalid)?;
    // 題などは先頭にあるので、長いページは途中まで読めればよい。
    let mut net = net;
    net.cut = true;
    let r = net.read(base.clone(), None, None, LIMIT, cancelled)?;
    let html = decode(&r.kind, &r.bytes);
    let (mut info, canonical, embed) = head(&html);
    info.cover = info.cover.and_then(|s| base_url(&r.url, &s));
    let final_url = canonical
        .and_then(|s| r.url.join(&s).ok())
        .filter(|u| u.host() == r.url.host() && matches!(u.scheme(), "http" | "https"))
        .unwrap_or(r.url);
    if final_url != base {
        let mut next = link::read(final_url.as_str()).map_err(|_| Failure::Invalid)?;
        next.start = next.start.or(link.start);
        link = next;
    }
    if disabled {
        if info
            .title
            .as_deref()
            .is_none_or(|s| s.trim().is_empty() || s.trim() == "YouTube")
        {
            return Err(Failure::Refused);
        }
        link.embed = None;
    }
    if link.site == "bandcamp" {
        link.embed = embed;
        // 題は「曲名, by 作者」の形で、サイト名には作者の名前が入る。
        info.site = None;
        if let Some((title, author)) = info.title.as_deref().and_then(|t| t.rsplit_once(", by ")) {
            (info.title, info.author) = (Some(title.into()), Some(author.into()));
        }
    }
    Ok(candidate(link, info))
}
fn base_url(base: &Url, s: &str) -> Option<String> {
    if s.trim().is_empty() {
        return None;
    }
    base.join(s)
        .ok()
        .filter(|u| u.scheme() == "https")
        .map(Into::into)
}
fn clean(s: String, n: usize) -> Option<String> {
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    (!s.is_empty()).then(|| s.chars().take(n).collect())
}
pub(super) fn candidate(link: Link, mut info: Reference) -> Candidate {
    info.site = info.site.and_then(|s| clean(s, 200));
    info.title = info.title.and_then(|s| clean(s, 300));
    info.author = info.author.and_then(|s| clean(s, 200));
    tidy(&link, &mut info);
    let https = |s: &String| Url::parse(s).is_ok_and(|u| u.scheme() == "https");
    info.cover = info.cover.filter(https);
    info.picture = info.picture.filter(https);
    info.length = info.length.filter(|n| n.is_finite() && *n >= 0.);
    info.site.get_or_insert_with(|| link.name.clone());
    info.url = Some(link.url.clone());
    info.medium = Some(link.medium);
    Candidate {
        link,
        reference: info,
    }
}

const BREAKS: [&str; 13] = [
    " | ", " ｜ ", " - ", " – ", " — ", " / ", " ／ ", " : ", " » ", " · ", "｜", " |", " -",
];
fn plain(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}
/// サイトの名前と、番地の主な部分。
fn site_names(link: &Link, site: Option<&str>) -> Vec<String> {
    let url = Url::parse(&link.url).ok();
    let host = url.as_ref().and_then(Url::host_str).unwrap_or_default();
    let label = host
        .split('.')
        .rev()
        .skip(1)
        .find(|s| !matches!(*s, "co" | "com" | "or" | "ne" | "ac" | "org" | "net"));
    [site, label]
        .into_iter()
        .flatten()
        .map(plain)
        .filter(|s| s.chars().count() > 2)
        .collect()
}
#[cfg(feature = "assist")]
/// 作品の名前か。サイトの名前、それで始まる紹介、「作品一覧」のようなページの名前は違う。
pub(super) fn is_work(link: &Link, site: Option<&str>, title: &str) -> bool {
    const PAGES: [&str; 20] = [
        "home",
        "top",
        "works",
        "work",
        "gallery",
        "portfolio",
        "archive",
        "archives",
        "videos",
        "video",
        "projects",
        "more art",
        "作品",
        "作品一覧",
        "映像作品",
        "動画",
        "ギャラリー",
        "ホーム",
        "トップページ",
        "ポートフォリオ",
    ];
    let words = plain(title);
    let first = BREAKS.iter().filter_map(|b| title.find(b)).min();
    let first = plain(&title[..first.unwrap_or(title.len())]);
    let names = site_names(link, site);
    !words.is_empty()
        && !names.contains(&words)
        // 作者の番地に置かれた作品は、作者の名前で始まることがある。
        && !(link.site == "page" && site.map(plain).is_some_and(|s| s == first))
        && !PAGES.iter().any(|p| plain(p) == words)
}
/// サイトの入口。一つの作品のページではない。
#[cfg(feature = "assist")]
pub(super) fn is_front(link: &Link) -> bool {
    link.site == "page"
        && Url::parse(&link.url).is_ok_and(|u| u.path() == "/" && u.query().is_none())
}
/// 題の後ろに付くサイトの名前と番号、作者の欄に入ったサイトの名前を落とす。
fn tidy(link: &Link, info: &mut Reference) {
    let names = site_names(link, info.site.as_deref());
    let about_site = |s: &str| {
        let s = plain(s);
        s.chars().count() > 2
            && names
                .iter()
                .any(|n| n.contains(&s) || s.contains(n.as_str()))
    };
    if let Some(title) = &mut info.title {
        loop {
            let mut s = title.trim_end();
            for mark in ["|", "｜", "/", "／", "-", "–", "—", "»"] {
                s = s
                    .strip_suffix(mark)
                    .filter(|s| s.ends_with(' '))
                    .unwrap_or(s)
                    .trim_end();
            }
            if let Some((head, number)) = s.strip_suffix(']').and_then(|s| s.rsplit_once('['))
                && number.chars().all(|c| c.is_ascii_digit())
            {
                s = head.trim_end();
            }
            let last = BREAKS
                .iter()
                .filter_map(|b| s.rfind(b).map(|i| (i, i + b.len())))
                .max();
            if let Some((start, end)) = last
                && about_site(&s[end..])
            {
                s = &s[..start]
            }
            if s.trim().is_empty() || s == title {
                break;
            }
            *title = s.into();
        }
    }
    if link.site == "page" {
        info.author = info.author.take().and_then(|s| {
            // 作者の名前が番地やサイトの名前の一部になることは多い。サイトの名前に出ていれば足りる。
            let host = site_names(link, None);
            let site = info.site.as_deref().map(plain).unwrap_or_default();
            let kept: Vec<_> = s
                .split(", ")
                .filter(|s| {
                    let s = plain(s);
                    !host.iter().any(|n| s.contains(n.as_str())) && !site.contains(&s)
                })
                .collect();
            (!kept.is_empty()).then(|| kept.join(", "))
        });
    }
    // サイトの名前の後ろに、長い紹介を続けるサイトがある。
    if let Some(site) = &mut info.site {
        if site.chars().count() > 24
            && let Some(end) = BREAKS.iter().filter_map(|b| site.find(b)).min()
            && end > 0
        {
            site.truncate(end)
        }
        if site.starts_with('@') || site.contains("://") {
            info.site = None
        }
    }
}

fn decode(kind: &str, b: &[u8]) -> String {
    let charset = |s: &str| {
        let lower = s.to_ascii_lowercase();
        let label = lower
            .split_once("charset")?
            .1
            .trim_start()
            .strip_prefix('=')?
            .trim_start_matches([' ', '\'', '"', '\t', '\n', '\r'])
            .split([' ', ';', '\'', '"', '>', '/', '\n', '\r'])
            .next()?;
        encoding_rs::Encoding::for_label(label.as_bytes())
    };
    let enc = charset(kind)
        .or_else(|| charset(&String::from_utf8_lossy(&b[..b.len().min(4096)])))
        .unwrap_or(encoding_rs::UTF_8);
    enc.decode(b).0.into_owned()
}

pub(super) fn unescape(mut s: &str) -> String {
    let mut out = String::new();
    while let Some((a, b)) = s.split_once('&') {
        out.push_str(a);
        s = b;
        let entity = b
            .as_bytes()
            .iter()
            .take(16)
            .position(|c| *c == b';')
            .map(|i| &b[..i]);
        let ch = entity.and_then(|e| {
            Some(match e {
                "amp" | "AMP" => '&',
                "lt" | "LT" => '<',
                "gt" | "GT" => '>',
                "quot" | "QUOT" => '"',
                "apos" => '\'',
                "nbsp" => ' ',
                "ndash" => '–',
                "mdash" => '—',
                "hellip" => '…',
                "copy" => '©',
                "laquo" => '«',
                "raquo" => '»',
                "middot" => '·',
                _ => {
                    let n = e.strip_prefix('#')?;
                    char::from_u32(if let Some(h) = n.strip_prefix(['x', 'X']) {
                        u32::from_str_radix(h, 16).ok()?
                    } else {
                        n.parse().ok()?
                    })?
                }
            })
        });
        if let Some(c) = ch {
            out.push(c);
            s = &b[entity.unwrap().len() + 1..]
        } else {
            out.push('&')
        }
    }
    out.push_str(s);
    out
}

type Fields = HashMap<String, String>;
fn attributes(mut s: &str) -> Fields {
    let mut attrs = Fields::new();
    while !s.is_empty() {
        s = s.trim_start_matches(|c: char| c.is_whitespace() || c == '/');
        let end = s
            .find(|c: char| c == '=' || c.is_whitespace())
            .unwrap_or(s.len());
        let key = s[..end].to_ascii_lowercase();
        s = s[end..].trim_start();
        let Some(rest) = s.strip_prefix('=') else {
            continue;
        };
        s = rest.trim_start();
        let val = if s.starts_with(['\'', '"']) {
            let quote = s.as_bytes()[0] as char;
            s = &s[1..];
            let (val, rest) = s.split_once(quote).unwrap_or((s, ""));
            s = rest;
            val
        } else {
            let end = s.find(char::is_whitespace).unwrap_or(s.len());
            let val = &s[..end];
            s = &s[end..];
            val
        };
        attrs.insert(key, unescape(val));
    }
    attrs
}

fn head(html: &str) -> (Reference, Option<String>, Option<String>) {
    let lower = html.to_ascii_lowercase();
    let mut meta = Fields::new();
    let mut info = Reference::default();
    let mut canonical = None;
    let mut embed = None;
    let mut pos = 0;
    while let Some(i) = lower[pos..].find('<') {
        pos += i + 1;
        if lower[pos..].starts_with("!--") {
            let Some(end) = lower[pos..].find("-->") else {
                break;
            };
            pos += end + 3;
            continue;
        }
        let mut quote = None;
        let Some(end) = html[pos..].find(|c| {
            if let Some(q) = quote {
                if q == c {
                    quote = None
                }
            } else if matches!(c, '\'' | '"') {
                quote = Some(c)
            } else if c == '>' || c == '<' {
                return true;
            }
            false
        }) else {
            break;
        };
        let tag = &html[pos..pos + end];
        pos += end;
        if html.as_bytes()[pos] == b'<' {
            continue;
        }
        pos += 1;
        let n = tag.find(char::is_whitespace).unwrap_or(tag.len());
        let name = tag[..n].to_ascii_lowercase();
        if matches!(name.as_str(), "/head" | "body") {
            break;
        }
        if !matches!(
            name.as_str(),
            "meta" | "link" | "title" | "script" | "style"
        ) {
            continue;
        }
        let a = attributes(&tag[n..]);
        let get = |k: &str| a.get(k).map(String::as_str).unwrap_or_default();
        match name.as_str() {
            "meta" => {
                let key = a.get("property").or_else(|| a.get("name"));
                if let Some(k) = key
                    && !get("content").trim().is_empty()
                {
                    meta.entry(k.to_ascii_lowercase())
                        .or_insert_with(|| get("content").into());
                }
            }
            "link"
                if get("rel")
                    .split_whitespace()
                    .any(|r| r.eq_ignore_ascii_case("canonical")) =>
            {
                canonical = a.get("href").cloned()
            }
            "script" | "style" | "title" => {
                if let Ok(v) = serde_json::from_str::<Value>(get("data-tralbum")) {
                    let c = &v["current"];
                    embed = link::bandcamp_embed(
                        c["type"].as_str().unwrap_or_default(),
                        &c["id"].to_string(),
                    );
                }
                let closing = format!("</{name}");
                let end = lower[pos..].find(&closing).map_or(html.len(), |i| pos + i);
                let text = &html[pos..end];
                if name == "title" {
                    meta.insert("title".into(), unescape(text));
                }
                if get("type").eq_ignore_ascii_case("application/ld+json")
                    && let Ok(v) = serde_json::from_str(text)
                {
                    ld(&v, &mut info)
                }
                pos = end;
            }
            _ => (),
        }
    }
    let field = |keys: &[&str]| keys.iter().find_map(|k| meta.get(*k).cloned());
    info.title = field(&["og:title", "title"]);
    // article:author には、名前でなく作者のページの番地が入ることがある。
    info.author = ["article:author", "author"]
        .iter()
        .find_map(|k| meta.get(*k).filter(|s| !s.contains("://")).cloned())
        .or(info.author);
    info.site = field(&["og:site_name"]).and_then(|s| clean(s, 200));
    // og:title がサイトの名前だけで、本当の題は title の側にあるページがある。
    if let (Some(short), Some(long)) = (
        &info.title,
        meta.get("title").and_then(|s| clean(s.clone(), 300)),
    ) && let Some(short) = clean(short.clone(), 300)
        && let Some(real) = long.strip_suffix(short.as_str()).and_then(|s| {
            BREAKS
                .iter()
                .find_map(|b| s.strip_suffix(b))
                .filter(|s| !s.trim().is_empty())
        })
    {
        info.title = Some(real.into());
        info.site.get_or_insert(short);
    }
    if let Some(props) = field(&["bc-page-properties"])
        && let Ok(v) = serde_json::from_str::<Value>(&props)
        && let Some(kind) = v["item_type"].as_str()
    {
        let id = &v["item_id"];
        embed = link::bandcamp_embed(kind, id.as_str().unwrap_or(&id.to_string())).or(embed);
    }
    info.cover = field(&["og:image"]);
    info.length = field(&[
        "og:audio:duration",
        "og:video:duration",
        "music:duration",
        "video:duration",
    ])
    .and_then(|s| s.trim().parse().ok())
    .or(info.length);
    (info, canonical, embed)
}
fn ld(v: &Value, info: &mut Reference) {
    if let Some(items) = v.as_array().or_else(|| v["@graph"].as_array()) {
        for item in items {
            ld(item, info)
        }
    }
    if info.author.is_none() {
        info.author = ["author", "creator", "byArtist"].iter().find_map(|k| {
            let a = &v[*k];
            let a = a.as_array().and_then(|a| a.first()).unwrap_or(a);
            a.as_str().or_else(|| a["name"].as_str()).map(String::from)
        })
    }
    if info.length.is_none()
        && let Some(mut s) = v["duration"]
            .as_str()
            .and_then(|s| s.strip_prefix("PT"))
            .filter(|s| !s.is_empty())
    {
        let mut total = 0.;
        for (unit, scale) in [('H', 3600.), ('M', 60.), ('S', 1.)] {
            if let Some((n, rest)) = s.split_once(unit) {
                let Ok(n) = n.parse::<f64>() else { return };
                total += n * scale;
                s = rest;
            }
        }
        if s.is_empty() {
            info.length = Some(total)
        }
    }
}

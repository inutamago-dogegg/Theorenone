use super::Medium;
use url::{Position, Url};

#[derive(Debug)]
pub struct Invalid;
#[derive(Clone)]
pub struct Link {
    pub site: String,
    pub name: String,
    pub id: String,
    pub url: String,
    pub ref_key: String,
    pub medium: Medium,
    pub embed: Option<String>,
    pub start: Option<f64>,
}
impl Link {
    pub fn embed_at(&self, seconds: f64) -> Option<String> {
        let mut url = self.embed.clone()?;
        let n = seconds as u64;
        if n > 0 {
            match self.site.as_str() {
                "youtube" => url.push_str(&format!("?start={n}")),
                "vimeo" => url.push_str(&format!("#t={n}s")),
                "nicovideo" => url.push_str(&format!("?from={n}")),
                "spotify" => url.push_str(&format!("?t={n}")),
                _ => (),
            }
        }
        Some(url)
    }
}

fn tracking(pair: &str) -> bool {
    let Some((key, _)) = url::form_urlencoded::parse(pair.as_bytes()).next() else {
        return false;
    };
    let key = key.to_ascii_lowercase();
    key.starts_with("utm_")
        || matches!(
            key.as_str(),
            "fbclid"
                | "gclid"
                | "dclid"
                | "msclkid"
                | "yclid"
                | "igshid"
                | "igsh"
                | "mc_cid"
                | "mc_eid"
                | "_ga"
                | "ref_src"
                | "gbraid"
                | "wbraid"
        )
}
fn digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}
fn token(s: &str) -> bool {
    !s.is_empty()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}
fn seconds(mut s: &str) -> Option<f64> {
    if digits(s) {
        return s.parse::<f64>().ok().filter(|n| n.is_finite());
    }
    let mut total: f64 = 0.;
    for (suffix, scale) in [('h', 3600.), ('m', 60.), ('s', 1.)] {
        if let Some((n, rest)) = s.split_once(suffix) {
            if !digits(n) {
                return None;
            }
            total += n.parse::<f64>().ok()? * scale;
            s = rest;
            if s.is_empty() {
                return total.is_finite().then_some(total);
            }
        }
    }
    None
}

pub fn read(input: &str) -> Result<Link, Invalid> {
    let input = input.trim();
    let (_, rest) = input.split_once("://").ok_or(Invalid)?;
    if rest.starts_with(['/', '?', '#', '\\']) {
        return Err(Invalid);
    }
    let mut u = Url::parse(input).map_err(|_| Invalid)?;
    if !matches!(u.scheme(), "http" | "https") || !u.has_host() {
        return Err(Invalid);
    }
    u.set_password(None).map_err(|_| Invalid)?;
    u.set_username("").map_err(|_| Invalid)?;
    if let Some(query) = u.query() {
        let kept = query
            .split('&')
            .filter(|p| !tracking(p))
            .collect::<Vec<_>>();
        let clean = kept.join("&");
        u.set_query((!kept.is_empty()).then_some(clean.as_str()));
    }
    let fragment = u.fragment().unwrap_or_default().to_owned();
    if !fragment.starts_with(['/', '!']) {
        u.set_fragment(None)
    }
    let host = u.host_str().ok_or(Invalid)?;
    let host = host.strip_prefix("www.").unwrap_or(host);
    let arg = |key: &str| {
        u.query_pairs()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.into_owned())
    };
    let start = ["t", "start"]
        .into_iter()
        .find_map(|k| seconds(&arg(k)?))
        .or_else(|| seconds(fragment.strip_prefix("t=")?.split('&').next()?));
    let path = u.path().trim_matches('/').split('/').collect::<Vec<_>>();
    let p = path.as_slice();
    let known = |site: &str, name: &str, id: &str, url: String, medium, embed| Link {
        site: site.into(),
        name: name.into(),
        id: id.into(),
        url,
        ref_key: format!("{site}:{id}"),
        medium,
        embed,
        start,
    };
    use Medium::{Audio, Page, Song, Video};
    match host {
        "youtube.com"
        | "m.youtube.com"
        | "music.youtube.com"
        | "youtube-nocookie.com"
        | "youtu.be" => {
            let id = match (host, p) {
                ("youtu.be", [id]) | (_, ["shorts" | "embed" | "live", id]) => Some(id.to_string()),
                (_, ["watch"]) => arg("v"),
                _ => None,
            };
            if let Some(id) = id.filter(|s| s.len() == 11 && token(s)) {
                return Ok(known(
                    "youtube",
                    "YouTube",
                    &id,
                    format!("https://www.youtube.com/watch?v={id}"),
                    if host == "music.youtube.com" {
                        Song
                    } else {
                        Video
                    },
                    Some(format!("https://www.youtube.com/embed/{id}")),
                ));
            }
        }
        "vimeo.com" | "player.vimeo.com" => {
            let (id, hash) = match p {
                ["video", id] | [id] => (*id, arg("h")),
                [id, h] => (*id, Some(h.to_string())),
                _ => ("", None),
            };
            if digits(id) {
                let mut url = format!("https://vimeo.com/{id}");
                let mut embed = format!("https://player.vimeo.com/video/{id}");
                if let Some(h) = hash.filter(|s| token(s)) {
                    url.push_str(&format!("/{h}"));
                    embed.push_str(&format!("?h={h}"))
                }
                return Ok(known("vimeo", "Vimeo", id, url, Video, Some(embed)));
            }
        }
        "nicovideo.jp" | "sp.nicovideo.jp" | "nico.ms" => {
            let id = match (host, p) {
                ("nico.ms", [id]) | (_, ["watch", id]) => *id,
                _ => "",
            };
            if digits(id.trim_start_matches(|c: char| c.is_ascii_alphabetic())) {
                let mut link = known(
                    "nicovideo",
                    "ニコニコ動画",
                    id,
                    format!("https://www.nicovideo.jp/watch/{id}"),
                    Video,
                    Some(format!("https://embed.nicovideo.jp/watch/{id}")),
                );
                link.start = start.or_else(|| seconds(&arg("from")?));
                return Ok(link);
            }
        }
        "soundcloud.com" | "m.soundcloud.com" => {
            if matches!(p, [_, _] | [_, "sets", _])
                && p.iter().all(|s| !s.is_empty())
                && !matches!(p[0], "discover" | "search" | "you" | "charts" | "stream")
            {
                let id = p.join("/");
                let url = format!("https://soundcloud.com/{id}");
                let mut embed = Url::parse("https://w.soundcloud.com").unwrap();
                embed.set_path("/player/");
                embed.query_pairs_mut().append_pair("url", &url);
                return Ok(known(
                    "soundcloud",
                    "SoundCloud",
                    &id,
                    url,
                    Song,
                    Some(embed.into()),
                ));
            }
        }
        "open.spotify.com" => {
            let p = match p {
                [lang, rest @ ..] if lang.starts_with("intl-") => rest,
                _ => p,
            };
            if let [
                kind @ ("track" | "album" | "playlist" | "episode" | "show" | "artist"),
                id,
            ] = p
                && token(id)
            {
                let mut link = known(
                    "spotify",
                    "Spotify",
                    id,
                    format!("https://open.spotify.com/{kind}/{id}"),
                    if matches!(*kind, "episode" | "show") {
                        Audio
                    } else {
                        Song
                    },
                    Some(format!("https://open.spotify.com/embed/{kind}/{id}")),
                );
                link.ref_key = format!("spotify:{kind}:{id}");
                return Ok(link);
            }
        }
        "music.apple.com" => {
            if let [
                country,
                kind @ ("album" | "song" | "playlist" | "artist" | "music-video"),
                ..,
                id,
            ] = p
                && token(id)
                && token(country)
            {
                let track = arg("i").filter(|s| *kind == "album" && digits(s));
                let mut url = u.clone();
                url.set_query(track.as_ref().map(|i| format!("i={i}")).as_deref());
                let kind = if track.is_some() { "song" } else { *kind };
                let id = track.as_deref().unwrap_or(id);
                let mut link = known(
                    "apple",
                    "Apple Music",
                    id,
                    url.to_string(),
                    if kind == "music-video" { Video } else { Song },
                    Some(format!(
                        "https://embed.music.apple.com{}",
                        &url[Position::BeforePath..]
                    )),
                );
                link.ref_key = format!("apple:{kind}:{id}");
                return Ok(link);
            }
        }
        _ => {
            if let Some(artist) = host.strip_suffix(".bandcamp.com")
                && token(artist)
                && let [kind @ ("album" | "track"), slug] = p
                && !slug.is_empty()
            {
                let mut url = u.clone();
                url.set_query(None);
                return Ok(known(
                    "bandcamp",
                    "Bandcamp",
                    &format!("{artist}/{kind}/{slug}"),
                    url.into(),
                    Song,
                    None,
                ));
            }
        }
    }
    let authority = &u[Position::BeforeHost..Position::AfterPort];
    let authority = authority.strip_prefix("www.").unwrap_or(authority);
    let key = format!(
        "https://{authority}{}{}",
        u.path().trim_end_matches('/'),
        &u[Position::AfterPath..]
    );
    Ok(Link {
        site: "page".into(),
        name: host.into(),
        id: key.clone(),
        url: u.into(),
        ref_key: key,
        medium: Page,
        embed: None,
        start,
    })
}

pub fn bandcamp_embed(kind: &str, number: &str) -> Option<String> {
    (matches!(kind, "track" | "album") && digits(number)).then(|| {
        format!("https://bandcamp.com/EmbeddedPlayer/{kind}={number}/size=large/transparent=true/")
    })
}

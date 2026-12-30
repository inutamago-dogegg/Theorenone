//! 登録の要らない公開の検索。曲、漫画、アニメ。絵と動画は `wide`。
use super::{Candidate, Job, Medium, Reference, link, net::Net, page::candidate};
use serde_json::{Value, json};
use std::{collections::HashSet, sync::Mutex, thread, time::Duration};
use url::Url;
#[cfg(test)]
#[path = "web_tests.rs"]
pub(super) mod tests;

/// 入れた言葉、直した言葉と、欲しい種類の順。種類が空なら全部を探す。
#[derive(Default, Clone)]
pub struct Words {
    pub original: String,
    pub ja: Option<String>,
    pub en: Option<String>,
    pub media: Vec<Medium>,
}

/// 公開の検索を並行して行い、届いた順に重なりを除いて渡す。
pub fn web(words: Words, count: usize) -> Job<Candidate> {
    search(Net::new(Duration::from_secs(4)), words, count)
}

#[derive(Clone, Copy)]
enum Source {
    Music,
    Media,
}
fn search(net: Net, words: Words, count: usize) -> Job<Candidate> {
    Job::start(move |out| {
        let ja = words
            .ja
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(words.original.trim());
        let en = words.en.as_deref().map(str::trim).filter(|s| !s.is_empty());
        if count == 0 || (ja.is_empty() && en.is_none()) {
            return;
        }
        let wanted = |m| words.media.is_empty() || words.media.contains(&m);
        let mut requests = Vec::new();
        if wanted(Medium::Song) {
            for (country, term) in [("JP", Some(ja)), ("US", en)] {
                let Some(term) = term.filter(|s| !s.is_empty()) else {
                    continue;
                };
                let mut url = Url::parse("https://itunes.apple.com/search").unwrap();
                url.query_pairs_mut()
                    .append_pair("country", country)
                    .append_pair("term", term)
                    .append_pair("entity", "song")
                    .append_pair("limit", "50");
                requests.push((Source::Music, url, None));
            }
        }
        if wanted(Medium::Comic) || wanted(Medium::Video) {
            let kind = match (wanted(Medium::Comic), wanted(Medium::Video)) {
                (true, false) => Some("MANGA"),
                (false, true) => Some("ANIME"),
                _ => None,
            };
            let body = json!({
                "query":"query($text:String!,$kind:MediaType,$n:Int!){Page(page:1,perPage:$n){media(search:$text,type:$kind,isAdult:false){type siteUrl title{native romaji english} coverImage{medium} duration staff(perPage:1){nodes{name{native full}}}}}}",
                "variables":{"text":if ja.is_empty(){en.unwrap_or_default()}else{ja},"kind":kind,"n":count.min(50)}
            });
            requests.push((
                Source::Media,
                Url::parse("https://graphql.anilist.co").unwrap(),
                Some(body.to_string()),
            ));
        }
        let asked: Vec<_> = [Some(words.original.as_str()), Some(ja), en]
            .into_iter()
            .flatten()
            .collect();
        let seen = Mutex::new(HashSet::new());
        let authors = Mutex::new(HashSet::new());
        thread::scope(|scope| {
            for (source, url, body) in requests {
                let (out, seen, asked, authors) = (&out, &seen, &asked, &authors);
                scope.spawn(move || {
                    let stopped = || out.cancelled() || seen.lock().unwrap().len() >= count;
                    let Ok(reply) = net.read(url, body.as_deref(), None, 2 * 1024 * 1024, &stopped)
                    else {
                        return;
                    };
                    let Ok(value) = serde_json::from_slice::<Value>(&reply.bytes) else {
                        return;
                    };
                    let rows = match source {
                        Source::Media => &value["data"]["Page"]["media"],
                        _ => &value["results"],
                    };
                    for row in rows.as_array().into_iter().flatten() {
                        if stopped() {
                            break;
                        }
                        let Some(item) = convert(source, row) else {
                            continue;
                        };
                        if matches!(source, Source::Music) && !named(asked, &item.reference) {
                            continue;
                        }
                        if !wanted(item.link.medium) {
                            continue;
                        }
                        // 同じ人の同じ題の盤違いで、並びが埋まらないようにする。
                        if matches!(source, Source::Music)
                            && let Some(author) = &item.reference.author
                            && !authors.lock().unwrap().insert(author.to_lowercase())
                        {
                            continue;
                        }
                        let mut keys = seen.lock().unwrap();
                        if keys.len() >= count {
                            break;
                        }
                        if keys.insert(item.link.ref_key.clone()) && !out.send(item) {
                            break;
                        }
                    }
                });
            }
        });
    })
}

/// 曲を一つの言葉で探す。関係のない物も混じるので、選んでから見せる。
#[cfg(feature = "assist")]
pub(super) fn songs(
    net: Net,
    country: &str,
    term: &str,
    count: usize,
    cancelled: &dyn Fn() -> bool,
) -> Vec<Candidate> {
    let mut url = Url::parse("https://itunes.apple.com/search").unwrap();
    url.query_pairs_mut()
        .append_pair("country", country)
        .append_pair("term", term)
        .append_pair("entity", "song")
        .append_pair("limit", &count.to_string());
    let value = net
        .read(url, None, None, 2 * 1024 * 1024, cancelled)
        .ok()
        .and_then(|r| serde_json::from_slice::<Value>(&r.bytes).ok())
        .unwrap_or_default();
    let rows = value["results"].as_array();
    rows.into_iter()
        .flatten()
        .filter_map(|v| convert(Source::Music, v))
        .collect()
}

/// 漫画かアニメを、題でなくAniListのタグで探す。多くのタグに強く当たる物から渡す。
pub fn tagged(tags: Vec<String>, medium: Medium, count: usize) -> Job<Candidate> {
    by_tags(Net::new(Duration::from_secs(4)), tags, medium, count)
}
fn by_tags(net: Net, tags: Vec<String>, medium: Medium, count: usize) -> Job<Candidate> {
    Job::start(move |out| {
        if tags.is_empty() {
            return;
        }
        let body = json!({
            "query":"query($tags:[String],$kind:MediaType){Page(page:1,perPage:50){media(tag_in:$tags,type:$kind,isAdult:false,minimumTagRank:50,sort:[POPULARITY_DESC]){type siteUrl title{native romaji english} coverImage{medium} duration staff(perPage:1){nodes{name{native full}}} tags{name rank}}}}",
            "variables":{"tags":tags,"kind":if medium == Medium::Comic {"MANGA"} else {"ANIME"}}
        });
        let Some(value) = net
            .read(
                Url::parse("https://graphql.anilist.co").unwrap(),
                Some(&body.to_string()),
                None,
                2 * 1024 * 1024,
                &|| out.cancelled(),
            )
            .ok()
            .and_then(|r| serde_json::from_slice::<Value>(&r.bytes).ok())
        else {
            return;
        };
        let mut rows: Vec<_> = value["data"]["Page"]["media"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|row| {
                let ranks = row["tags"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|t| {
                        let name = t["name"].as_str()?;
                        let rank = t["rank"].as_u64().filter(|r| *r >= 50)?;
                        tags.iter()
                            .any(|tag| tag.eq_ignore_ascii_case(name))
                            .then_some(rank)
                    });
                (ranks.fold((0, 0), |(n, sum), r| (n + 1, sum + r)), row)
            })
            .collect();
        // 並べ替えても、同じ強さなら知られた順のまま。
        rows.sort_by_key(|(strength, _)| std::cmp::Reverse(*strength));
        let best = rows.first().map_or(0, |r| r.0.0);
        for item in rows
            .into_iter()
            .filter(|(s, _)| s.0 > 0 && s.0 + 1 >= best)
            .filter_map(|(_, row)| convert(Source::Media, row))
            .take(count)
        {
            if !out.send(item) {
                break;
            }
        }
    })
}

/// 曲の検索は、雰囲気の言葉にも関係のない人気の曲を返す。題か作者を言い当てた物だけを通す。
fn named(asked: &[&str], found: &Reference) -> bool {
    let plain = |s: &str| {
        s.chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect::<String>()
    };
    let title = plain(found.title.as_deref().unwrap_or_default());
    let all = title.clone() + &plain(found.author.as_deref().unwrap_or_default());
    asked.iter().any(|words| {
        let whole = plain(words);
        let mut parts = words
            .split_whitespace()
            .map(plain)
            .filter(|p| !p.is_empty())
            .peekable();
        (parts.peek().is_some() && parts.all(|p| all.contains(&p)))
            // 「懐かしい夏の終わり」に「夏の終わり」。短い一語の一致は偶然とみなす。
            || (title.chars().count() * 2 > whole.chars().count() && whole.contains(&title))
    })
}

fn convert(source: Source, v: &Value) -> Option<Candidate> {
    let (url, medium, title, author, cover, length, site) = match source {
        Source::Music => (
            v["trackViewUrl"].as_str()?,
            Medium::Song,
            v["trackName"].as_str()?,
            v["artistName"].as_str(),
            v["artworkUrl100"].as_str(),
            v["trackTimeMillis"].as_f64().map(|n| n / 1000.),
            Some("Apple Music"),
        ),
        Source::Media => {
            let medium = match v["type"].as_str()? {
                "MANGA" => Medium::Comic,
                "ANIME" => Medium::Video,
                _ => return None,
            };
            let title = ["native", "romaji", "english"]
                .iter()
                .find_map(|k| v["title"][*k].as_str().filter(|s| !s.trim().is_empty()))?;
            let author = &v["staff"]["nodes"][0]["name"];
            (
                v["siteUrl"].as_str()?,
                medium,
                title,
                author["native"]
                    .as_str()
                    .or_else(|| author["full"].as_str()),
                v["coverImage"]["medium"].as_str(),
                v["duration"].as_f64().map(|n| n * 60.),
                Some("AniList"),
            )
        }
    };
    if title.trim().is_empty() {
        return None;
    }
    let mut link = link::read(url).ok()?;
    link.medium = medium;
    Some(candidate(
        link,
        Reference {
            title: Some(title.into()),
            author: author.map(String::from),
            site: site.map(String::from),
            cover: cover.map(String::from),
            length,
            ..Reference::default()
        },
    ))
}

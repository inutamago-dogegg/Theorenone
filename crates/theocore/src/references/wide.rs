//! 絵と動画を、鍵の要らない公開の検索から広く集める。
use super::{
    Candidate, Job, Medium, Reference, link,
    net::Net,
    page::{candidate, unescape},
    words::Terms,
};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use url::Url;
#[cfg(test)]
#[path = "wide_tests.rs"]
pub(super) mod tests;

/// 探す口。ここから一行外せば、その口へは尋ねない。
/// ニコニコ動画の検索は、営利の利用ができない。売る形にする時は外す。
const SOURCES: [Source; 5] = [
    Source::Cleveland,
    Source::Metropolitan,
    Source::Commons,
    Source::Niconico,
    Source::Sepia,
];
#[allow(dead_code)] // SOURCESから外しても組み立てられるようにする。
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum Source {
    /// 登録なしの検索は一日に10回まで。`many` から一度だけ使う。
    Openverse,
    Cleveland,
    Metropolitan,
    Commons,
    Niconico,
    Sepia,
}
impl Source {
    fn medium(self) -> Medium {
        match self {
            Self::Niconico | Self::Sepia => Medium::Video,
            _ => Medium::Picture,
        }
    }
    /// 日本語で探せない所には英語だけを使い、無ければ尋ねない。
    pub(super) fn address(self, ja: &str, en: Option<&str>, limit: &str) -> Option<Url> {
        let pictures;
        let (key, text, address, pairs) = match self {
            Self::Openverse => (
                "q",
                en?,
                "https://api.openverse.org/v1/images/",
                vec![("page_size", limit)],
            ),
            Self::Cleveland => (
                "q",
                en?,
                "https://openaccess-api.clevelandart.org/api/artworks/",
                vec![
                    ("has_image", "1"),
                    ("limit", limit),
                    ("fields", "title,creators,url,images"),
                ],
            ),
            Self::Metropolitan => (
                "q",
                en?,
                "https://collectionapi.metmuseum.org/public/collection/v1.1/search",
                vec![("hasImages", "true"), ("limit", limit)],
            ),
            Self::Commons => {
                pictures = format!("{} filetype:bitmap", en.unwrap_or(ja));
                (
                    "gsrsearch",
                    pictures.as_str(),
                    "https://commons.wikimedia.org/w/api.php",
                    vec![
                        ("action", "query"),
                        ("format", "json"),
                        ("formatversion", "2"),
                        ("generator", "search"),
                        ("gsrnamespace", "6"),
                        ("gsrlimit", limit),
                        ("prop", "imageinfo"),
                        ("iiprop", "url|size|mime|extmetadata"),
                        ("iiextmetadatafilter", "ObjectName|Artist"),
                        ("iiurlwidth", "250"),
                    ],
                )
            }
            Self::Niconico => (
                "q",
                ja,
                "https://snapshot.search.nicovideo.jp/api/v2/snapshot/video/contents/search",
                vec![
                    ("targets", "title,tags"),
                    ("fields", "contentId,title,thumbnailUrl,lengthSeconds"),
                    ("_sort", "-viewCounter"),
                    ("_limit", limit),
                    ("_context", "references"),
                ],
            ),
            Self::Sepia => (
                "search",
                en.unwrap_or(ja),
                "https://sepiasearch.org/api/v1/search/videos",
                vec![("count", limit), ("nsfw", "false")],
            ),
        };
        if text.is_empty() {
            return None;
        }
        let mut url = Url::parse(address).unwrap();
        url.query_pairs_mut()
            .append_pair(key, text)
            .extend_pairs(pairs);
        Some(url)
    }
}

/// 頼みの語を全部入れて尋ね、足りない時だけ語を減らして尋ね足す。口ごとに決める。
/// 全部の語が題にある物は届いた順に渡し、残りは合う語の多い順に最後へ渡す。
/// 同じ数なら、頼みの中心になりやすい後ろの語に合う物を先にする(「夕暮れの市場」なら市場)。
/// 題に頼みの語が無い物は出さない。読めない言葉の題は、口が合うとした順で最後に残す。
pub fn wide(terms: Terms, each: usize) -> Job<Candidate> {
    broad(Net::new(Duration::from_secs(8)), terms, each)
}
struct Row {
    item: Candidate,
    hits: Option<(usize, usize)>,
    at: usize,
}
fn broad(net: Net, terms: Terms, each: usize) -> Job<Candidate> {
    Job::start(move |out| {
        let sources: Vec<_> = SOURCES
            .into_iter()
            .filter(|s| terms.media.is_empty() || terms.media.contains(&s.medium()))
            .collect();
        let all = terms.count();
        if each == 0 || all == 0 {
            return;
        }
        let limit = each.min(50).to_string();
        let seen = Mutex::new(HashSet::new());
        let sent = Mutex::new(HashMap::new());
        let failed = Mutex::new(HashSet::new());
        let held = Mutex::new(Vec::new());
        let send = |source: Source, item| {
            let mut sent = sent.lock().unwrap();
            let count = sent.entry(source).or_insert(0);
            if *count < each && out.send(item) {
                *count += 1
            }
        };
        let round = |sources: &[Source], queries: Vec<(String, Option<String>)>| {
            // 遅い口を待って、ほかの口の物を止めない。
            let net = net.within(Duration::from_secs(3));
            thread::scope(|scope| {
                for &source in sources {
                    if failed.lock().unwrap().contains(&source) {
                        continue;
                    }
                    for (ja, en) in &queries {
                        let Some(url) = source.address(ja, en.as_deref(), &limit) else {
                            continue;
                        };
                        let (out, terms, seen, failed, held, send) =
                            (&out, &terms, &seen, &failed, &held, &send);
                        scope.spawn(move || {
                            let got = fetch(
                                net,
                                source,
                                url,
                                each,
                                &|| out.cancelled(),
                                &|at, item: Candidate| {
                                    if !seen.lock().unwrap().insert(item.link.ref_key.clone()) {
                                        return;
                                    }
                                    let title = item.reference.title.clone().unwrap_or_default();
                                    let author =
                                        item.reference.author.as_deref().filter(|_| terms.author);
                                    let hits =
                                        terms.hits(&(title + " " + author.unwrap_or_default()));
                                    if hits.is_some_and(|h| h.0 == all) {
                                        send(source, item)
                                    } else if hits.is_none_or(|h| h.0 > 0) {
                                        held.lock().unwrap().push((source, Row { item, hits, at }))
                                    }
                                },
                            );
                            if got.is_none() {
                                failed.lock().unwrap().insert(source);
                            }
                        });
                    }
                }
            })
        };
        // 全部の語に合う物が半分に届かない口にだけ、語を一つずつ減らして尋ね足す。
        let mut asking = sources;
        for size in (1..=all).rev() {
            round(&asking, terms.parts(size));
            let (sent, held) = (sent.lock().unwrap(), held.lock().unwrap());
            asking.retain(|source| {
                let kept = |(from, row): &&(Source, Row)| {
                    from == source && row.hits.is_some_and(|h| h.0 >= size)
                };
                let got = sent.get(source).copied().unwrap_or(0) + held.iter().filter(kept).count();
                got * 2 < each
            });
            if asking.is_empty() || out.cancelled() {
                break;
            }
        }
        let mut held = std::mem::take(&mut *held.lock().unwrap());
        held.sort_by_key(|(_, r)| (std::cmp::Reverse(r.hits), r.at));
        for (source, row) in held {
            send(source, row.item)
        }
    })
}
/// 同じ言葉をもう一度尋ねて回数を使わないよう、読めた返事を一時間覚える。メモリーの中だけで、16MBまで。
type Reply = (String, Instant, Arc<Vec<u8>>);
static REPLIES: Mutex<VecDeque<Reply>> = Mutex::new(VecDeque::new());
fn known(key: &str) -> Option<Arc<Vec<u8>>> {
    let mut kept = REPLIES.lock().unwrap();
    kept.retain(|r| r.1.elapsed() < Duration::from_secs(3600));
    kept.iter().find(|r| r.0 == key).map(|r| r.2.clone())
}
fn remember(key: String, bytes: Vec<u8>) {
    let mut kept = REPLIES.lock().unwrap();
    kept.retain(|r| r.0 != key);
    kept.push_back((key, Instant::now(), Arc::new(bytes)));
    while kept.iter().map(|r| r.2.len()).sum::<usize>() > 16 << 20 {
        kept.pop_front();
    }
}

/// 断られた時と、返事が読めない時は `None`。
pub(super) fn fetch(
    net: Net,
    source: Source,
    url: Url,
    each: usize,
    cancelled: &(dyn Fn() -> bool + Sync),
    found: &(dyn Fn(usize, Candidate) + Sync),
) -> Option<()> {
    let read = |url: Url| {
        #[cfg(not(test))]
        let key = url.to_string();
        #[cfg(test)]
        let key = format!("{:?} {url}", net.local);
        if let Some(bytes) = known(&key) {
            return serde_json::from_slice::<Value>(&bytes).ok();
        }
        let reply = net
            .read(url, None, None, 2 * 1024 * 1024, &|| cancelled())
            .ok()?;
        let value = serde_json::from_slice::<Value>(&reply.bytes).ok()?;
        if value["error"].is_object() {
            return None;
        }
        remember(key, reply.bytes);
        Some(value)
    };
    let value = read(url)?;
    let rows = match source {
        Source::Metropolitan => &value["objectIDs"],
        Source::Commons => &value["query"]["pages"],
        Source::Openverse => &value["results"],
        _ => &value["data"],
    };
    let mut rows: Vec<_> = rows.as_array().into_iter().flatten().collect();
    if source == Source::Commons {
        rows.sort_by_key(|r| r["index"].as_u64());
    }
    rows.truncate(each);
    let pass = |at, row: &Value| {
        if let Some(item) = convert(source, row) {
            found(at, item)
        }
    };
    if source != Source::Metropolitan {
        rows.iter().enumerate().for_each(|(at, row)| pass(at, row));
        return Some(());
    }
    // 番号だけが返るので、中身は一件ずつ読む。
    let ids: Vec<_> = rows
        .iter()
        .filter_map(|id| id.as_u64())
        .enumerate()
        .collect();
    for some in ids.chunks(8) {
        thread::scope(|scope| {
            for &(at, id) in some {
                let (read, pass) = (&read, &pass);
                scope.spawn(move || {
                    let url = format!(
                        "https://collectionapi.metmuseum.org/public/collection/v1/objects/{id}"
                    );
                    if let Some(row) = read(Url::parse(&url).unwrap()) {
                        pass(at, &row)
                    }
                });
            }
        });
    }
    Some(())
}

/// 返事の題や作者に混じるHTMLの札と文字の書き方をほどく。
fn words_of(html: &str) -> String {
    let mut text = String::new();
    let mut tag = false;
    for c in html.chars() {
        match c {
            '<' => tag = true,
            '>' if tag => {
                tag = false;
                text.push(' ')
            }
            c if !tag => text.push(c),
            _ => (),
        }
    }
    unescape(&text)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// 絵そのものの番地。印刷用のTIFFなど、開けない形や重すぎる物は、サイトが作る幅1920の絵にする。
fn original(source: Source, v: &Value) -> Option<String> {
    let url = match source {
        Source::Openverse => &v["url"],
        Source::Cleveland => &v["images"]["print"]["url"],
        Source::Metropolitan => &v["primaryImage"],
        Source::Commons => {
            let info = &v["imageinfo"][0];
            let plain = matches!(
                info["mime"].as_str()?,
                "image/jpeg" | "image/png" | "image/gif" | "image/webp"
            );
            if !plain || info["size"].as_u64()? > 32 << 20 {
                let (start, name) = info["thumburl"].as_str()?.rsplit_once('/')?;
                return (info["width"].as_u64()? > 1920 && name.contains("250px-"))
                    .then(|| format!("{start}/{}", name.replacen("250px-", "1920px-", 1)));
            }
            &info["url"]
        }
        Source::Niconico | Source::Sepia => return None,
    };
    url.as_str().filter(|s| !s.is_empty()).map(String::from)
}

fn convert(source: Source, v: &Value) -> Option<Candidate> {
    let made;
    let picture;
    let (url, medium, title, author, cover, length, site) = match source {
        Source::Openverse => {
            let url = v["foreign_landing_url"].as_str()?;
            made = format!("{} (Openverse)", link::read(url).ok()?.name);
            (
                url,
                Medium::Picture,
                v["title"].as_str()?,
                v["creator"].as_str().filter(|s| !s.is_empty()),
                Some(v["thumbnail"].as_str()?),
                None,
                Some(made.as_str()),
            )
        }
        Source::Cleveland => (
            v["url"].as_str()?,
            Medium::Picture,
            v["title"].as_str()?,
            v["creators"][0]["description"].as_str(),
            Some(v["images"]["web"]["url"].as_str()?),
            None,
            Some("Cleveland Museum of Art"),
        ),
        Source::Metropolitan => (
            v["objectURL"].as_str()?,
            Medium::Picture,
            v["title"].as_str()?,
            v["artistDisplayName"].as_str().filter(|s| !s.is_empty()),
            Some(v["primaryImageSmall"].as_str().filter(|s| !s.is_empty())?),
            None,
            Some("The Met"),
        ),
        Source::Commons => {
            let info = &v["imageinfo"][0];
            let named = |key: &str| info["extmetadata"][key]["value"].as_str();
            made = words_of(named("Artist").unwrap_or_default());
            picture = words_of(
                named("ObjectName")
                    .or_else(|| v["title"].as_str()?.strip_prefix("File:"))
                    .unwrap_or_default(),
            );
            (
                info["descriptionurl"].as_str()?,
                Medium::Picture,
                picture.as_str(),
                Some(made.as_str()).filter(|s| !s.is_empty()),
                Some(info["thumburl"].as_str()?),
                None,
                Some("Wikimedia Commons"),
            )
        }
        Source::Niconico => {
            made = format!(
                "https://www.nicovideo.jp/watch/{}",
                v["contentId"].as_str()?
            );
            picture = unescape(v["title"].as_str()?);
            (
                made.as_str(),
                Medium::Video,
                picture.as_str(),
                None,
                v["thumbnailUrl"].as_str(),
                v["lengthSeconds"].as_f64(),
                Some("ニコニコ動画"),
            )
        }
        Source::Sepia => (
            v["url"].as_str()?,
            Medium::Video,
            v["name"].as_str()?,
            v["account"]["displayName"].as_str(),
            v["thumbnailUrl"].as_str(),
            v["duration"].as_f64(),
            Some("PeerTube"),
        ),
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
            picture: original(source, v),
            length,
            ..Reference::default()
        },
    ))
}

use super::{
    Body, Found, Kept, Moment, Reference,
    keep::{Older, keep_older},
};
use crate::{
    abreast::abreast,
    shelf::{self, At, Error, Progress, Shelf},
};
use serde_json::Value;
use std::{collections::HashMap, path::Path, time::SystemTime};

#[derive(Clone, Debug)]
pub struct Hit {
    pub id: String,
    pub reference: Reference,
}
struct Entry {
    hidden: bool,
    stamp: (SystemTime, u64),
    created: u64,
    key: Option<String>,
    text: Text,
    hit: Hit,
}
pub struct Own {
    shelf: Shelf,
    entries: HashMap<String, Entry>,
    loaded: bool,
    #[cfg(test)]
    pub(super) reads: usize,
}
impl Own {
    pub fn open(shelf: Shelf) -> Self {
        Self {
            shelf,
            entries: HashMap::new(),
            loaded: false,
            #[cfg(test)]
            reads: 0,
        }
    }
    /// 読めなかった件数を返す。隠した物は検索に出さず、残し直す時のために覚える。
    pub fn refresh(&mut self) -> Result<usize, Error> {
        let paths = self.shelf.entries()?;
        let mut next = HashMap::with_capacity(paths.len());
        let mut bad = 0;
        let mut changed = Vec::new();
        // 変わっていない件を確かめるだけでも、時間のほとんどは待ちなので並べる。
        let stamps = abreast(&paths, |(_, _, path)| stamp(path));
        for ((id, hidden, path), stamp) in paths.into_iter().zip(stamps) {
            let Ok(stamp) = stamp else {
                bad += usize::from(!hidden);
                continue;
            };
            if let Some(mut entry) = self.entries.remove(&id)
                && entry.stamp == stamp
            {
                entry.hidden = hidden;
                next.insert(id, entry);
            } else {
                changed.push((id, hidden, path, stamp))
            }
        }
        #[cfg(test)]
        {
            self.reads = changed.len();
        }
        let read = abreast(&changed, |(id, hidden, path, stamp)| {
            read(id, *hidden, path, *stamp)
        });
        for (entry, (_, hidden, ..)) in read.into_iter().zip(&changed) {
            if let Some(e) = entry {
                next.insert(e.hit.id.clone(), e);
            } else {
                bad += usize::from(!hidden)
            }
        }
        self.entries = next;
        self.loaded = true;
        Ok(bad)
    }
    /// `keep` と同じ。読んである棚から前の一件を見分けるので、全件を読み直さない。
    ///
    /// 最後の `refresh` の後にほかのツールが別の番号で写した物は見分けない。
    pub fn keep(
        &mut self,
        r: &Reference,
        body: Body<'_>,
        progress: Progress<'_>,
    ) -> Result<Kept, Error> {
        let known = |key: &str| {
            let same = |e: &&Entry| e.key.as_deref() == Some(key);
            let id = |e: &Entry| e.hit.id.clone();
            self.entries.values().find(same).map(id)
        };
        let older = if self.loaded {
            Older::Known(&known)
        } else {
            Older::Scan
        };
        let kept = keep_older(&self.shelf, r, body, progress, older)?;
        let path = self.shelf.dir.join(&kept.id);
        if let Ok(stamp) = stamp(&path)
            && let Some(entry) = read(&kept.id, false, &path, stamp)
        {
            self.entries.insert(kept.id.clone(), entry);
        }
        Ok(kept)
    }
    /// 同じ物を残してあれば、その一件を返す。
    pub fn kept(&self, ref_key: &str) -> Option<&Hit> {
        self.entries
            .values()
            .find(|e| !e.hidden && e.key.as_deref() == Some(ref_key))
            .map(|e| &e.hit)
    }
    pub fn search(&self, words: &str, limit: usize) -> Vec<Hit> {
        let query = Query::new(words);
        let mut found = Vec::new();
        for e in self.entries.values().filter(|e| !e.hidden) {
            if let Some(rank) = query.rank(&e.text) {
                found.push(((rank, std::cmp::Reverse(e.created), &e.hit.id), &e.hit));
            }
        }
        found.sort_unstable_by_key(|p| p.0);
        found
            .into_iter()
            .take(limit)
            .map(|(_, hit)| hit.clone())
            .collect()
    }
}

fn stamp(path: &Path) -> Result<(SystemTime, u64), Error> {
    shelf::safe(path)?;
    let file = path.join("clip.json");
    let meta = file.symlink_metadata().at(&file)?;
    shelf::check(meta.is_file())?;
    Ok((meta.modified().at(&file)?, meta.len()))
}
fn read(id: &str, hidden: bool, path: &Path, stamp: (SystemTime, u64)) -> Option<Entry> {
    let v = shelf::entry_info(path, id, true).ok()?;
    let reference = reference(&v);
    let text = Text::new(&reference);
    let created = v["created"]
        .as_u64()
        .or_else(|| v["created"].as_str()?.parse().ok())
        .unwrap_or_else(|| {
            stamp
                .0
                .duration_since(SystemTime::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64
        });
    Some(Entry {
        hidden,
        stamp,
        created,
        key: v["refKey"].as_str().map(str::to_owned),
        text,
        hit: Hit {
            id: id.into(),
            reference,
        },
    })
}

fn reference(v: &Value) -> Reference {
    let string = |x: &Value| x.as_str().map(str::to_owned);
    Reference {
        url: string(&v["url"]),
        medium: v["medium"].as_str().and_then(|s| s.parse().ok()),
        title: string(&v["title"]).or_else(|| string(&v["snapshot"]["work"]["title"])),
        author: string(&v["author"]),
        site: string(&v["site"]),
        cover: string(&v["cover"]),
        picture: None,
        length: v["length"].as_f64(),
        memo: string(&v["memo"]),
        tags: v["tags"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(string)
            .collect(),
        moments: v["moments"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|m| {
                Some(Moment {
                    at: m["at"].as_f64()?,
                    end: m["end"].as_f64(),
                    words: string(&m["words"]),
                })
            })
            .collect(),
        found: v.get("found").map(|f| Found {
            words: string(&f["words"]).or_else(|| string(f)),
            near: string(&f["near"]),
        }),
    }
}

// 半角の濁点も前の一文字と合わせる。「カ」で「ガ」を拾わない。
/// 探す言葉と題を、同じ形にそろえる。
pub fn normalize(s: &str) -> String {
    fold(s, true)
}

fn fold(s: &str, kana: bool) -> String {
    const KANA: &str = "。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゙゚";
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        let c = match c {
            '！'..='～' => char::from_u32(c as u32 - 0xfee0).unwrap(),
            '｡'..='ﾟ' => KANA.chars().nth(c as usize - 0xff61).unwrap(),
            'ぁ'..='ゖ' if kana => char::from_u32(c as u32 + 0x60).unwrap(),
            '゛' => '\u{3099}',
            '゜' => '\u{309a}',
            _ => c,
        };
        if matches!(c, '\u{3099}' | '\u{309a}')
            && let Some(prev) = out.pop()
        {
            let joined = match c {
                '\u{3099}' if prev == 'ウ' => Some('ヴ'),
                '\u{3099}' if "カキクケコサシスセソタチツテトハヒフヘホ".contains(prev) => {
                    char::from_u32(prev as u32 + 1)
                }
                '\u{309a}' if "ハヒフヘホ".contains(prev) => char::from_u32(prev as u32 + 2),
                _ => None,
            };
            if let Some(kana) = joined {
                out.push(kana);
                continue;
            }
            out.push(prev);
        }
        out.extend(c.to_lowercase())
    }
    out
}

/// 探される側。題、自分の言葉、作者やサイトなどを分けて持つ。
#[derive(Clone, Default)]
pub struct Text {
    title: String,
    own: String,
    other: String,
}

impl Text {
    /// 棚の一件の情報から作る。
    pub fn read(info: &Value) -> Self {
        Self::new(&reference(info))
    }
    pub fn new(r: &Reference) -> Self {
        let found = r.found.as_ref();
        let words = r
            .memo
            .iter()
            .chain(&r.tags)
            .chain(r.moments.iter().filter_map(|m| m.words.as_ref()))
            .chain(found.and_then(|f| f.words.as_ref()));
        let other = r
            .author
            .iter()
            .chain(&r.site)
            .chain(found.and_then(|f| f.near.as_ref()));
        fn join<'a>(words: impl Iterator<Item = &'a String>) -> String {
            normalize(&words.map(String::as_str).collect::<Vec<_>>().join("\n"))
        }
        Self {
            title: normalize(r.title.as_deref().unwrap_or_default()),
            own: join(words),
            other: join(other),
        }
    }
}

/// 文を塊に分けた物。
#[derive(Debug, PartialEq)]
pub struct Query(Vec<String>);

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Rank(std::cmp::Reverse<(usize, usize, usize)>);

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Kanji,
    Kana,
    Hira,
    Latin,
    Other,
}

fn kind(c: char) -> Kind {
    match c {
        '一'..='鿿' | '㐀'..='䶿' | '々' | '〆' => Kind::Kanji,
        'ァ'..='ヺ' | 'ー' => Kind::Kana,
        'ぁ'..='ゖ' => Kind::Hira,
        c if c.is_ascii_alphanumeric() => Kind::Latin,
        _ => Kind::Other,
    }
}

fn trim_hira(mut s: &str) -> &str {
    const EDGES: &str = "している みたいな ちょっと という ような っぽい っぽく らしい
        もっと なんか こんな そんな あんな かんじ ところ から まで より です した して
        とか など あの その この ある いる する やつ もの こと の に を は が で と も や へ な だ";
    while let Some(rest) = EDGES
        .split_whitespace()
        .find_map(|edge| s.strip_prefix(edge).or_else(|| s.strip_suffix(edge)))
    {
        s = rest;
    }
    s
}

impl Query {
    pub fn new(words: &str) -> Self {
        use Kind::*;
        let input = fold(words.trim(), false);
        let mut rest = input.as_str();
        let mut terms = Vec::new();
        let mut prev = Other;
        while let Some(first) = rest.chars().next() {
            let k = kind(first);
            let end = rest.find(|c| kind(c) != k).unwrap_or(rest.len());
            let (word, tail) = rest.split_at(end);
            let before = prev;
            prev = k;
            rest = tail;
            let term = match k {
                Kanji => {
                    let len = rest.find(|c| kind(c) != Hira).unwrap_or(rest.len());
                    let suffix = &rest[..len];

                    // 助詞の先にある「きらきら」などは次の塊として読む。
                    let particle = suffix
                        .starts_with(['の', 'に', 'を', 'は', 'が', 'で', 'と', 'も', 'や', 'へ'])
                        || suffix.starts_with("から");
                    if !particle && !suffix.is_empty() {
                        rest = &rest[len..];
                        prev = Hira;
                    }
                    if matches!(
                        word,
                        "合" | "似" | "感" | "系" | "使" | "欲" | "聴" | "聞" | "見" | "探"
                    ) || (word == "風" && suffix.is_empty() && before != Other)
                    {
                        continue;
                    }
                    let keep = ["らか", "やか", "か"]
                        .into_iter()
                        .find(|x| !particle && suffix.starts_with(*x))
                        .unwrap_or("");
                    format!("{word}{keep}")
                }
                Hira => {
                    let h = trim_hira(word);
                    if h.chars().nth(1).is_none() {
                        continue;
                    }
                    h.to_owned()
                }
                Latin
                    if "a an the of and or for with in on to at by from is like some music"
                        .split_whitespace()
                        .any(|w| w == word) =>
                {
                    continue;
                }
                Other => continue,
                _ => word.to_owned(),
            };
            let term = normalize(&term);
            if !terms.contains(&term) {
                terms.push(term);
            }
        }
        if terms.is_empty() && !input.is_empty() {
            terms.push(normalize(&input));
        }
        Self(terms)
    }

    /// 空白を除いて空の文か。
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// 合わなければ None。小さいほど先。
    pub fn rank(&self, text: &Text) -> Option<Rank> {
        let (mut total, mut personal, mut titles) = (0, 0, 0);
        for term in &self.0 {
            let matches = |s: &str| {
                if term.is_ascii() && term.bytes().all(|b| b.is_ascii_alphanumeric()) {
                    return s.split(|c: char| !c.is_ascii_alphanumeric()).any(|w| {
                        w.starts_with(term.as_str())
                            || term.strip_suffix('s') == Some(w) && !w.is_empty()
                    });
                }
                s.contains(term.as_str())
                    || (term.len() >= 9
                        && term.chars().take(3).all(|c| kind(c) == Kind::Kanji)
                        && s.contains(&term[..6]))
            };
            if matches(&text.title) {
                titles += 1;
            } else if !matches(&text.own) {
                if matches(&text.other) {
                    total += 1;
                }
                continue;
            }
            personal += 1;
            total += 1;
        }
        (total > 0 || self.is_empty()).then_some(Rank(std::cmp::Reverse((total, personal, titles))))
    }
}

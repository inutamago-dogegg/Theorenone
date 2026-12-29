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
    title: String,
    text: String,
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
        let query = normalize(words);
        let terms: Vec<_> = query.split_whitespace().collect();
        let mut found = Vec::new();
        for entry in self.entries.values().filter(|e| !e.hidden) {
            let count = terms
                .iter()
                .filter(|&&word| entry.text.contains(word))
                .count();
            if count == 0 && !terms.is_empty() {
                continue;
            }
            let title = terms.iter().any(|&word| entry.title.contains(word));
            found.push((
                (
                    count != terms.len(),
                    !title,
                    std::cmp::Reverse(entry.created),
                    &entry.hit.id,
                ),
                &entry.hit,
            ))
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
    let title = normalize(reference.title.as_deref().unwrap_or_default());
    let mut words = vec![title.as_str()];
    words.extend(
        [&reference.author, &reference.site, &reference.memo]
            .into_iter()
            .filter_map(|s| s.as_deref()),
    );
    words.extend(reference.tags.iter().map(String::as_str));
    words.extend(reference.moments.iter().filter_map(|m| m.words.as_deref()));
    if let Some(f) = &reference.found {
        words.extend(
            [f.words.as_deref(), f.near.as_deref()]
                .into_iter()
                .flatten(),
        )
    }
    let text = normalize(&words.join("\n"));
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
        title,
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
    const KANA: &str = "。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゙゚";
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        let c = match c {
            '！'..='～' => char::from_u32(c as u32 - 0xfee0).unwrap(),
            '｡'..='ﾟ' => KANA.chars().nth(c as usize - 0xff61).unwrap(),
            'ぁ'..='ゖ' => char::from_u32(c as u32 + 0x60).unwrap(),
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

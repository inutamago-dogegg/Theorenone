//! 頼みの文を、公開の検索に入れる短い語へ分ける。AIを使わない時のための、手元だけの辞書。
use super::Medium;
use std::{collections::HashMap, sync::LazyLock};
#[cfg(test)]
#[path = "words_tests.rs"]
mod tests;

/// 探す語。`en` は一つの事柄ごとの言い換え。二つの並びの長さは違ってよい。
#[derive(Default, Clone, Debug, PartialEq)]
pub struct Terms {
    pub ja: Vec<String>,
    pub en: Vec<Vec<String>>,
    /// 欲しい種類。空なら絵と動画の両方。
    pub media: Vec<Medium>,
    /// 作者の名前で探す。題だけでなく作者にも当てる。
    pub author: bool,
}
/// 「もっと静かなの」のように、それだけでは探せない、前の頼みへの注文か。
pub fn follows(text: &str) -> bool {
    let text = text.trim();
    [
        "もっと",
        "ほかに",
        "他に",
        "もう少し",
        "もうちょっと",
        "もうすこし",
        "さらに",
        "それより",
        "これより",
    ]
    .iter()
    .any(|s| text.starts_with(s))
        || ["じゃなくて", "じゃなく", "ではなくて", "ではなく"]
            .iter()
            .any(|s| text.contains(s))
}
impl Terms {
    /// AIが直した、空白で区切った言葉から作る。
    pub fn split(ja: &str, en: &str, media: Vec<Medium>) -> Self {
        Self {
            ja: ja.split_whitespace().map(String::from).collect(),
            en: tokens(en).into_iter().map(|w| vec![w]).collect(),
            media,
            author: false,
        }
    }
    pub(super) fn count(&self) -> usize {
        self.ja.len().max(self.en.len())
    }
    /// 語を `size` 個ずつ選んだ、日本語と英語の言葉。前にある語を優先し、三通りまで。
    pub(super) fn parts(&self, size: usize) -> Vec<(String, Option<String>)> {
        let count = self.count();
        let mut picks: Vec<_> = (0u32..1 << count.min(8))
            .filter(|bits| bits.count_ones() as usize == size)
            .collect();
        picks.sort_by_key(|bits| std::cmp::Reverse(bits.reverse_bits()));
        let mut made = Vec::new();
        for bits in picks {
            let pick = |i: &usize| bits & (1 << i) != 0;
            let chosen = |n| (0..n).filter(pick).collect::<Vec<_>>();
            let ja: Vec<_> = chosen(self.ja.len())
                .into_iter()
                .map(|i| self.ja[i].as_str())
                .collect();
            let en: Vec<_> = chosen(self.en.len())
                .into_iter()
                .filter_map(|i| self.en[i].first())
                .map(String::as_str)
                .collect();
            let part = (ja.join(" "), (!en.is_empty()).then(|| en.join(" ")));
            if !made.contains(&part) {
                made.push(part)
            }
        }
        made.truncate(3);
        made
    }
    /// 題に出てくる語の数と、そのうち一番後ろの語の番号。
    /// 日本語と英語のほかの言葉で、一つも読み取れない時は `None`。
    pub(super) fn hits(&self, title: &str) -> Option<(usize, usize)> {
        let words = tokens(title);
        let ja = self.ja.iter().map(|term| holds(title, term));
        let en = self.en.iter().map(|any| {
            any.iter().any(|term| {
                let term = tokens(term);
                !term.is_empty() && term.iter().all(|t| words.iter().any(|w| same(w, t)))
            })
        });
        let hits = sum(ja).max(sum(en));
        let foreign = title.chars().any(|c| c.is_alphabetic() && !c.is_ascii())
            && !title.chars().any(japanese);
        (hits.0 > 0 || !foreign).then_some(hits)
    }
}
fn sum(found: impl Iterator<Item = bool>) -> (usize, usize) {
    found
        .enumerate()
        .filter(|f| f.1)
        .fold((0, 0), |(n, _), (i, _)| (n + 1, i))
}
fn tokens(s: &str) -> Vec<String> {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.is_ascii() && !w.is_empty())
        .map(str::to_lowercase)
        .filter(|w| {
            !matches!(
                w.as_str(),
                "a" | "an" | "the" | "of" | "in" | "on" | "at" | "and" | "to" | "for" | "with"
            )
        })
        .collect()
}
/// 複数形と、長い語で始まる合わせた語を同じとみなす。
fn same(word: &str, term: &str) -> bool {
    let one = |s: &str| {
        s.strip_suffix("ies")
            .map(|s| s.to_owned() + "y")
            .or_else(|| {
                ["ches", "shes", "sses", "xes"]
                    .iter()
                    .any(|e| s.ends_with(e))
                    .then(|| s[..s.len() - 2].to_owned())
            })
            .or_else(|| {
                s.strip_suffix('s')
                    .filter(|t| t.len() > 2 && !t.ends_with('s'))
                    .map(String::from)
            })
            .unwrap_or_else(|| s.to_owned())
    };
    one(word) == one(term) || (term.len() > 4 && word.starts_with(term))
}
fn kanji(c: char) -> bool {
    matches!(c, '一'..='鿿' | '々')
}
fn kana(c: char) -> bool {
    matches!(c, 'ァ'..='ヺ' | 'ー')
}
fn hiragana(c: char) -> bool {
    matches!(c, 'ぁ'..='ゖ')
}
fn japanese(c: char) -> bool {
    kanji(c) || kana(c) || hiragana(c)
}
/// 漢字一字の語は、別の熟語の一部(「各駅停車」の「駅」)に当てない。
fn holds(title: &str, term: &str) -> bool {
    let mut chars = term.chars();
    let single = matches!((chars.next(), chars.next()), (Some(c), None) if kanji(c));
    !term.is_empty()
        && title.match_indices(term).any(|(at, _)| {
            !single
                || !(title[..at].chars().next_back().is_some_and(kanji)
                    || title[at + term.len()..].chars().next().is_some_and(kanji))
        })
}

/// 種類を表す語。探す語には入れない。
const KINDS: [(&str, Medium); 14] = [
    ("絵", Medium::Picture),
    ("絵画", Medium::Picture),
    ("風景画", Medium::Picture),
    ("画像", Medium::Picture),
    ("写真", Medium::Picture),
    ("イラスト", Medium::Picture),
    ("動画", Medium::Video),
    ("映像", Medium::Video),
    ("アニメ", Medium::Video),
    ("アニメーション", Medium::Video),
    ("漫画", Medium::Comic),
    ("マンガ", Medium::Comic),
    ("曲", Medium::Song),
    ("音楽", Medium::Song),
];
/// 探す語でもあり、動画だと分かる語。
const MOVING: [&str; 2] = ["コマ撮り", "クレイアニメ"];
/// どの頼みにも出て、絞る役に立たない語。
const PLAIN: [&str; 15] = [
    "組み合わせ",
    "中",
    "人",
    "物",
    "所",
    "方",
    "時",
    "上",
    "下",
    "前",
    "後",
    "感じ",
    "雰囲気",
    "実写",
    "作品",
];

/// 見出しと英語の表。`words.tsv` の出典と許諾は `words.LICENSE.md`。
/// 制作でよく使うのに表に無い語や、訳が合わない語だけを `words-more.tsv` で足す。
static TABLE: LazyLock<HashMap<&str, &str>> = LazyLock::new(|| {
    [include_str!("words.tsv"), include_str!("words-more.tsv")]
        .into_iter()
        .flat_map(str::lines)
        .filter_map(|line| line.split_once('\t'))
        .collect()
});
impl Terms {
    /// 文を左から見て、表にある一番長い見出しを取る。
    /// 動詞と形容詞は絞りすぎ、平仮名は助詞と紛れるので、ほかに語が無い時だけ使う。語は後ろの三つまで。
    pub fn read(text: &str) -> Self {
        const LONGEST: usize = 15;
        let chars: Vec<char> = text.chars().collect();
        let mut terms = Self::default();
        let mut spare = Self::default();
        let mut i = 0;
        while i < chars.len() {
            let class = |c: char| (kanji(c), kana(c), c.is_ascii_alphanumeric());
            let first = class(chars[i]);
            let run = chars[i..]
                .iter()
                .take_while(|c| class(**c) == first)
                .count();
            let part = |n: usize| chars[i..i + n].iter().collect::<String>();
            let kind = |s: &str| KINDS.iter().find(|k| k.0 == s).map(|k| k.1);
            let known = |n: &usize| {
                let word = part(*n);
                // 片仮名と英数字は、続きの途中で切らない。
                (first.0 || *n >= run)
                    && (kind(&word).is_some()
                        || PLAIN.contains(&word.as_str())
                        || TABLE.contains_key(word.as_str()))
            };
            let size = (1..=LONGEST.min(chars.len() - i)).rev().find(known);
            // 表に無い片仮名と英数字は、名前としてそのまま使う。
            let Some(size) = size.or((first.1 || first.2).then_some(run)) else {
                i += 1;
                continue;
            };
            let word = part(size);
            let next = chars.get(i + size);
            i += size;
            let last = word.chars().next_back().unwrap();
            if MOVING.contains(&word.as_str()) && !terms.media.contains(&Medium::Video) {
                terms.media.push(Medium::Video)
            }
            if let Some(kind) = kind(&word) {
                if !terms.media.contains(&kind) {
                    terms.media.push(kind)
                }
                continue;
            }
            // 「描いた」の「描」のように、送り仮名が続く漢字一字も動詞とみなす。
            let weak = word.chars().all(hiragana)
                || "うくぐすつぬぶむるいか".contains(last)
                || (size == 1
                    && kanji(last)
                    && next.is_some_and(|c| hiragana(*c) && !"のがをにはでとやもへ".contains(*c)));
            let plain =
                PLAIN.contains(&word.as_str()) || word.chars().count() == 1 && hiragana(last);
            let list = if weak { &mut spare } else { &mut terms };
            if plain || list.ja.contains(&word) {
                continue;
            }
            let english = match TABLE.get(word.as_str()) {
                Some(list) => list.split('|').map(String::from).collect(),
                None if word.is_ascii() => vec![word.clone()],
                // 英語が無い語も、日本語で探す口には使う。
                None => vec![],
            };
            list.en.push(english);
            list.ja.push(word);
            // 続けて書いた頼みでは、後から足した語を残す。
            if list.ja.len() > 3 {
                list.ja.remove(0);
                list.en.remove(0);
            }
        }
        if terms.ja.is_empty() {
            (terms.ja, terms.en) = (spare.ja, spare.en)
        }
        terms
    }
}

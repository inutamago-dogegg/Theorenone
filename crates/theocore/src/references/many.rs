//! 選ぶための候補を、短い言葉をいくつも入れて広く集める。関係のない物も混じる。
use super::{
    Candidate, Job, Medium,
    ask::Words,
    net::Net,
    web,
    wide::{Source, fetch},
};
use std::{
    collections::HashSet,
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
#[cfg(test)]
#[path = "many_tests.rs"]
mod tests;

/// Openverseに断られた後、次に尋ねてよい時刻。
static REFUSED: Mutex<Option<Instant>> = Mutex::new(None);
const REST: Duration = Duration::from_secs(3600);
/// 混んでいると断られた後、尋ね直すまで。
const PAUSE: Duration = Duration::from_millis(if cfg!(test) { 50 } else { 1500 });
/// 尋ね直しを待つ一秒を、止められたかを見るために分ける数。試験では待つ時間を縮める。
const STEPS: u32 = if cfg!(test) { 1 } else { 10 };

/// 集め終わってから、どの言葉の上の方からも順に渡す。
pub fn many(words: &Words, media: Vec<Medium>, count: usize) -> Job<Candidate> {
    gather(
        Net::new(Duration::from_secs(8)),
        words.clone(),
        media,
        count,
        &REFUSED,
    )
}
/// `many` で断られた言葉と、時間の内に尋ねられなかった言葉の絵を、間をあけて尋ね直す。
/// 読めた返事は覚えているので、外へ出るのは残りの分だけ。前に渡した物も混じる。
/// 最後まで読めない言葉が残った時は、`None` を渡して終わる。
pub fn again(words: &Words) -> Job<Option<Candidate>> {
    retry(|| Net::new(Duration::from_secs(8)), words.clone())
}
fn retry(net: impl Fn() -> Net + Send + 'static, words: Words) -> Job<Option<Candidate>> {
    Job::start(move |out| {
        let mut left: Vec<_> = [(Source::Commons, 25), (Source::Metropolitan, 6)]
            .into_iter()
            .flat_map(|(source, each)| {
                let address = move |en: &String| {
                    Some((
                        source,
                        source.address("", Some(en), &each.to_string())?,
                        each,
                    ))
                };
                words.many_en.iter().filter_map(address).collect::<Vec<_>>()
            })
            .collect();
        for wait in [0, 3, 7, 13] {
            // 止められたら、待つ途中でもすぐ終わる。
            for _ in 0..wait * STEPS {
                if out.cancelled() {
                    return;
                }
                thread::sleep(PAUSE / 15);
            }
            left.retain(|(source, url, each)| {
                !out.cancelled()
                    && fetch(
                        net(),
                        *source,
                        url.clone(),
                        *each,
                        &|| out.cancelled(),
                        &|_, c| {
                            out.send(Some(c));
                        },
                    )
                    .is_none()
            });
            if left.is_empty() {
                return;
            }
        }
        out.send(None);
    })
}
fn gather(
    net: Net,
    words: Words,
    media: Vec<Medium>,
    count: usize,
    refused: &'static Mutex<Option<Instant>>,
) -> Job<Candidate> {
    Job::start(move |out| {
        let wanted = |m| media.contains(&m) || media.is_empty() && m != Medium::Song;
        let found = Mutex::new(Vec::new());
        let ask = |source: Source, order: usize, ja: &str, en: Option<&str>, each: usize| {
            let Some(url) = source.address(ja, en, &each.to_string()) else {
                return true;
            };
            fetch(net, source, url, each, &|| out.cancelled(), &|at, item| {
                found.lock().unwrap().push(((at * 100 / each, order), item))
            })
            .is_some()
        };
        thread::scope(|scope| {
            let (ask, found, out, words) = (&ask, &found, &out, &words);
            // メトロポリタン美術館は、一度に多く尋ねると断る。二つずつ進める。
            if wanted(Medium::Picture) {
                for first in 0..2 {
                    scope.spawn(move || {
                        for (order, en) in words.many_en.iter().enumerate().skip(first).step_by(2) {
                            if out.cancelled() {
                                break;
                            }
                            ask(Source::Metropolitan, order, "", Some(en), 6);
                        }
                    });
                }
            }
            for (order, en) in words.many_en.iter().enumerate() {
                if wanted(Medium::Picture) {
                    scope.spawn(move || ask(Source::Cleveland, order, "", Some(en), 10));
                }
                if wanted(Medium::Video) {
                    scope.spawn(move || ask(Source::Sepia, order, "", Some(en), 10));
                }
            }
            if wanted(Medium::Video) {
                for (order, ja) in words.many_ja.iter().enumerate() {
                    scope.spawn(move || ask(Source::Niconico, order, ja, None, 10));
                }
            }
            // Commonsは検索が混んでいると断る。ここでは時間の内に収まる4つだけを一つずつ、一度だけ尋ね直す。残りは `again` で尋ねる。
            if wanted(Medium::Picture) {
                scope.spawn(move || {
                    for (order, en) in words.many_en.iter().take(4).enumerate() {
                        for again in [true, false] {
                            if out.cancelled() || ask(Source::Commons, order, "", Some(en), 25) {
                                break;
                            }
                            if again {
                                thread::sleep(PAUSE)
                            }
                        }
                    }
                });
            }
            // 一日に尋ねられる回数が少ないので、一番合いそうな言葉で一度だけ。
            if wanted(Medium::Picture)
                && let Some(best) = words.many_en.first()
                && refused.lock().unwrap().is_none_or(|t| Instant::now() >= t)
            {
                scope.spawn(move || {
                    if !ask(Source::Openverse, 0, "", Some(best), 20) && !out.cancelled() {
                        *refused.lock().unwrap() = Some(Instant::now() + REST)
                    }
                });
            }
            if media.contains(&Medium::Song) {
                let terms = [("US", words.many_en.iter()), ("JP", words.many_ja.iter())];
                for (country, terms) in terms {
                    for (order, term) in terms.take(2).enumerate() {
                        scope.spawn(move || {
                            let songs = web::songs(net, country, term, 15, &|| out.cancelled());
                            let songs = songs.into_iter().enumerate();
                            found
                                .lock()
                                .unwrap()
                                .extend(songs.map(|(at, item)| ((at * 100 / 15, order), item)));
                        });
                    }
                }
            }
        });
        let mut found = found.into_inner().unwrap();
        found.sort_by_key(|f| f.0);
        let mut seen = HashSet::new();
        let mut kinds = [0, 0];
        for (_, item) in found {
            // 種類の分からない頼みでは、絵の場所を動画が取らないように分けて数える。
            let picture = item.link.medium == Medium::Picture;
            let most = if media.is_empty() && !picture {
                count / 2
            } else {
                count
            };
            let taken = &mut kinds[usize::from(picture)];
            if *taken >= most || !seen.insert(item.link.ref_key.clone()) {
                continue;
            }
            *taken += 1;
            if !out.send(item) {
                break;
            }
        }
    })
}

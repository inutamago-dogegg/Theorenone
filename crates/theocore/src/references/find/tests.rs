use super::super::{Reference, link};
use super::*;
use crate::assist::{self, Provider};
use serde_json::json;
use std::{
    sync::{Arc, mpsc},
    thread,
};

pub(super) fn hit(i: usize, near: &str) -> Candidate {
    Candidate {
        link: link::read(&format!("https://example.invalid/{i}")).unwrap(),
        reference: Reference {
            title: Some("架空の窓".into()),
            found: Some(Found {
                words: None,
                near: Some(near.into()),
            }),
            ..Default::default()
        },
    }
}
fn new(text: &str, now: Instant) -> Find {
    Find::empty(text, Past::default(), now)
}
fn ends(list: &[Candidate]) -> Vec<&str> {
    let last = |c: &'_ Candidate| c.link.url.rfind('/').unwrap() + 1;
    list.iter().map(|c| &c.link.url[last(c)..]).collect()
}
fn finish(f: &mut Find, seeker: Option<&Seeker>) {
    let begun = Instant::now();
    while !f.done() && begun.elapsed() < Duration::from_secs(10) {
        f.poll(seeker);
        thread::sleep(Duration::from_millis(5));
    }
    f.poll(seeker);
    assert!(f.done());
}

#[test]
fn same_things_are_merged_and_counted_once() {
    let mut f = new("波", Instant::now());
    for i in 0..PUBLIC + 4 {
        f.add(hit(i, ""), false)
    }
    assert_eq!(f.rows.len(), PUBLIC);
    f.event(Event::Found(hit(2, "小さな波")));
    f.event(Event::Found(hit(PUBLIC, "浜")));
    f.event(Event::Problem(Failure::Login));
    assert!(f.spoken.is_empty());
    f.event(Event::Words(ask::Words {
        ja: "さざ波".into(),
        en: "ripple".into(),
        ..Default::default()
    }));
    assert_eq!(f.rows.len(), PUBLIC + 1);
    assert_eq!(f.changed, [2]);
    assert_eq!(near(&f.rows[2]), Some("小さな波"));
    assert_eq!(f.problem, Some(Problem::Ai(Failure::Login)));
    assert_eq!(f.spoken, ["さざ波", "ripple"]);
    assert_eq!(f.past.words, ["波"]);
    assert_eq!(f.past.shown.len(), PUBLIC + 1);
    let (tx, rx) = mpsc::channel::<()>();
    f.ai = Some(Job::start(move |out| {
        let _ = rx.recv_timeout(Duration::from_millis(300));
        assert!(out.cancelled())
    }));
    f.stop();
    assert!(f.done() && f.rows.len() == PUBLIC + 1);
    let _ = tx.send(());
}
#[test]
fn corrected_words_keep_their_place() {
    let start = Instant::now();
    let many = |from: usize, to: usize| {
        Job::start(move |out| {
            for i in from..to {
                out.send(hit(i, ""));
            }
        })
    };
    let settle = |f: &mut Find, now: Instant| {
        for _ in 0..40 {
            f.poll_at(None, now);
            thread::sleep(Duration::from_millis(5));
        }
    };
    let waiting = || {
        Job::start(|out| {
            while !out.cancelled() {
                thread::sleep(Duration::from_millis(5))
            }
        })
    };
    // 直した言葉を待つ間は一部だけを出し、届いた物を先に入れてから残りで埋める。
    let mut f = new("波", start);
    f.ai = Some(waiting());
    f.web[0].push(many(0, 50));
    settle(&mut f, start);
    assert_eq!((f.rows.len(), f.held.len()), (FIRST, 50 - FIRST));
    f.spoken = vec!["さざ波".into(), "ripple".into()];
    f.web[1].push(many(100, 120));
    settle(&mut f, start);
    assert_eq!(f.rows.len(), PUBLIC);
    assert_eq!(ends(&f.rows)[FIRST], "100");
    assert_eq!(ends(&f.rows)[FIRST + 20], "30");
    f.ai = None;
    assert!(f.done());
    // 直した言葉が来ない時も、AIが止まった時も、残りを出す。
    for gone in [false, true] {
        let mut f = new("波", start);
        f.ai = Some(waiting());
        f.web[0].push(many(0, 50));
        settle(&mut f, start);
        assert_eq!(f.rows.len(), FIRST);
        if gone {
            f.ai = None
        }
        settle(&mut f, if gone { start } else { start + PATIENCE });
        assert_eq!(f.rows.len(), 50);
    }
}
#[test]
fn corrected_words_are_taken_apart() {
    let t = corrected(
        "粘土の動物のコマ撮り",
        "Clay animals, the stop-motion",
        vec![Medium::Video],
    );
    assert_eq!(t.ja, ["粘土", "動物", "コマ撮り"]);
    assert_eq!(t.en, [["clay"], ["animals"], ["stop motion"]]);
    assert_eq!(t.media, [Medium::Video]);
    assert_eq!(corrected("機械 花", "", vec![]).ja, ["機械", "花"]);
    assert_eq!(corrected("ぬ", "", vec![]).ja, ["ぬ"]);
}
struct Chooser;
impl Provider for Chooser {
    fn run(&self, r: &assist::Request, link: &assist::Link) -> Result<(), Failure> {
        assert!(r.prompt.contains("波(さざ波)"));
        // 集めた物が先、並んでいる物が後。別の種類の物は渡さない。
        assert!(r.prompt.contains("\n2 ") && !r.prompt.contains("\n3 "));
        link.send(assist::Event::Reply(json!({"order":[1,2]}).to_string()));
        Ok(())
    }
}
#[test]
fn fitting_things_come_in_order_and_never_twice() {
    let mut f = new("波", Instant::now());
    for i in 0..3 {
        let mut c = hit(i, "");
        c.reference.medium = Some(if i == 2 { Medium::Video } else { Medium::Song });
        f.add(c, false)
    }
    f.words(ask::Words {
        ja: "さざ波".into(),
        en: "ripple".into(),
        media: vec![Medium::Video],
        ..Default::default()
    });
    f.many = Some(Job::start(|out| {
        // 並んでいる物と重なる一件は、増やさない。
        for i in [2, 7, 8] {
            out.send(hit(i, ""));
        }
    }));
    let seeker = Seeker::new(Arc::new(Chooser), vec![]);
    finish(&mut f, Some(&seeker));
    assert_eq!(ends(&f.fit), ["7", "8"]);
    assert_eq!(ends(&f.rows), ["0", "1", "2"]);
    // 選んだ後にAIが見つけた物は、新しい物も並んでいた物も、合う物の後へ足す。
    f.event(Event::Found(hit(9, "小さな波")));
    f.event(Event::Found(hit(1, "")));
    f.poll(None);
    f.poll(None);
    assert_eq!(ends(&f.fit), ["7", "8", "1", "9"]);
    assert_eq!(f.problem, None);
    assert_eq!(f.past.shown.len(), 6);
}
/// 混んでいて断られた物が後から届けば、新しい物だけを選んで下へ足す。届かない言葉が残れば知らせる。
#[test]
fn refused_pictures_are_added_later_or_told() {
    struct First;
    impl Provider for First {
        fn run(&self, r: &assist::Request, link: &assist::Link) -> Result<(), Failure> {
            assert!(r.prompt.contains("\n0 ") && !r.prompt.contains("\n1 "));
            link.send(assist::Event::Reply(json!({"order":[0]}).to_string()));
            Ok(())
        }
    }
    let mut f = new("波", Instant::now());
    f.words(ask::Words::default());
    f.pool.push(hit(3, ""));
    f.again = Some(Job::start(|out| {
        for c in [Some(hit(3, "")), Some(hit(4, "")), None] {
            out.send(c);
        }
    }));
    finish(&mut f, Some(&Seeker::new(Arc::new(First), vec![])));
    assert_eq!(ends(&f.fit), ["4"]);
    assert_eq!(f.problem, Some(Problem::Busy));
}
#[test]
fn continuing_is_decided_by_the_words_or_the_answer() {
    let past = || Past {
        words: vec!["雨".into()],
        shown: HashMap::from([("前".into(), "前の題".into())]),
        ..Default::default()
    };
    let new = |text: &str| Find::empty(text, past(), Instant::now());
    assert_eq!(new("もっと静かなの").past.words, ["雨", "もっと静かなの"]);
    for follow in [true, false] {
        let mut f = new("夜の駅");
        assert_eq!(f.past.words, ["夜の駅"]);
        assert!(f.past.shown.is_empty());
        f.words(ask::Words {
            ja: "夜".into(),
            follow,
            ..Default::default()
        });
        assert_eq!(f.past.words.len(), if follow { 2 } else { 1 });
        assert_eq!(f.past.shown.contains_key("前"), follow);
    }
}
struct Spent;
impl Provider for Spent {
    fn run(&self, _: &assist::Request, _: &assist::Link) -> Result<(), Failure> {
        Err(Failure::Limit(Some(1_800_000_000)))
    }
}
#[test]
fn public_results_stay_when_the_allowance_is_spent() {
    let mut f = Find::start(
        &Seeker::new(Arc::new(Spent), vec![]),
        "波",
        Past::default(),
        false,
    );
    let (tx, rx) = mpsc::channel::<()>();
    f.web[0].push(Job::start(move |out| {
        out.send(hit(0, ""));
        // 知らせが先に届いても、残りの結果を待つ。
        let _ = rx.recv_timeout(Duration::from_secs(10));
        out.send(hit(1, ""));
    }));
    let begun = Instant::now();
    while f.ai.is_some() && begun.elapsed() < Duration::from_secs(10) {
        f.poll(None);
        thread::sleep(Duration::from_millis(5));
    }
    let limit = Some(Problem::Ai(Failure::Limit(Some(1_800_000_000))));
    assert_eq!(f.problem, limit);
    assert!(!f.done());
    let _ = tx.send(());
    finish(&mut f, None);
    assert_eq!(f.rows.len(), 2);
    assert_eq!(f.problem, limit);
}
/// 似た物を探した時、元の一件は出さない。
#[test]
fn the_origin_is_not_its_own_likeness() {
    let seeker = Seeker::new(Arc::new(Spent), vec![]);
    let mut f = Find::like(
        &seeker,
        "「架空の窓」に似た物",
        "https://example.invalid/1",
        ask::Like::default(),
        false,
    );
    f.add(hit(1, ""), false);
    f.add(hit(2, ""), true);
    assert_eq!(ends(&f.rows), ["2"]);
}

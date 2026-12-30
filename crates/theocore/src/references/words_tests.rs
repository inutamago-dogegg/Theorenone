use super::*;

#[test]
fn sentences() {
    let t = Terms::read("霧の中に灯台が立つ青い風景画");
    assert_eq!(t.ja, ["霧", "灯台"]);
    assert_eq!(t.en, [["fog"], ["lighthouse"]]);
    assert_eq!(t.media, [Medium::Picture]);
    assert_eq!(Terms::read("市場を描いた絵").ja, ["市場"]);
    assert_eq!(
        Terms::read("粘土のコマ撮り").en,
        [["clay"], ["stop motion"]]
    );
    // 表に無い片仮名も探す語にし、英語は当てない。
    let t = Terms::read("ソラクジラとrainの動画");
    assert_eq!(t.ja, ["ソラクジラ", "rain"]);
    assert_eq!(t.en, [vec![], vec!["rain".to_owned()]]);
    assert_eq!(t.media, [Medium::Video]);
    assert_eq!(
        t.parts(2),
        [("ソラクジラ rain".into(), Some("rain".into()))]
    );
    assert_eq!(
        t.parts(1),
        [
            ("ソラクジラ".into(), None),
            ("rain".into(), Some("rain".into()))
        ]
    );
    assert_eq!(Terms::read("、。").count(), 0);
    // ほかに語が無ければ、動詞や平仮名も使う。
    assert_eq!(Terms::read("古い絵").en, [["old"]]);
}
#[test]
fn follow_ups() {
    assert_eq!(Terms::read("灯台の絵。もっと静かなの").ja, ["灯台"]);
    assert_eq!(
        Terms::read("夕暮れの市場と犬。猫も").ja,
        ["市場", "犬", "猫"]
    );
}
#[test]
fn moving_and_plain() {
    assert_eq!(Terms::read("粘土のコマ撮り").media, [Medium::Video]);
    assert_eq!(Terms::read("海の底の実写").ja, ["海の底"]);
}
#[test]
fn tables() {
    for line in [include_str!("words.tsv"), include_str!("words-more.tsv")]
        .into_iter()
        .flat_map(str::lines)
    {
        let (word, english) = line.split_once('\t').expect(line);
        assert!(
            !word.is_empty() && english.split('|').all(|e| !e.trim().is_empty()),
            "{line}"
        );
    }
}
#[test]
fn titles() {
    let t = Terms::read("雨の駅");
    for (title, hits) in [
        ("Rain at the Stations", Some((2, 1))),
        ("Rainer's Studio", Some((0, 0))),
        ("雨、駅にて", Some((2, 1))),
        ("各駅停車", Some((0, 0))),
        ("Gare Saint-Élie", None),
        ("Veil", Some((0, 0))),
    ] {
        assert_eq!(t.hits(title), hits, "{title}");
    }
    assert_eq!(
        Terms::read("市場").hits("Marketplace with Parasols"),
        Some((1, 0))
    );
    let t = Terms::split("雨 駅", "rain in the station", vec![]);
    assert_eq!(t.hits("Station"), Some((1, 1)));
}
#[test]
fn orders_about_the_last_request() {
    for s in ["もっと静かなの", "ほかに", "もう少し暗く", "猫じゃなくて犬"] {
        assert!(follows(s), "{s}")
    }
    for s in [
        "雨の夜に合う静かなピアノ",
        "鯨と街の絵",
        "静かなの",
        "ほかほかのごはん",
    ] {
        assert!(!follows(s), "{s}")
    }
}

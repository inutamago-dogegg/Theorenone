#![cfg(feature = "shelf")]
use serde_json::json;
use std::{
    fs,
    io::{Seek, SeekFrom, Write},
    path::PathBuf,
    time::Instant,
};
use theocore::shelf::Shelf;
struct Temp(PathBuf);
impl Temp {
    fn new(label: &str) -> Self {
        let path = std::env::temp_dir().join(format!("measure-{}-{label}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}
#[test]
#[ignore]
fn shelf_measure() {
    let t = Temp::new("list");
    let s = Shelf::open(&t.0, "測定").unwrap();
    let nodes: Vec<_> = (0..200)
        .map(|n| json!({"id":n.to_string(),"text":"カードの本文".repeat(8),"type":"card"}))
        .collect();
    let item =
        json!({"title":"構造","snapshot":{"format":"theo-structure","version":1,"nodes":nodes}});
    for n in 0..500 {
        s.snapshot(
            &t.0,
            &format!("{n:08x}-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
            item.clone(),
            None,
        )
        .unwrap();
    }
    for i in 1..=4 {
        let start = Instant::now();
        let list = s.list().unwrap();
        let elapsed = start.elapsed();
        assert_eq!(list.items.len(), 500);
        assert!(list.unreadable.is_empty());
        eprintln!("一覧 {i}回目 {elapsed:?}");
    }
    let start = Instant::now();
    let v = s.info("00000000-aaaa-aaaa-aaaa-aaaaaaaaaaaa").unwrap();
    eprintln!("一件 {:?}", start.elapsed());
    assert_eq!(v["snapshot"], item["snapshot"]);
    let size: u64 = fs::read_dir(&t.0)
        .unwrap()
        .map(|e| {
            e.unwrap()
                .path()
                .join("clip.json")
                .metadata()
                .unwrap()
                .len()
        })
        .sum();
    eprintln!("合計 {size} バイト");
}
#[test]
#[ignore]
fn video_3gb() {
    let t = Temp::new("video");
    let s = Shelf::open(t.0.join("clips"), "測定").unwrap();
    let id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    let dir = t.0.join(id);
    fs::create_dir(&dir).unwrap();
    let size = 3_u64 << 30;
    let mut file = fs::File::create_new(dir.join("original.mp4")).unwrap();
    for pos in [0, size / 2, size - 1] {
        file.seek(SeekFrom::Start(pos)).unwrap();
        file.write_all(&[1]).unwrap();
    }
    drop(file);
    fs::write(
        dir.join("info.json"),
        serde_json::to_vec(&json!({"id":id,"version":1,"ext":"mp4","size":size})).unwrap(),
    )
    .unwrap();
    // 同じ量をただ書くだけの時間と比べる。
    let start = Instant::now();
    let mut plain = fs::File::create_new(t.0.join("plain")).unwrap();
    let block = vec![1; 1 << 20];
    for _ in 0..size >> 20 {
        plain.write_all(&block).unwrap();
    }
    plain.sync_all().unwrap();
    eprintln!("ただ書くだけ {:?}", start.elapsed());
    let start = Instant::now();
    s.add(&t.0, id, id, None).unwrap();
    eprintln!("3GB {:?}", start.elapsed());
    assert_eq!(s.source(id).unwrap().metadata().unwrap().len(), size);
}

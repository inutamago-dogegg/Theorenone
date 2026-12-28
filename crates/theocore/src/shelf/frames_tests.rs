use super::*;

const A: &str = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const B: &str = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const C: &str = "cccccccc-cccc-cccc-cccc-cccccccccccc";

struct Temp(PathBuf);
impl Temp {
    fn new(label: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("shelf-frames-{}-{label}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }
    fn shelf(&self) -> Shelf {
        Shelf::open(self.0.join("clips"), "筆").unwrap()
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

fn request(id: &str, count: usize) -> Value {
    let rows: Vec<_> = (0..count)
        .map(|i| {
            let name = if i == 0 {
                "original.png".to_owned()
            } else {
                format!("frames/{:06}.png", count + 1 - i)
            };
            json!({"name":name,"size":2,"duration":i as f64+0.5,"unknown":[i,true]})
        })
        .collect();
    json!({"id":id,"offset":0,"info":{"version":1,"id":id,"ext":"png","size":2,"frames":rows,"future":42}})
}

fn send(root: &Path, mut req: Value) -> Value {
    for i in 0..req["info"]["frames"].as_array().unwrap().len() {
        if i > 0 {
            req["frame"] = json!(i);
        }
        stream::chunk(root, &req, &(i as u16).to_le_bytes()).unwrap();
    }
    serde_json::from_slice(&stream::finish(root, &req).unwrap()).unwrap()
}

fn verify(root: &Path, id: &str, clip: bool, info: &Value) {
    let seq = frames::Sequence::read(root, id, clip).unwrap();
    assert_eq!(seq.info["frames"], info["frames"]);
    assert_eq!(seq.info["future"], 42);
    assert!(seq.missing.is_empty());
    for (i, row) in seq.rows.iter().enumerate() {
        assert_eq!(
            fs::read(root.join(id).join(&row.name)).unwrap(),
            (i as u16).to_le_bytes()
        );
    }
}

#[test]
fn round_trip() {
    for count in [1, 2, 1000] {
        let t = Temp::new(&count.to_string());
        let s = t.shelf();
        let root = &t.0;
        let req = request(A, count);
        let info = &req["info"];
        if count == 1000 {
            assert!(encode(info).unwrap().len() > 65536);
        }
        send(root, req.clone());
        verify(root, A, false, info);
        s.add(root, A, A, None).unwrap();
        verify(&s.dir, A, true, info);
        s.copy(root, A, B).unwrap();
        verify(root, B, false, info);
        let item = json!({"snapshot":{"format":"theo-structure","version":1,"nodes":[{"citation":{"sourceId":B}}]}});
        let mut end = (0, 0);
        s.snapshot_with(root, B, item, None, &mut |a, b| {
            end = (a, b);
            true
        })
        .unwrap();
        assert_eq!(end, (count as u64 * 2, count as u64 * 2));
        verify(&s.dir.join(B).join("assets"), B, true, info);
        s.restore_asset(root, B, B, C).unwrap();
        verify(root, C, false, info);
    }
}

#[test]
fn reorder() {
    let t = Temp::new("order");
    let s = t.shelf();
    send(&t.0, request(A, 3));
    s.add(&t.0, A, A, None).unwrap();
    let (mut v, mark) = s.inspect(A).unwrap();
    for (key, value) in [
        ("size", json!(3)),
        ("name", json!("frames/000009.png")),
        ("duration", json!(0)),
    ] {
        let mut bad = v.clone();
        bad["frames"][1][key] = value;
        assert_eq!(s.update(A, &mark, bad), Err(Error::Invalid));
    }
    let mut short = v.clone();
    short["frames"].as_array_mut().unwrap().pop();
    assert_eq!(s.update(A, &mark, short), Err(Error::Invalid));
    v["frames"].as_array_mut().unwrap().swap(1, 2);
    v["frames"][1]["duration"] = json!(5);
    s.update(A, &mark, v).unwrap();
    let call = |req| transfer(&t.0, &s.dir, req, vec![], "筆").unwrap();
    assert_eq!(
        call(json!({"op":"readFrame","clip":true,"id":A,"index":1})),
        [2, 0]
    );
    let report: Value =
        serde_json::from_slice(&call(json!({"op":"frames","clip":true,"id":A}))).unwrap();
    assert_eq!(
        report,
        json!({"total":3,"missing":[],"items":[{"size":2,"duration":0.5},{"size":2,"duration":5},{"size":2,"duration":1.5}]})
    );
}

#[test]
fn incomplete() {
    let t = Temp::new("missing");
    let s = t.shelf();
    send(&t.0, request(A, 4));
    let dir = t.0.join(A);
    fs::remove_file(dir.join("frames/000004.png")).unwrap();
    fs::write(dir.join("frames/000003.png"), [0]).unwrap();
    let mut last = (0, 0);
    s.add_with(&t.0, A, A, None, &mut |a, b| {
        last = (a, b);
        true
    })
    .unwrap();
    assert_eq!(last, (4, 4));
    assert_eq!(s.frames(A).unwrap(), (4, vec![1, 2]));
    s.source(A).unwrap();
    for i in [1, 2] {
        assert!(matches!(s.frame(A, i), Err(Error::Missing(_))));
    }
    s.copy(&t.0, A, B).unwrap();
    assert_eq!(stream::frames(&t.0, B, false).unwrap(), (4, vec![1, 2]));
    fs::remove_dir_all(dir.join("frames")).unwrap();
    assert_eq!(stream::frames(&t.0, A, false).unwrap(), (4, vec![1, 2, 3]));
    let first = dir.join("original.png");
    fs::write(&first, [1]).unwrap();
    assert!(matches!(
        stream::frame(&t.0, A, false, 0),
        Err(Error::Corrupt(_))
    ));
    fs::remove_file(first).unwrap();
    assert!(matches!(
        stream::frames(&t.0, A, false),
        Err(Error::Corrupt(_))
    ));
}

#[test]
fn invalid_input() {
    let t = Temp::new("invalid");
    let mut r = request(A, 3);
    for name in [
        "original.png",
        "../000002.png",
        "frames/../000002.png",
        "/frames/000002.png",
        "C:/000002.png",
        "frames/00002.png",
        "frames/0000002.png",
        "frames/00000a.png",
        "frames/000002.png",
        "frames/000003.jpg",
        "frames/000003.PNG",
        "Frames/000003.png",
        r"frames\000003.png",
    ] {
        r["info"]["frames"][1]["name"] = json!(name);
        assert_eq!(
            stream::chunk(&t.0, &r, &[1, 2]),
            Err(Error::Invalid),
            "{name}"
        );
    }
    let mut r = request(A, 2);
    r["info"]["frames"][1]["size"] = json!(stream::MAX);
    assert_eq!(stream::chunk(&t.0, &r, &[1, 2]), Err(Error::Invalid));
    assert_eq!(
        stream::chunk(&t.0, &request(A, 10001), &[1, 2]),
        Err(Error::Invalid)
    );
    let mut r = request(A, 2);
    stream::chunk(&t.0, &r, &[1, 2]).unwrap();
    assert_eq!(stream::finish(&t.0, &r), Err(Error::Invalid));
    r["frame"] = json!(1);
    stream::chunk(&t.0, &r, &[1]).unwrap();
    assert_eq!(stream::finish(&t.0, &r), Err(Error::Invalid));
    r["offset"] = json!(1);
    stream::chunk(&t.0, &r, &[2]).unwrap();
    let part = t.0.join(format!(".{A}.part"));
    for file in ["extra", "frames/000003.png"] {
        fs::write(part.join(file), [1]).unwrap();
        assert_eq!(stream::finish(&t.0, &r), Err(Error::Invalid));
        fs::remove_file(part.join(file)).unwrap();
    }
    stream::finish(&t.0, &r).unwrap();
    r["info"]["frames"][0]["name"] = json!("original.PNG");
    fs::write(t.0.join(A).join("info.json"), encode(&r["info"]).unwrap()).unwrap();
    assert!(matches!(
        stream::frames(&t.0, A, false),
        Err(Error::Corrupt(_))
    ));
}

#[test]
fn existing() {
    let t = Temp::new("existing");
    send(&t.0, request(A, 2));
    let mut r = request(B, 2);
    r["existing"] = json!([A]);
    assert_eq!(send(&t.0, r.clone()), json!({"duplicate":A}));
    fs::write(t.0.join(A).join("frames/000002.png"), [2, 0]).unwrap();
    assert_eq!(send(&t.0, r), json!({}));
    let mut r = request(C, 1);
    r["existing"] = json!([A, B]);
    assert_eq!(send(&t.0, r), json!({}));
}

#[test]
fn a_refused_finish_can_be_tried_again() {
    let t = Temp::new("again");
    let r = request(A, 3);
    for i in 0..3_u16 {
        let mut part = r.clone();
        if i > 0 {
            part["frame"] = json!(i);
        }
        stream::chunk(&t.0, &part, &i.to_le_bytes()).unwrap();
    }
    // 行き先の名前がふさがっている間は断られる。届いた絵は残る。
    fs::create_dir(t.0.join(A)).unwrap();
    for _ in 0..2 {
        assert!(matches!(stream::finish(&t.0, &r), Err(Error::Exists(_))));
    }
    fs::remove_dir(t.0.join(A)).unwrap();
    stream::finish(&t.0, &r).unwrap();
    verify(&t.0, A, false, &r["info"]);
}

#[test]
fn stop_during_copy() {
    let t = Temp::new("stop");
    let s = t.shelf();
    send(&t.0, request(A, 3));
    // 消すのは最後に写す一枚。間の一枚に時間がかかると、消えたと分かる前にもう一度知らせが来る。
    for (cancel, slow) in [(true, false), (true, true), (false, true), (false, false)] {
        let missing = t.0.join(A).join("frames/000002.png");
        let kept = fs::read(&missing).unwrap();
        let mut told = Vec::new();
        let mut tell = |done, total| {
            told.push((done, total));
            if told.len() == 1 && !cancel {
                fs::remove_file(&missing).unwrap();
            }
            if slow {
                std::thread::sleep(std::time::Duration::from_millis(120));
            }
            !cancel
        };
        let mut watch = Watch::new(Some(&mut tell));
        watch.last -= std::time::Duration::from_secs(1);
        let result = stream::copy(&t.0, &s.dir, A, B, Some(("筆", None)), &mut watch, true);
        if cancel {
            assert_eq!(result, Err(Error::Cancelled));
        } else {
            assert!(matches!(result, Err(Error::Missing(_))));
        }
        assert_eq!(told[0], (2, 6));
        if cancel {
            assert_eq!(told.len(), 1);
        } else if slow || told.len() > 1 {
            assert_eq!(told[1..], [(4, 6)]);
        }
        assert!(!s.dir.join(B).exists() && !s.dir.join(format!(".{B}.part")).exists());
        fs::write(&missing, kept).unwrap();
    }
}

#[test]
fn interrupted() {
    if let Some(dir) = std::env::var_os("SHELF_FRAMES_CHILD") {
        let root = PathBuf::from(dir);
        assert_eq!(root.parent().unwrap(), std::env::temp_dir());
        assert!(
            root.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("shelf-frames-")
        );
        Shelf::open(root.join("clips"), "筆")
            .unwrap()
            .add(&root, A, B, None)
            .unwrap();
        panic!("中断できなかった");
    }
    for step in [
        "frame",
        "original",
        "writing",
        "info",
        "before",
        "published",
    ] {
        let t = Temp::new(step);
        send(&t.0, request(A, 3));
        let s = t.shelf();
        let code = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "shelf::frames_tests::interrupted"])
            .env("SHELF_FRAMES_CHILD", &t.0)
            .env("REF_COPY_TEST", &s.dir)
            .env("REF_COPY_STEP", step)
            .status()
            .unwrap()
            .code();
        assert_eq!(code, Some(73));
        if step == "published" {
            verify(&s.dir, B, true, &request(A, 3)["info"]);
        } else {
            assert!(!s.dir.join(B).exists());
        }
    }
}

#[cfg(any(unix, windows))]
#[test]
fn linked_frames() {
    let t = Temp::new("link");
    send(&t.0, request(A, 2));
    let dir = t.0.join(A).join("frames");
    let target = t.0.join("other");
    fs::rename(&dir, &target).unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(&target, &dir).unwrap();
    #[cfg(windows)]
    if let Err(e) = std::os::windows::fs::symlink_dir(&target, &dir) {
        if e.raw_os_error() == Some(1314) {
            return;
        }
        panic!("{e}");
    }
    assert!(matches!(
        stream::frames(&t.0, A, false),
        Err(Error::Link(_))
    ));
    assert!(matches!(
        stream::frame(&t.0, A, false, 1),
        Err(Error::Link(_))
    ));
    assert!(matches!(
        t.shelf().add(&t.0, A, B, None),
        Err(Error::Link(_))
    ));
}

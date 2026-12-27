use super::*;
fn publish(root: &Path, id: &str, clip: bool, info: &Value, bytes: &[u8]) -> Result<()> {
    if clip {
        let from = root.with_extension("input");
        publish(&from, id, false, info, bytes)?;
        let extra = Some(("other", None));
        return stream::copy(&from, root, id, id, extra, &mut Watch::new(None), true);
    }
    let req = json!({"id":id,"info":info,"offset":0});
    stream::chunk(root, &req, bytes)?;
    stream::finish(root, &req).map(|_| ())
}

fn run(root: &Path, clips: &Path, req: Value, bytes: Vec<u8>) -> Result<Vec<u8>> {
    transfer(root, clips, req, bytes, "other")
}
const ID: &str = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
pub(super) fn interrupt(root: &Path, step: &str) {
    if std::env::var_os("REF_COPY_TEST").as_deref() == Some(root.as_os_str())
        && std::env::var("REF_COPY_STEP").as_deref() == Ok(step)
    {
        std::process::exit(73);
    }
}
#[test]
fn interrupted_copy() {
    if let Some(dir) = std::env::var_os("REF_COPY_TEST") {
        let root = std::path::PathBuf::from(dir);
        assert_eq!(root.parent(), Some(std::env::temp_dir().as_path()));
        assert!(
            root.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("ref-interrupt-")
        );
        if std::env::var("REF_COPY_STEP").as_deref() == Ok("snapshot") {
            run(&root,&root,json!({"op":"snapshot","id":ID,"item":{"snapshot":{"format":"theo-structure","version":1,"nodes":[{}]}}}),vec![]).unwrap();
            panic!();
        }
        let info = json!({"version":1,"ext":"txt","size":3,"id":ID});
        publish(
            &root,
            ID,
            std::env::var_os("REF_TEST_CLIP").is_some(),
            &info,
            b"abc",
        )
        .unwrap();
        panic!("expected interruption");
    }
    for clip in [false, true] {
        for step in ["original", "info", "published", "snapshot"] {
            if clip && step == "snapshot" {
                continue;
            }
            let root = std::env::temp_dir().join(format!(
                "ref-interrupt-{}-{step}-{clip}",
                std::process::id()
            ));
            fs::create_dir(&root).unwrap();
            if clip {
                fs::create_dir(root.with_extension("input")).unwrap();
            }
            let mut cmd = std::process::Command::new(std::env::current_exe().unwrap());
            cmd.args(["--exact", "shelf::tests::interrupted_copy"])
                .env("REF_COPY_TEST", &root)
                .env("REF_COPY_STEP", step);
            if clip {
                cmd.env("REF_TEST_CLIP", "1");
            }
            assert_eq!(cmd.status().unwrap().code(), Some(73));
            if step == "published" {
                assert_eq!(load(&root, ID, clip).unwrap().1, b"abc")
            } else {
                assert!(!root.join(ID).exists())
            }
            if clip {
                fs::remove_dir_all(root.with_extension("input")).unwrap();
            }
            fs::remove_dir_all(root).unwrap();
        }
    }
}
#[test]
fn portable_snapshot() {
    let base = std::env::temp_dir().join(format!("portable-shelf-{}", std::process::id()));
    fs::create_dir(&base).unwrap();
    let shelf = base.join("collection");
    let src = base.join("first");
    let dst = base.join("second");
    let other = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    let meta = json!({"version":1,"id":ID,"ext":"txt","size":3});
    publish(&src, ID, false, &meta, b"abc").unwrap();
    let mut req = json!({"op":"snapshot","id":ID,"item":{"title":"public","memo":"secret","tags":["地図"],"snapshot":{"format":"theo-structure","version":1,"nodes":[{"type":"novel","citation":{"sourceId":ID}}],"edges":[{"kind":"novel-link"}]}}});
    transfer(&src, &shelf, req.clone(), vec![], "Sketch").unwrap();
    let list = run(&dst, &shelf, json!({"op":"list"}), vec![]).unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&list).unwrap()[0]["catalog"]["tags"][0],
        "地図"
    );
    assert!(!String::from_utf8(list).unwrap().contains("secret"));
    fs::remove_dir_all(&src).unwrap();
    let saved = metadata(&shelf, ID, true).unwrap();
    assert_eq!(saved["tool"], "Sketch");
    assert_eq!(saved["snapshot"], req["item"]["snapshot"]);
    run(
        &dst,
        &shelf,
        json!({"op":"restoreAsset","id":ID,"source":ID,"newId":other}),
        vec![],
    )
    .unwrap();
    assert_eq!(load(&dst, other, false).unwrap().1, b"abc");
    req["item"]["memo"] = json!("changed");
    assert!(run(&dst, &shelf, req, vec![]).is_err());
    assert_eq!(metadata(&shelf, ID, true).unwrap(), saved);
    fs::remove_dir_all(base).unwrap();
}
#[test]
fn independent_clips() {
    let base = std::env::temp_dir().join(format!("ref-clips-{}", std::process::id()));
    fs::create_dir(&base).unwrap();
    let a = base.join("A");
    let b = base.join("B");
    let clips = base.join("clips");
    let clip = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    let info = json!({"version":1,"id":ID,"ext":"txt","size":3,"title":"note"});
    publish(&a, ID, false, &info, b"abc").unwrap();
    run(
        &a,
        &clips,
        json!({"op":"copy","id":ID,"newId":clip}),
        vec![],
    )
    .unwrap();
    fs::remove_dir_all(a).unwrap();
    run(
        &b,
        &clips,
        json!({"op":"copy","clip":true,"id":clip,"newId":ID}),
        vec![],
    )
    .unwrap();
    for op in ["hide", "show"] {
        run(&b, &clips, json!({"op":op,"id":clip}), vec![]).unwrap();
        let items: Value =
            serde_json::from_slice(&run(&b, &clips, json!({"op":"list"}), vec![]).unwrap())
                .unwrap();
        assert_eq!(items[0]["removed"], op == "hide");
        assert_eq!(load(&b, ID, false).unwrap().1, b"abc");
    }
    fs::remove_dir_all(base).unwrap();
}
#[test]
fn copy_before_index() {
    let root = std::env::temp_dir().join(format!("sources-{}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    let info = json!({"version":1,"id":id,"ext":"txt","size":3});
    publish(&root, id, false, &info, b"abc").unwrap();
    assert!(publish(&root, id, false, &info, b"xyz").is_err());
    assert_eq!(load(&root, id, false).unwrap().1, b"abc");
    assert!(load(&root, "..", false).is_err());
    fs::write(root.join(id).join("original.txt"), b"x").unwrap();
    assert!(load(&root, id, false).is_err());
    fs::remove_dir_all(root).unwrap();
}

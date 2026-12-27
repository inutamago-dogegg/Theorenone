mod common;
use common::*;
use std::{fs, io::ErrorKind, path::Path};

#[test]
fn distributed_files_match() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    if matches!(root.join("ORIGIN.json").symlink_metadata(),Err(e) if e.kind()==ErrorKind::NotFound)
    {
        return;
    }
    let changed = differences(root, &read(root).unwrap()).unwrap();
    assert!(changed.is_empty(), "{changed:?}");
}
#[test]
fn detects_all_changes_except_line_endings_and_target() {
    let tmp = Temp::new();
    let root = &tmp.0;
    fs::write(root.join("a"), b"x\r\ny\r").unwrap();
    fs::write(root.join("b"), "b").unwrap();
    let expected = Origin {
        repository: "repo".into(),
        commit: "abc".into(),
        files: scan(root).unwrap(),
    };
    fs::write(
        root.join("ORIGIN.json"),
        serde_json::to_vec(&expected).unwrap(),
    )
    .unwrap();
    fs::create_dir(root.join("target")).unwrap();
    fs::write(root.join("target/build"), "").unwrap();
    fs::write(root.join("a"), b"x\ny\r").unwrap();
    assert!(differences(root, &read(root).unwrap()).unwrap().is_empty());
    fs::write(root.join("a"), "x\ny").unwrap();
    fs::remove_file(root.join("b")).unwrap();
    fs::write(root.join("c"), "c").unwrap();
    assert_eq!(
        differences(root, &expected)
            .unwrap()
            .into_iter()
            .collect::<Vec<_>>(),
        ["a", "b", "c"]
    );
}

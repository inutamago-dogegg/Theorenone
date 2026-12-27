#![cfg(feature = "store")]
use std::fs;
use theocore::store::*;
mod store_support;
use store_support::*;

#[test]
fn raw_stamp_and_conflict() {
    let p = Folder::new();
    let mut first = Store::create(&p, L, data(false)).unwrap();
    let before = first.stamp();
    let mut other = open(&p).unwrap();
    let mut canonical = data(false);
    canonical.insert("extra.json".into(), "整形".into());
    first.adopt(data(false), canonical.clone()).unwrap();
    first.save(canonical).unwrap();
    assert_eq!(first.stamp(), stamp(L, &data(false)));
    other.save(data(true)).unwrap();
    let after = other.stamp();
    let changed = [
        "cards/1",
        "cards/2",
        "cards/3",
        "graph.json",
        "project.json",
    ]
    .map(String::from)
    .to_vec();
    for s in [&mut first, &mut other] {
        let err = s
            .commit_request(&before, "a", "b", None, data(false), String::new())
            .unwrap_err();
        assert!(
            matches!(err, Error::Stale { current, changed: Some(names) } if current == after && names == changed)
        );
        assert!(matches!(
            s.commit_request("?", "a", "b", None, data(false), String::new()),
            Err(Error::Stale { changed: None, .. })
        ));
    }
    assert!(!p.join(L.workspace).join("state.json").exists());
}

#[test]
fn writer_records_without_notification() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    s.on_commit(|_| Err(Error::Stopped));
    let w = Writer::start(s).unwrap();
    w.submit(|s| {
        let mark = s.stamp();
        let reply = s.commit_request(&mark, "a", "b", None, data(false), "原文".into())?;
        assert_eq!(reply.stamp, mark);
        assert_eq!(reply.result, "原文");
        assert_eq!(
            s.commit_request("古い", "a", "b", None, data(true), String::new())?,
            reply
        );
        assert!(matches!(
            s.commit_request("古い", "a", "c", None, data(true), String::new()),
            Err(Error::RequestMismatch)
        ));
        assert!(matches!(
            s.commit_request(&mark, "big", "b", None, data(true), "x".repeat(256 * 1024)),
            Err(Error::RequestTooLarge)
        ));
        assert_eq!(
            s.request_status("big", Some(u64::MAX))?,
            RequestStatus::NotConfirmed
        );
        Ok(())
    })
    .unwrap()
    .wait()
    .unwrap();
    w.close().unwrap();
    assert_eq!(open(&p).unwrap().raw(), &data(false));
}

#[test]
fn damaged_missing_and_future() {
    for bytes in [None, Some(&b"\xff"[..]), Some(&br#"{"format":2}"#[..])] {
        let p = Folder::new();
        Store::create(&p, L, data(false)).unwrap();
        let dir = p.join(L.workspace);
        let path = dir.join("state.json");
        if let Some(b) = bytes {
            fs::write(&path, b).unwrap();
        }
        let mut s = open(&p).unwrap();
        assert_eq!(s.request_status("x", None).unwrap(), RequestStatus::Unknown);
        s.save(data(true)).unwrap();
        assert_eq!(open(&p).unwrap().raw(), &data(true));
        if s.branch_status() == BranchStatus::Newer {
            assert!(matches!(
                s.commit_request(&s.stamp(), "x", "b", None, data(false), String::new()),
                Err(Error::Newer(_))
            ));
            assert_eq!(fs::read(path).unwrap(), bytes.unwrap());
        } else {
            assert!(!path.exists());
            if let Some(b) = bytes {
                assert_eq!(fs::read(dir.join("damaged-state-1.json")).unwrap(), b);
            }
            // 作り直した後も、失われた記録の番号を「確定していない」と答えない。
            s.commit_request(&s.stamp(), "new", "b", None, data(false), String::new())
                .unwrap();
            for time in [None, Some(1)] {
                assert_eq!(s.request_status("x", time).unwrap(), RequestStatus::Unknown);
            }
            assert!(matches!(
                s.request_status("new", None).unwrap(),
                RequestStatus::Confirmed(_)
            ));
        }
    }
}

#[test]
fn backups_and_extensions() {
    let p = Folder::new();
    Store::create(&p, L, data(false)).unwrap();
    let dir = p.join(L.workspace);
    let name = format!("{}/state.json", L.workspace);
    let path = p.join(&name);
    let original = r#"{"format":1,"branch":"000001-7c1e09aa","views":{"a":{"view.json":"視点"}},"requests":[{"id":"old","body":"b","stamp":"s","result":"r","time":4102444800000,"more":1}],"other":[42]}"#;
    fs::write(&path, original).unwrap();
    let mut s = open(&p).unwrap();
    assert_eq!(s.refresh([name.as_str()]).unwrap(), (data(false), vec![]));
    assert_eq!(s.canonical(), &data(false));
    assert_eq!(s.branch_status(), BranchStatus::Unknown);
    assert_eq!(
        s.request_status("missing", None).unwrap(),
        RequestStatus::Unknown
    );
    s.commit_request(&s.stamp(), "id", "b", None, data(true), "結果".into())
        .unwrap();
    let saved = fs::read(&path).unwrap();
    let value: serde_json::Value = serde_json::from_slice(&saved).unwrap();
    assert_eq!(value["branch"], "000001-7c1e09aa");
    assert_eq!(value["views"]["a"]["view.json"], "視点");
    assert_eq!(value["other"][0], 42);
    assert!(
        value["requests"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["more"] == 1)
    );
    let backup =
        || serde_json::from_slice::<Files>(&fs::read(dir.join("previous.json")).unwrap()).unwrap();
    assert_eq!(backup()[&name], original);
    let restore = |after: bool| {
        Store::restore(&p, L, |prev, _| {
            assert_eq!(prev, &data(!after));
            Ok(data(after).into_keys().collect())
        })
        .unwrap()
    };
    restore(true);
    assert_eq!(fs::read_to_string(&path).unwrap(), original);
    let mut s = open(&p).unwrap();
    s.save(data(true)).unwrap();
    assert!(!backup().contains_key(&name));
    assert_eq!(fs::read_to_string(&path).unwrap(), original);
    fs::write(&path, &saved).unwrap();
    restore(true);
    assert_eq!(fs::read(path).unwrap(), saved);
    assert_eq!(open(&p).unwrap().raw(), &data(false));
}

#[test]
fn expired_request_leaves_work_untouched() {
    let p = Folder::new();
    let mut s = Store::create(&p, L, data(false)).unwrap();
    assert!(matches!(
        s.commit_request(&s.stamp(), "old", "b", Some(0), data(true), String::new()),
        Err(Error::RequestExpired)
    ));
    assert_eq!(open(&p).unwrap().raw(), &data(false));
    assert!(!p.join(L.workspace).join("state.json").exists());
}

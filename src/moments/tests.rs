use super::*;
use std::time::Duration;

const KEY: &str = "0123456789abcdef0123456789abcdef";
const ID: &str = "00000000-0000-0000-0000-000000000001";
fn setup() -> (Temp, Moments) {
    let tmp = Temp(std::env::temp_dir().join(Uuid::new_v4().to_string()));
    let m = Moments {
        dir: tmp.0.join("clips"),
        root: tmp.0.join("app"),
    };
    fs::create_dir_all(m.root.join("assets")).unwrap();
    (tmp, m)
}
fn asset(m: &Moments, rate: u32, frames: u32) -> Vec<u8> {
    let mut bytes = b"RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0".to_vec();
    bytes.extend(rate.to_le_bytes());
    bytes.extend((rate * 3).to_le_bytes());
    bytes.extend(b"\x03\0\x18\0LIST\x03\0\0\0abc\0data");
    bytes.extend((frames * 3).to_le_bytes());
    let data: Vec<_> = (0..frames * 3).map(|i| (i % 251) as u8).collect();
    bytes.extend(&data);
    if frames % 2 == 1 {
        bytes.push(0)
    }
    let size = bytes.len() as u32 - 8;
    bytes[4..8].copy_from_slice(&size.to_le_bytes());
    fs::write(m.root.join(format!("assets/{KEY}.wav")), bytes).unwrap();
    data
}
fn row() -> Value {
    json!({"key":KEY,"uuid":ID,"name":"音","a":1,"b":44101,"impression":"広い","other":{"x":0.1234567890123456}})
}
fn move_all(m: &Moments, raw: &str) -> Value {
    let list = m.list(raw);
    m.run("move", &json!({"raw":raw,"ids":list["legacy"]}))
        .unwrap()
}
#[test]
fn samples() {
    for (rate, frames, a, b, first, last) in [
        (44100, 44101, 1i32, 99999i32, 1usize, 44101usize),
        (48000, 50001, 1, 44101, 1, 48002),
        (8000, 500000, 44100, 90 * 44100, 8000, 488000),
    ] {
        let (_tmp, m) = setup();
        let data = asset(&m, rate, frames);
        let mut r = row();
        r["a"] = json!(a);
        r["b"] = json!(b);
        m.publish(&r, None, &json!("2026-01-01T00:00:00.000Z"))
            .unwrap();
        let wav = fs::read(m.dir.join(ID).join("original.wav")).unwrap();
        assert_eq!(
            &wav[44..44 + (last - first) * 3],
            &data[first * 3..last * 3]
        );
        assert_eq!(
            u32::from_le_bytes(wav[40..44].try_into().unwrap()) as usize,
            (last - first) * 3
        );
        assert_eq!(
            m.inspect(ID, false).unwrap()["excerpt"]["b"],
            b.min(a + 60 * 44100)
                .min((frames as u64 * 44100).div_ceil(rate as u64) as i32)
        );
    }
}
#[test]
fn generations() {
    let (_tmp, m) = setup();
    asset(&m, 44100, 1000);
    let mut early = row();
    early.as_object_mut().unwrap().remove("uuid");
    let mut analyzed = row();
    analyzed.as_object_mut().unwrap().extend(json!({"parts":{"version":1,"corrections":[]},"corrections":{"harmony":"試作"},"method":"energy","estimates":{"x":2},"estimated":{"offset":0.5},"profile":[1,2,3,4],"rms":0.2,"width":0.1}).as_object().unwrap().clone());
    let mut named = row();
    named["rangeName"] = json!("最初");
    named["estimated"] = json!({});
    let mut current = analyzed.clone();
    current["songBeat"] = json!({"offset":0.7});
    current["uuid"] = json!("bad");
    let rows = vec![
        early.clone(),
        analyzed,
        named,
        current,
        early,
        json!({"key":KEY,"a":0}),
        json!({"key":"ffffffffffffffffffffffffffffffff","a":0,"b":1}),
        Value::Null,
    ];
    let raw = serde_json::to_string(&rows).unwrap();
    let list = m.list(&raw);
    assert_eq!(list["items"].as_array().unwrap().len(), rows.len());
    assert_eq!(move_all(&m, &raw)["stuck"].as_array().unwrap().len(), 3);
    assert_eq!(m.list(&raw)["legacy"], list["legacy"]);
    for (i, original) in rows.iter().enumerate() {
        let id = &list["legacy"][i];
        let mut got = m.run("open", &json!({"raw":raw,"id":id})).unwrap();
        for k in ["mark", "excerpt"] {
            got.as_object_mut().unwrap().remove(k);
        }
        let mut expected = if original.is_null() {
            json!({"original":null})
        } else {
            original.clone()
        };
        expected["uuid"] = id.clone();
        assert_eq!(got, expected);
        assert_eq!(m.list(&raw)["items"][i]["uuid"], *id);
    }
    fs::write(m.dir.join(ID).join("clip.json"), "bad").unwrap();
    let list = m.list(&raw);
    assert_eq!(list["unreadable"], 1);
    assert_eq!(list["items"].as_array().unwrap().len(), rows.len());
    assert!(!list["pending"].as_array().unwrap().contains(&json!(ID)));
}
#[test]
fn interrupted_and_removed() {
    let (_tmp, m) = setup();
    asset(&m, 44100, 100);
    let raw = json!([row()]).to_string();
    let old = m.root.join(format!(".moment-{ID}"));
    fs::create_dir(&old).unwrap();
    File::create(old.join("unused")).unwrap();
    let fresh = m.root.join(format!(".moment-{}", Uuid::new_v4()));
    m.clean(SystemTime::now() + Duration::from_secs(90001));
    assert!(!old.exists());
    fs::create_dir(&fresh).unwrap();
    fs::create_dir_all(m.dir.join(format!(".{ID}.part"))).unwrap();
    move_all(&m, &raw);
    assert!(fresh.exists());
    fs::remove_file(m.root.join("moments.json")).unwrap();
    move_all(&m, &raw);
    assert_eq!(m.shelf().unwrap().list().unwrap().items.len(), 1);
    m.shelf().unwrap().hide(ID).unwrap();
    move_all(&m, &raw);
    assert_eq!(m.list(&raw)["items"], json!([]));
    fs::remove_dir_all(&m.dir).unwrap();
    move_all(&m, &raw);
    assert!(!m.dir.exists());
}
#[test]
fn rename_merges() {
    let (_tmp, m) = setup();
    asset(&m, 44100, 100);
    m.publish(&row(), None, &json!("2026-01-01T00:00:00.000Z"))
        .unwrap();
    let shelf = m.shelf().unwrap();
    let (mut info, seen) = shelf.inspect(ID).unwrap();
    info["foreign"] = json!([3]);
    shelf.update(ID, &seen, info).unwrap();
    let mut q = json!({"seen":seen,"before":"","name":"甲"});
    let saved = m.rename(ID, &q).unwrap();
    let (mut info, mark) = shelf.inspect(ID).unwrap();
    assert_eq!(info["foreign"], json!([3]));
    info["title"] = json!("乙");
    shelf.update(ID, &mark, info).unwrap();
    q["seen"] = saved["mark"].clone();
    q["before"] = json!("甲");
    q["name"] = json!("");
    let conflict = m.rename(ID, &q).unwrap();
    assert_eq!(conflict["conflict"], "乙");
    q["seen"] = conflict["mark"].clone();
    assert!(m.rename(ID, &q).unwrap().get("rangeName").is_none());
    assert_eq!(shelf.info(ID).unwrap()["title"], title(&row()));
}
#[test]
fn state_and_failures() {
    let (_tmp, m) = setup();
    let raw = json!([row()]).to_string();
    let q = json!({"raw":raw,"id":ID,"name":"音の頭"});
    m.run("rename", &q).unwrap();
    assert_eq!(m.list(&raw)["items"][0]["rangeName"], "音の頭");
    m.run("hide", &q).unwrap();
    assert_eq!(m.list(&raw)["items"], json!([]));
    let path = m.root.join("moments.json");
    fs::write(&path, "!").unwrap();
    assert_eq!(m.list(&raw)["items"][0]["uuid"], ID);
    assert!(!path.exists());
    fs::write(&path, r#"{"version":2}"#).unwrap();
    assert_eq!(m.list(&raw)["pending"], json!([]));
    assert_eq!(m.run("move", &q), Err(NEWER));
    assert_eq!(fs::read_to_string(&path).unwrap(), r#"{"version":2}"#);
    fs::remove_file(path).unwrap();
    asset(&m, 44100, 100);
    let mut state = State::load(&m.root).unwrap();
    assert_eq!(
        m.migrate(&mut state, &[row()], &json!([ID]), false, 0)
            .unwrap(),
        json!({"full":true})
    );
    assert!(!m.dir.exists());
    fs::write(&m.dir, "x").unwrap();
    let list = m.list(&raw);
    assert!(list["problem"].is_string());
    assert_eq!(list["items"][0]["uuid"], ID);
}

#[test]
fn other_tool_and_different_source_keep_their_ids() {
    for foreign in [true, false] {
        let (_tmp, m) = setup();
        asset(&m, 44100, 100);
        let mut saved = row();
        saved["a"] = json!(3);
        m.publish(&saved, None, &json!("2026-01-01T00:00:00.000Z"))
            .unwrap();
        let path = m.dir.join(ID).join("clip.json");
        let mut info = m.shelf().unwrap().info(ID).unwrap();
        if foreign {
            info["tool"] = json!("other")
        }
        fs::write(&path, serde_json::to_vec(&info).unwrap()).unwrap();
        let raw = json!([row()]).to_string();
        let id = m.list(&raw)["pending"][0].clone();
        assert_ne!(id, ID);
        assert_eq!(move_all(&m, &raw)["moved"][0], id);
        assert_eq!(m.list(&raw)["legacy"][0], id);
        assert_eq!(m.shelf().unwrap().info(ID).unwrap(), info);
        assert_eq!(m.shelf().unwrap().list().unwrap().items.len(), 2);
    }
}
#[test]
fn invalid_audio_and_unknown_state() {
    let (_tmp, m) = setup();
    let raw = json!([row()]).to_string();
    let path = m.root.join("moments.json");
    fs::write(
        &path,
        json!({"version":1,"moved":[],"kept":{(ID):{"extra":3}},"other":4}).to_string(),
    )
    .unwrap();
    fs::write(m.root.join(format!("assets/{KEY}.wav")), b"RIFF").unwrap();
    assert_eq!(
        m.publish(&row(), None, &json!("2026-01-01T00:00:00.000Z")),
        Err(CUT)
    );
    m.run("rename", &json!({"raw":raw,"id":ID,"name":"残す"}))
        .unwrap();
    asset(&m, 44100, 200);
    move_all(&m, &raw);
    let state = State::load(&m.root).unwrap();
    assert_eq!(state.value["other"], 4);
    assert_eq!(state.value["kept"][ID]["extra"], 3);
    assert_eq!(m.inspect(ID, true).unwrap()["rangeName"], "残す");
    let mut empty = row();
    empty["b"] = json!(1);
    assert!(wave::Cut::plan(&m.root, &empty).is_none());
}
#[test]
fn size_limit() {
    let mut info = json!({"theorenone":{"record":{"estimates":"x".repeat(8*1024*1024),"estimated":3,"corrections":[1],"unknown":5}}});
    fit(&mut info).unwrap();
    assert_eq!(
        info[TOOL]["record"],
        json!({"estimated":3,"corrections":[1],"unknown":5})
    );
    info[TOOL]["record"]["unknown"] = json!("x".repeat(8 * 1024 * 1024));
    assert_eq!(fit(&mut info), Err(LARGE));
}

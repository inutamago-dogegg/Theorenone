//! One locked read/modify/replace per collection (or archived score).
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
struct Row {
    id: String,
    value: Value,
}
#[derive(Serialize, Deserialize)]
struct Records {
    version: u64,
    rows: Vec<Row>,
    imported: HashSet<String>,
    source: String,
}
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Change {
    probe: bool,
    key: String,
    put: Vec<Row>,
    remove: Vec<Row>,
    legacy: Vec<Row>,
    source: Option<String>,
}

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}
fn location(root: &Path, kind: &str, key: &str) -> io::Result<PathBuf> {
    let file = match kind {
        "preferences" => "preferences",
        "voiceLibrary" => "voiceLibrary",
        "insertChains" => "insertChains",
        "soundStars" => "soundStars",
        "soundRecent" => "soundRecent",
        "presets" => "presets",
        "tags" => "tags",
        "scores" if !key.is_empty() && key.len() <= 100 => {
            let encoded = key.bytes().map(|b| format!("{b:02x}")).collect::<String>();
            return Ok(root.join("scores").join(format!("s-{encoded}.json")));
        }
        _ => return Err(invalid()),
    };
    Ok(root.join(format!("{file}.json")))
}
fn valid(kind: &str, key: &str, row: &Row) -> bool {
    let v = &row.value;
    let matches = |field: &str| v[field].as_str() == Some(row.id.as_str());
    !row.id.is_empty()
        && match kind {
            "preferences" => matches("uuid") && v["text"].is_string(),
            "voiceLibrary" => v["name"].is_string() && v["voice"].is_u64(),
            "insertChains" => {
                matches("name")
                    && v["effects"]
                        .as_array()
                        .is_some_and(|a| a.iter().all(Value::is_object))
            }
            "presets" => matches("name") && v["layout"].is_object(),
            "soundStars" | "soundRecent" => v.as_str() == Some(row.id.as_str()),
            "scores" => {
                row.id == key && matches("id") && v["text"].is_string() && v["start"].is_number()
            }
            "tags" => v.is_string(),
            _ => false,
        }
}
impl Records {
    fn merge(&mut self, kind: &str, key: &str, mut c: Change) -> io::Result<bool> {
        if !c.put.iter().chain(&c.remove).all(|r| valid(kind, key, r)) {
            return Err(invalid());
        }
        let mut changed = false;
        if let Some(source) = c.source {
            if self.source != source {
                self.source = source;
                changed = true;
            }
            let mut ids: HashSet<_> = self.rows.iter().map(|r| r.id.clone()).collect();
            let mut added = Vec::new();
            for row in c.legacy {
                if valid(kind, key, &row) && self.imported.insert(row.id.clone()) {
                    changed = true;
                    if ids.insert(row.id.clone()) {
                        added.push(row)
                    }
                }
            }
            if matches!(kind, "preferences" | "insertChains" | "soundRecent") {
                self.rows.splice(..0, added);
            } else {
                self.rows.extend(added)
            }
        }
        // A stale delete cannot erase an intervening edit. An edit can recreate a deleted row.
        for row in c.remove {
            if let Some(i) = self.rows.iter().position(|r| r == &row) {
                self.rows.remove(i);
                changed = true;
            }
        }
        if matches!(kind, "soundRecent" | "preferences" | "insertChains") {
            c.put.reverse()
        }
        for row in c.put {
            changed = true;
            let pos = self.rows.iter().position(|r| r.id == row.id);
            if kind == "soundRecent"
                || kind == "insertChains"
                || (kind == "preferences" && pos.is_none())
            {
                if let Some(i) = pos {
                    self.rows.remove(i);
                }
                self.rows.insert(0, row);
            } else if let Some(i) = pos {
                self.rows[i] = row
            } else {
                self.rows.push(row)
            }
        }
        if kind == "soundRecent" {
            self.rows.truncate(24)
        }
        Ok(changed)
    }
}
fn replace(path: &Path, old: Option<&[u8]>, bytes: &[u8]) -> io::Result<()> {
    theocore::history::replace_file(path, old, bytes)
        .map_err(|_| io::Error::other("record replacement failed"))
}
fn load(path: &Path, kind: &str, key: &str) -> io::Result<Option<(Records, Vec<u8>)>> {
    let bytes = match fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e),
    };
    let data: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let future = data["version"].as_u64().is_some_and(|n| n > 1);
    if let Ok(doc) = serde_json::from_value::<Records>(data) {
        let mut ids = HashSet::new();
        if doc.version >= 1
            && (kind != "soundRecent" || doc.rows.len() <= 24)
            && doc
                .rows
                .iter()
                .all(|r| valid(kind, key, r) && ids.insert(r.id.clone()))
        {
            return Ok(Some((doc, bytes)));
        }
    }
    if future {
        return Err(invalid());
    }
    for n in 0.. {
        let bad = path.with_extension(format!(
            "{}.bad-{n}",
            path.extension().unwrap().to_string_lossy()
        ));
        if !bad.try_exists()? {
            fs::rename(path, bad)?;
            break;
        }
    }
    Ok(None)
}
fn update(root: &Path, kind: &str, c: Change) -> io::Result<Vec<u8>> {
    static WRITER: Mutex<()> = Mutex::new(());
    let path = location(root, kind, &c.key)?;
    let _guard = WRITER.lock().map_err(|_| invalid())?;
    fs::create_dir_all(path.parent().unwrap())?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(path.with_extension("lock"))?;
    for attempt in 0.. {
        match lock.try_lock() {
            Ok(()) => break,
            Err(fs::TryLockError::WouldBlock) if attempt < 20 => {
                std::thread::sleep(Duration::from_millis(10))
            }
            Err(fs::TryLockError::Error(e)) => return Err(e),
            Err(_) => return Err(io::ErrorKind::WouldBlock.into()),
        }
    }
    let backup = path.with_extension("bak");
    let mut restored = false;
    let (mut doc, old) = match load(&path, kind, &c.key)? {
        Some((doc, b)) => (doc, Some(b)),
        None => match load(&backup, kind, &c.key)? {
            Some((doc, b)) => {
                replace(&path, None, &b)?;
                restored = true;
                (doc, Some(b))
            }
            None => (
                Records {
                    version: 1,
                    rows: vec![],
                    imported: HashSet::new(),
                    source: String::new(),
                },
                None,
            ),
        },
    };
    let key = c.key.clone();
    if c.probe {
        return Ok(serde_json::to_vec(
            &json!({"source":doc.source,"restored":restored,"version":doc.version}),
        )?);
    }
    if doc.merge(kind, &key, c)? {
        if doc.version != 1 {
            return Err(invalid());
        }
        let next = serde_json::to_vec(&doc)?;
        let prior = load(&backup, kind, &key)?;
        if prior.as_ref().is_some_and(|(d, _)| d.version > 1) {
            return Err(invalid());
        }
        replace(&path, old.as_deref(), &next)?;
        // Each replacement is atomic, so one of the two is whole at every moment.
        // The copy follows at once: losing the main file must not lose the last edit.
        // A deleted score keeps its copy for the case below.
        if (kind != "scores" || !doc.rows.is_empty())
            && let Err(e) = replace(&backup, prior.as_ref().map(|(_, b)| b.as_slice()), &next)
        {
            eprintln!("記録の控えを更新できません {backup:?} {e}");
        }
    }
    // Preferences and their large scores are separate commits. If an edit
    // revived a concurrently deleted preference, its score is still in the
    // pre-delete backup. Only expose it while that preference is linked.
    if kind == "scores" && doc.version == 1 && doc.rows.is_empty() && !doc.source.is_empty() {
        let linked = match fs::read(root.join("preferences.json")) {
            Ok(bytes) => serde_json::from_slice::<Records>(&bytes)?
                .rows
                .iter()
                .any(|r| r.id == key && r.value["archived"] == true),
            Err(e) if e.kind() == io::ErrorKind::NotFound => false,
            Err(e) => return Err(e),
        };
        if linked && let Some((prior, _)) = load(&backup, kind, &key)? {
            doc.rows = prior.rows;
        }
    }
    Ok(serde_json::to_vec(
        &json!({"rows":doc.rows,"source":doc.source,"restored":restored,"version":doc.version}),
    )?)
}
pub fn handle(kind: &str, data: &[u8]) -> io::Result<Vec<u8>> {
    update(
        &crate::library::root()
            .parent()
            .ok_or_else(invalid)?
            .join("records"),
        kind,
        serde_json::from_slice(data)?,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Temp(PathBuf);
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    fn temp() -> Temp {
        let dir = std::env::temp_dir().join(format!(
            "theo-records-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        Temp(dir)
    }
    fn run(t: &Temp, c: Value) -> Value {
        serde_json::from_slice(&update(&t.0, "tags", serde_json::from_value(c).unwrap()).unwrap())
            .unwrap()
    }
    fn row(s: &str) -> Value {
        json!({"id":"a","value":s})
    }
    #[test]
    fn import_and_edit() {
        let t = temp();
        let import = json!({"legacy":[row("one")],"source":"1"});
        run(&t, import.clone());
        assert_eq!(run(&t, import.clone())["rows"], json!([row("one")]));
        run(&t, json!({"remove":[row("one")]}));
        assert_eq!(run(&t, import)["rows"], json!([]));
        run(&t, json!({"put":[row("two")]}));
        assert_eq!(
            run(&t, json!({"remove":[row("one")]}))["rows"],
            json!([row("two")])
        );
    }
    #[test]
    fn simultaneous() {
        let t = temp();
        std::thread::scope(|scope| {
            for key in ["a", "b"] {
                let t = &t;
                scope.spawn(move || run(t, json!({"put":[{"id":key,"value":"v"}]})));
            }
        });
        assert_eq!(run(&t, json!({}))["rows"].as_array().unwrap().len(), 2);
    }
    #[test]
    fn recent_and_later_import() {
        let t = temp();
        let recent = |changes| {
            let data = update(
                &t.0,
                "soundRecent",
                serde_json::from_value(changes).unwrap(),
            )
            .unwrap();
            serde_json::from_slice::<Value>(&data).unwrap()
        };
        let rows: Vec<_> = (0..26)
            .map(|n| json!({"id":n.to_string(),"value":n.to_string()}))
            .collect();
        let first = recent(json!({"put":rows}));
        assert_eq!(first["rows"].as_array().unwrap().len(), 24);
        assert_eq!(first["rows"][0], rows[0]);
        assert_eq!(recent(json!({"put":[rows[12]]}))["rows"][0], rows[12]);
        run(
            &t,
            json!({"source":"1","legacy":[row("valid"),{"id":"b","value":3}]}),
        );
        run(&t, json!({"remove":[row("valid")]}));
        let b = json!({"id":"b","value":"later"});
        assert_eq!(
            run(&t, json!({"source":"2","legacy":[row("valid"),b]}))["rows"],
            json!([b])
        );
    }
    #[test]
    fn concurrent_preference_edit_keeps_score() {
        let t = temp();
        let request = |kind, change| {
            let data = update(&t.0, kind, serde_json::from_value(change).unwrap()).unwrap();
            serde_json::from_slice::<Value>(&data).unwrap()["rows"].clone()
        };
        let song = json!({"id":"p","value":{"id":"p","text":"sample","start":0}});
        let pref = |text: &str| json!({"id":"p","value":{"uuid":"p","text":text,"archived":true}});
        request("scores", json!({"key":"p","source":"p","put":[song]}));
        request("preferences", json!({"put":[pref("a")]}));
        request("preferences", json!({"remove":[pref("a")]}));
        assert_eq!(
            request("scores", json!({"key":"p","remove":[song]})),
            json!([])
        );
        request("preferences", json!({"put":[pref("b")]}));
        assert_eq!(request("scores", json!({"key":"p"})), json!([song]));
    }
    #[test]
    fn recovery() {
        let t = temp();
        let p = t.0.join("tags.json");
        for bad in [None, Some(""), Some("{"), Some("{}")] {
            run(&t, json!({"put":[row("one")]}));
            run(&t, json!({"put":[row("two")]}));
            fs::write(t.0.join("partial.tmp"), "{").unwrap();
            if let Some(s) = bad {
                fs::write(&p, s).unwrap()
            } else {
                fs::remove_file(&p).unwrap()
            }
            let r = run(&t, json!({}));
            assert_eq!(r["restored"], true);
            assert_eq!(r["rows"], json!([row("two")]));
        }
        fs::write(&p, "bad").unwrap();
        fs::write(p.with_extension("bak"), "bad").unwrap();
        assert_eq!(
            run(&t, json!({"legacy":[row("old")],"source":"s"}))["rows"],
            json!([row("old")])
        );
        assert!(p.with_extension("bak.bad-0").exists());
    }
    #[test]
    fn refuses_unknown_and_unreadable() {
        let t = temp();
        assert!(location(&t.0, "../tags", "").is_err());
        let p = t.0.join("tags.json");
        let future = br#"{"version":2,"rows":[],"source":"","imported":[]}"#;
        fs::write(&p, future).unwrap();
        let write = || {
            update(
                &t.0,
                "tags",
                serde_json::from_value(json!({"put":[row("new")]})).unwrap(),
            )
        };
        assert_eq!(run(&t, json!({}))["version"], 2);
        assert!(write().is_err());
        assert_eq!(fs::read(&p).unwrap(), future.to_vec());
        fs::remove_file(&p).unwrap();
        fs::create_dir(&p).unwrap(); // Access denied on Windows; never quarantine an I/O error.
        assert!(write().is_err());
        assert!(p.is_dir());
    }
}

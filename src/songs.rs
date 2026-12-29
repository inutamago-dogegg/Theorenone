use serde_json::{Value, json};
use std::{
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    io,
    path::{Path, PathBuf},
    sync::Mutex,
};
static SESSION: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
mod recent;
mod requests;
mod soon;
pub(crate) use requests::{Numbered, commit, lookup};
pub(crate) fn id(value: impl Hash) -> String {
    let mut h = DefaultHasher::new();
    value.hash(&mut h);
    format!("{:016x}", h.finish())
}
fn replace(path: &Path, bytes: &[u8], expected: Option<&str>) -> io::Result<()> {
    let current = match fs::read(path) {
        Ok(data) => Some(data),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    if current.as_deref().map(id).as_deref() != expected {
        return Err(io::Error::other(
            "保存先の曲が変更または削除されました。「別名で保存」を選んでください",
        ));
    }
    replace_known(path, bytes, current.as_deref())
}
fn replace_known(path: &Path, bytes: &[u8], current: Option<&[u8]>) -> io::Result<()> {
    // Keep refusing to overwrite a file with an interrupted legacy write.
    let old_tmp = path.with_file_name(format!(".theorenone-{:?}-{}.tmp", std::process::id(), id(path)));
    if old_tmp.try_exists()? {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    use theocore::history::Error;
    theocore::history::replace_file(path, current, bytes).map_err(|e| {
        let (kind, text) = match e {
            Error::Changed(_) => (io::ErrorKind::Other, "保存先の曲が変更または削除されました。「別名で保存」を選んでください"),
            Error::Full(..) => (io::ErrorKind::StorageFull, "ディスクの空きが足りず、保存できません。空きを増やしてから、もう一度保存してください"),
            Error::Denied(..) | Error::Busy(..) => (
                io::ErrorKind::PermissionDenied,
                "書き込めませんでした。ほかのソフトで開いていないか確かめてください",
            ),
            _ => (io::ErrorKind::Other, "保存できませんでした。保存先を確かめてください"),
        };
        io::Error::new(kind, text)
    })
}
pub(crate) fn known(list: &[PathBuf], key: &str) -> io::Result<PathBuf> {
    list.iter()
        .find(|p| id(p) == key)
        .cloned()
        .ok_or_else(|| io::Error::other("保存先が見つかりません。「別名で保存」を選んでください"))
}
fn info(p: &Path) -> Value {
    let file = p.metadata();
    let missing = !file.as_ref().is_ok_and(|m| m.is_file());
    let time = file
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis());
    json!({"id":id(p),"path":p,"name":p.file_name().unwrap_or_default().to_string_lossy(),"time":time,"missing":missing})
}
pub fn handle(action: &str, data: &[u8]) -> io::Result<Vec<u8>> {
    let root = crate::library::root();
    let root = root.parent().unwrap();
    if action == "draft" {
        fs::create_dir_all(root)?;
        return draft_soon(&root.join("draft.json"), data);
    }
    let index = root.join("recent-songs.json");
    if matches!(action, "trash" | "restore") {
        let meta: Value = serde_json::from_slice(data.split(|b| *b == 10).next().unwrap_or_default())?;
        return recent::move_song(action, &meta, &index);
    }
    let mut session = SESSION
        .lock()
        .map_err(|_| io::Error::other("再起動してください"))?;
    handle_in(action, data, &index, &mut session)
}
pub(crate) fn take_path(root: &Path, key: &str) -> io::Result<PathBuf> {
    let session = SESSION.try_lock().map_err(|_| io::Error::from(io::ErrorKind::WouldBlock))?;
    if let Ok(path) = known(&session, key) {
        return Ok(path);
    }
    if let Some(path) = recent::detached(key) {
        return Ok(path);
    }
    drop(session);
    let list: Vec<PathBuf> = serde_json::from_slice(&fs::read(root.join("recent-songs.json"))?)?;
    known(&list, key)
}

pub(crate) fn draft(path: &Path, data: &[u8]) -> io::Result<Vec<u8>> {
    write_draft(path, data, None, false)
}
/// 画面が待つ途中保存。ディスクが混んでいても、すぐ戻る。
fn draft_soon(path: &Path, data: &[u8]) -> io::Result<Vec<u8>> {
    write_draft(path, data, None, true)
}
fn read(path: &Path) -> io::Result<Option<Vec<u8>>> {
    for left in (0..20).rev() {
        match fs::read(path) {
            Ok(bytes) => return Ok(Some(bytes)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            // Windowsでは、裏で入れ替えている一瞬だけ開けない。
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied && left > 0 => {
                std::thread::sleep(std::time::Duration::from_millis(10))
            }
            Err(e) => return Err(e),
        }
    }
    unreachable!()
}
// 確実に書く間は SETTLE を持つ。SETTLE、WRITER の順に取る。
static SETTLE: Mutex<()> = Mutex::new(());
static WRITER: Mutex<()> = Mutex::new(());
fn write_draft(path: &Path, data: &[u8], request: Option<(&Numbered, &Value)>, soon: bool) -> io::Result<Vec<u8>> {
    let _order = (!soon && !data.is_empty()).then(|| SETTLE.lock().unwrap_or_else(|e| e.into_inner()));
    let _writer = WRITER.lock().map_err(|_| io::Error::other("下書きを開き直してください"))?;
    let _guard = if data.is_empty() { None } else {
        let file = fs::OpenOptions::new().create(true).truncate(false).write(true)
            .open(path.with_extension("lock"))?;
        file.try_lock().map_err(|_| io::Error::from(io::ErrorKind::WouldBlock))?;
        Some(file)
    };
    let disk = read(path)?;
    let newer = soon::newer(path, disk.as_deref());
    let old = newer.as_ref().or(disk.as_ref());
    if data.is_empty() {
        return Ok(old.cloned().unwrap_or_else(|| b"{}".to_vec()));
    }
    let (current, records) = requests::split(old.map_or(b"{}", |b| b))?;
    let next: Value = serde_json::from_slice(data)?;
    if next.get("controlState").is_some() {
        return Err(io::Error::other("操作の記録を変更できません"));
    }
    let records = if let Some((number, result)) = request {
        match requests::confirm(records, number, result)? {
            Ok(text) => Some(text),
            Err(previous) => return Ok(previous.into_bytes()),
        }
    } else { records };
    let version = current["version"].as_u64().unwrap_or(0);
    if next["base"] != version {
        return Ok(b"conflict".to_vec());
    }
    if next["version"].as_u64().unwrap_or(0) <= version
        || !next["score"].is_string()
    {
        return Err(io::Error::other("下書きが更新されています"));
    }
    let bytes = records.map(|text| requests::join(data, text));
    let bytes = bytes.as_deref().unwrap_or(data);
    if soon {
        if soon::keep(path, bytes, disk.as_deref()) {
            return Ok(vec![]);
        }
        drop((_guard, _writer));
        return write_draft(path, data, None, false);
    }
    replace_known(path, bytes, disk.as_deref())?;
    Ok(vec![])
}
fn snapshot(index: &Path, session: &[PathBuf]) -> io::Result<(Option<Vec<u8>>, Vec<PathBuf>)> {
    let old = match fs::read(index) {
        Ok(v) => Some(v),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    let mut list: Vec<PathBuf> = serde_json::from_slice(old.as_deref().unwrap_or(b"[]"))?;
    if !session.is_empty() {
        let pending: std::collections::HashSet<_> = session.iter().collect();
        list.retain(|entry| !pending.contains(entry));
        list.splice(0..0, session.iter().cloned());
    }
    list.retain(|p| !recent::copy_temp(p));
    Ok((old, list))
}

fn handle_in(
    action: &str,
    data: &[u8],
    index: &Path,
    session: &mut Vec<PathBuf>,
) -> io::Result<Vec<u8>> {
    let (old, mut list) = snapshot(index, session)?;
    if action == "list" {
        let managed = serde_json::from_slice::<Value>(data).is_ok_and(|m| m["manage"] == true);
        return recent::rows(&list, managed);
    }
    let mut parts = data.splitn(2, |x| *x == 10);
    let meta: Value = serde_json::from_slice(parts.next().unwrap_or_default())?;
    if meta.get("path").is_some() {
        return Err(io::Error::other("保存先を選び直してください"));
    }
    let body = parts.next().unwrap_or_default();
    if matches!(action, "duplicate" | "remove" | "relocate") {
        let result = recent::edit(action, &meta, index, old.as_deref(), list)?;
        if !result.is_null() {
            session.clear();
        }
        return Ok(serde_json::to_vec(&result)?);
    }
    let save = action == "save";
    let preview = action == "preview" && meta["id"].is_string();
    if !save && action != "open" && !preview {
        return Err(io::Error::other("操作が不明です"));
    }
    let ext = if meta["packed"] == true {
        "theopack"
    } else {
        "theo"
    };
    let key = meta["id"].as_str();
    let path = if let Some(key) = key {
        known(&list, key).or_else(|error| {
            if save { recent::detached(key).ok_or(error) } else { Err(error) }
        })?
    } else {
        // 試験では本人の画面に窓を出さず、本人のフォルダも使わない。
        let test = std::env::var_os("THEORENONE_TEST_DIR").map(|d| Path::new(&d).join("Songs"));
        let dir = test
            .clone()
            .or_else(|| list.first().and_then(|p| p.parent()).filter(|d| d.is_dir()).map(Path::to_owned))
            .unwrap_or_else(|| {
                crate::desktop::documents()
                    .unwrap_or_default()
                    .join("Theorenone")
            });
        if save {
            fs::create_dir_all(&dir)?;
        }
        let name = save.then(|| recent::candidate(&dir, meta["title"].as_str().unwrap_or("Untitled"), ext)).transpose()?;
        let chosen = if test.is_some() {
            name.as_deref().map(|name| dir.join(name))
        } else {
            crate::desktop::song_path(&dir, name.as_deref())
        };
        let Some(p) = chosen else {
            return Ok(b"null".to_vec());
        };
        p
    };
    if recent::copy_temp(&path) {
        return Err(io::Error::other("曲を選び直してください"));
    }
    recent::available(&path)?;
    let kind = path
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    if save && (kind != ext || body.is_empty()) {
        return Err(io::Error::other(format!(".{ext} で保存してください")));
    }
    let mut result = info(&path);
    let content;
    let bytes = if save {
        let previous = if key.is_some() {
            Some(
                meta["version"]
                    .as_str()
                    .ok_or_else(|| io::Error::other("開き直してください"))?
                    .to_owned(),
            )
        } else if path.try_exists()? {
            Some(id(fs::read(&path)?))
        } else {
            None
        };
        replace(&path, body, previous.as_deref())?;
        result = info(&path);
        if let Some(source) = meta.get("takes")
            && recent::record(index, source, &list, &path, body).is_err()
        {
            result["takeWarning"] = json!(true);
        }
        body
    } else {
        content = fs::read(&path)?;
        &content
    };
    if !preview && matches!(kind.as_str(), "theo" | "theopack") {
        list.retain(|p| p != &path);
        list.insert(0, path.clone());
        let persist = || -> io::Result<()> {
            fs::create_dir_all(index.parent().unwrap())?;
            let _lock = recent::lock(index)?;
            replace(index, &serde_json::to_vec(&list)?, old.map(id).as_deref())
        };
        if let Err(error) = persist() {
            session.retain(|p| p != &path);
            session.insert(0, path);
            result["warning"] = json!(format!("「最近の曲」を更新できませんでした。{error}"));
        } else {
            session.clear();
        }
    }
    result["version"] = json!(id(bytes));
    let mut out = serde_json::to_vec(&result)?;
    out.push(10);
    if !save {
        out.extend(bytes)
    }
    Ok(out)
}
#[test]
fn preview_does_not_update_history() {
    let path = std::env::temp_dir().join(format!("{}.theo", uuid::Uuid::new_v4()));
    let index = path.with_extension("json");
    fs::write(&path, b"song").unwrap();
    let mut session = vec![path.clone()];
    let data = json!({"id":id(&path)}).to_string();
    let out = handle_in("preview", data.as_bytes(), &index, &mut session).unwrap();
    assert!(out.ends_with(b"\nsong"));
    assert!(!index.exists());
    assert_eq!(session.len(), 1);
    assert!(handle_in("preview", b"{}", &index, &mut session).is_err());
    fs::remove_file(path).unwrap();
}

#[test]
fn save_safety() {
    let a = std::env::temp_dir().join(format!("theo-{}.theo", std::process::id()));
    let b = a.with_extension("copy.theo");
    replace(&a, b"a", None).unwrap();
    let tmp = a.with_file_name(format!(
        ".theorenone-{:?}-{}.tmp",
        std::process::id(),
        id(a.as_path())
    ));
    fs::write(&tmp, b"interrupted").unwrap();
    assert!(replace(&a, b"b", Some(&id(b"a".as_slice()))).is_err());
    assert_eq!(fs::read(&a).unwrap(), b"a");
    fs::remove_file(tmp).unwrap();
    replace(&a, b"b", Some(&id(b"a".as_slice()))).unwrap();
    replace(&b, b"copy", None).unwrap();
    assert!(known(std::slice::from_ref(&a), b.to_str().unwrap()).is_err());
    fs::write(&a, b"external").unwrap();
    assert!(replace(&a, b"lost", Some(&id(b"b".as_slice()))).is_err());
    assert_eq!(fs::read(&a).unwrap(), b"external");
    assert_eq!(fs::read(&b).unwrap(), b"copy");
    fs::remove_file(a).unwrap();
    fs::remove_file(b).unwrap();
}

#[test]
fn failed_recent_update_keeps_new_version() {
    let dir = std::env::temp_dir().join(format!("theo-index-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("song.theo");
    let index = dir.join("recent-songs.json");
    fs::write(&path, b"old").unwrap();
    let mut session = vec![path.clone()];
    let blocker = dir.join(format!(
        ".theorenone-{:?}-{}.tmp",
        std::process::id(),
        id(index.as_path())
    ));
    fs::write(&blocker, b"busy").unwrap();
    let save = |session: &mut Vec<PathBuf>, version: &str, body: &str| {
        let request = format!("{}\n{body}", json!({"id":id(&path),"version":version}));
        let response = handle_in("save", request.as_bytes(), &index, session).unwrap();
        serde_json::from_slice::<Value>(&response).unwrap()
    };
    let first = save(&mut session, &id(b"old".as_slice()), "one");
    assert!(first["warning"].is_string());
    assert_eq!(fs::read(&path).unwrap(), b"one");
    fs::remove_file(blocker).unwrap();
    let second = save(&mut session, first["version"].as_str().unwrap(), "two");
    assert!(second["warning"].is_null());
    assert_eq!(fs::read(&path).unwrap(), b"two");
    assert!(session.is_empty());
    fs::remove_file(index.with_extension("lock")).unwrap();
    fs::remove_file(index).unwrap();
    fs::remove_file(path).unwrap();
    fs::remove_dir(dir).unwrap();
}
#[test]
fn draft_rejects_stale_writes() {
    let path = std::env::temp_dir().join(format!("draft-{}.json", uuid::Uuid::new_v4()));
    let first = br#"{"base":0,"version":1,"score":"a"}"#;
    let next = br#"{"base":1,"version":2,"score":"b"}"#;
    draft(&path, first).unwrap();
    let tmp = path.with_file_name(format!(".theorenone-{:?}-{}.tmp", std::process::id(), id(path.as_path())));
    fs::write(&tmp, b"partial").unwrap();
    assert!(draft(&path, next).is_err());
    assert_eq!(fs::read(&path).unwrap(), first);
    fs::remove_file(tmp).unwrap();
    draft(&path, next).unwrap();
    assert_eq!(draft(&path, first).unwrap(), b"conflict");
    assert!(draft(&path, b"{").is_err());
    assert_eq!(draft(&path, b"").unwrap(), next);
    fs::remove_file(path.with_extension("lock")).unwrap();
    fs::remove_file(path).unwrap();
}

use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::PathBuf,
    process::Stdio,
    time::{Duration, Instant},
};
pub fn root() -> PathBuf {
    let folder = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        std::env::home_dir().map(|p| p.join("Library/Application Support"))
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| std::env::home_dir().map(|p| p.join(".local/share")))
    };
    folder
        .unwrap_or_else(|| ".".into())
        .join("Theorenone")
        .join("assets")
}
pub fn read(id: &str) -> Result<Vec<u8>, String> {
    if id.len() != 32 || !id.bytes().all(|v| v.is_ascii_hexdigit()) {
        return Err("素材IDが不正です".into());
    }
    fs::read(root().join(format!("{id}.wav")))
        .map_err(|_| "ローカル素材が見つかりません。再指定してください".into())
}

fn state_header(data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() > 65536 {
        return Err("設定情報が長すぎます".into());
    }
    let meta: Value = serde_json::from_slice(data).map_err(|e| e.to_string())?;
    let name = meta["name"].as_str().ok_or("VST3の名前を読み取れません。プラグインを選び直してください")?;
    let version = meta["version"].as_str().unwrap_or_default();
    let mut header = json!({"name":name,"version":version});
    if let Some(id) = meta["classId"].as_str() {
        if id.len() != 32 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err("VST3の種類を識別できません。プラグインを確認してください".into());
        }
        header["classId"] = json!(id.to_ascii_uppercase());
    }
    if let Some(maker) = meta["manufacturer"].as_str() {
        header["manufacturer"] = json!(maker);
    }
    Ok(header.to_string().into_bytes())
}
pub fn export_state(id: &str) -> Result<Vec<u8>, String> {
    if id.len() != 32 || !id.bytes().all(|v| v.is_ascii_hexdigit()) {
        return Err("ID".into());
    }
    let load = |ext: &str| {
        fs::read(root().join(format!("{id}.{ext}")))
            .map_err(|_| "VST3の設定が見つかりません".to_string())
    };
    let mut out = state_header(&load("json")?)?;
    out.push(b'\n');
    out.extend(load("state")?);
    Ok(out)
}
fn quarantine(dir: &std::path::Path, name: &str) -> PathBuf {
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut hash = DefaultHasher::new();
    name.hash(&mut hash);
    dir.join(format!("blocked-{:016x}.txt", hash.finish()))
}

fn check_plugin(dir: &std::path::Path, args: &Value) -> Result<Option<PathBuf>, String> {
    let Some(name) = args["plugin"].as_str() else {
        return Ok(None);
    };
    let marker = quarantine(dir, name);
    if args["action"] == "unblock" {
        if marker.exists() {
            fs::remove_file(marker).map_err(|e| e.to_string())?;
        }
        return Ok(None);
    }
    if marker.exists() {
        return Err("前回異常終了したため隔離中です。更新後に隔離を解除してください".into());
    }
    Ok(Some(marker))
}

// Only the worker's fresh UUID can enter this set. Keep the marker locked
// across requests so a second instance cannot reclaim an active audition.
static CANDIDATES: std::sync::Mutex<std::collections::BTreeMap<String, fs::File>> =
    std::sync::Mutex::new(std::collections::BTreeMap::new());

fn finish_candidate(dir: &std::path::Path, id: &str, keep: bool) -> Result<(), String> {
    let mut active = CANDIDATES.lock().map_err(|e| e.to_string())?;
    let file = active.get(id).ok_or("試聴が終了しています")?;
    if keep {
        // Invalidate recovery before returning any lines to the song editor.
        file.set_len(0)
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string())?;
    }
    let lock = active.remove(id).unwrap();
    remove_candidate(dir, id, lock, keep).map_err(|e| e.to_string())
}

fn remove_candidate(
    dir: &std::path::Path,
    id: &str,
    lock: fs::File,
    keep: bool,
) -> std::io::Result<()> {
    if !keep {
        for ext in ["state", "json"] {
            if let Err(e) = fs::remove_file(dir.join(format!("{id}.{ext}")))
                && e.kind() != std::io::ErrorKind::NotFound
            {
                return Err(e);
            }
        }
    }
    drop(lock);
    fs::remove_file(dir.join(format!("{id}.audition")))
}

fn recover_candidates(dir: &std::path::Path) {
    use std::io::Read;
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.extension().is_none_or(|s| s != "audition") {
            continue;
        }
        let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or("");
        let mut content = String::new();
        if id.len() != 32
            || !id.bytes().all(|b| b.is_ascii_hexdigit())
            || !entry.file_type().is_ok_and(|t| t.is_file())
        {
            eprintln!("試聴の記録を確認できないため残しました {path:?}");
            continue;
        }
        let Ok(mut file) = fs::File::options().read(true).write(true).open(&path) else {
            eprintln!("試聴の記録を開けないため残しました {path:?}");
            continue;
        };
        if file.try_lock().is_err() {
            continue;
        }
        if (&mut file).take(64).read_to_string(&mut content).is_err()
            || content != format!("pending:{id}")
            || remove_candidate(dir, id, file, false).is_err()
        {
            eprintln!("試聴の記録を確認できないため残しました {path:?}");
        }
    }
}

#[test]
fn recovery_only_reclaims_unlocked_pending_sounds() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    let id = uuid::Uuid::new_v4().simple().to_string();
    let state = dir.join(format!("{id}.state"));
    let marker = dir.join(format!("{id}.audition"));
    fs::write(&state, "sound").unwrap();
    fs::write(&marker, "").unwrap();
    recover_candidates(&dir);
    assert!(state.exists());
    fs::write(&marker, format!("pending:{id}")).unwrap();
    let lock = fs::File::options().write(true).open(&marker).unwrap();
    lock.lock().unwrap();
    recover_candidates(&dir);
    assert!(state.exists());
    drop(lock);
    recover_candidates(&dir);
    assert!(!state.exists());
    fs::remove_dir(dir).unwrap();
}

pub fn run(path: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let dir = root();
    fs::create_dir_all(&dir).map_err(|_| "素材の保存先を作れません。ユーザー用フォルダーの書き込み許可と空き容量を確認してください。")?;
    let key = uuid::Uuid::new_v4().simple().to_string();
    if path == "/voice-state" {
        let split = data.iter().position(|&b| b == b'\n').ok_or("VST3のデータを読み取れません。プラグインを確認してください")?;
        let header = state_header(&data[..split])?;
        fs::write(dir.join(format!("{key}.json")), header).map_err(|e| e.to_string())?;
        fs::write(dir.join(format!("{key}.state")), &data[split + 1..])
            .map_err(|e| e.to_string())?;
        return Ok(key.into_bytes());
    }
    if path == "/asset" {
        if !data.starts_with(b"RIFF") || data.get(8..12) != Some(b"WAVE") {
            return Err("WAVを指定してください".into());
        }
        // 同じ音声は一つだけ持つ。入れ直しても、同じ形で固定し直しても増えない。
        // 曲の文には音声の SHA-256 も書くので、番号がその一部と同じにならないようにする。
        use sha2::{Digest, Sha256};
        let key: String = Sha256::new().chain_update(b"theorenone asset\n").chain_update(data).finalize().iter().take(16).map(|b| format!("{b:02x}")).collect();
        let file = dir.join(format!("{key}.wav"));
        if fs::read(&file).is_ok_and(|old| old == data) {
            return Ok(key.into_bytes());
        }
        fs::write(file, data).map_err(|_| "素材を保存できません。ユーザー用フォルダーの書き込み許可と空き容量を確認してください。")?;
        return Ok(key.into_bytes());
    }
    let args: Value = serde_json::from_slice(data).map_err(|e| e.to_string())?;
    if args["action"] == "adopt" || args["action"] == "discard" {
        finish_candidate(
            &dir,
            args["id"].as_str().ok_or("ID")?,
            args["action"] == "adopt",
        )?;
        return Ok(b"{}".to_vec());
    }
    if args["action"] == "catalog" {
        recover_candidates(&dir);
    }

    if args["action"] == "diagnose" {
        let id = args["state"].as_str().ok_or("ID")?;
        if id.len() != 32 || !id.bytes().all(|x| x.is_ascii_hexdigit()) {
            return Err("ID".into());
        }
        let bank = args["bank"] == true;
        let exists = if bank {
            dir.join(format!("{id}.sf2")).is_file()
        } else {
            dir.join(format!("{id}.state")).is_file() && dir.join(format!("{id}.json")).is_file()
        };
        let meta = if bank {
            None
        } else {
            fs::read(dir.join(format!("{id}.json")))
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        }
        .unwrap_or(Value::Null);
        return Ok(json!({"result":{"exists":exists,"version":meta["version"],"classId":meta["classId"],"manufacturer":meta["manufacturer"]}})
            .to_string()
            .into_bytes());
    }
    let marker = check_plugin(&dir, &args)?;
    if args["action"] == "unblock" {
        return Ok(b"{}".to_vec());
    }
    let candidate = args["action"] == "candidate";
    if candidate {
        let mut file = fs::File::options()
            .write(true)
            .create_new(true)
            .open(dir.join(format!("{key}.audition")))
            .map_err(|e| e.to_string())?;
        file.try_lock().map_err(|e| e.to_string())?;
        write!(file, "pending:{key}").map_err(|e| e.to_string())?;
        CANDIDATES
            .lock()
            .map_err(|e| e.to_string())?
            .insert(key.clone(), file);
    }
    let response = run_worker(&dir, &key, data, &args, marker);
    if candidate && response.is_err() {
        let _ = finish_candidate(&dir, &key, false);
    }
    response
}

fn run_worker(
    dir: &std::path::Path,
    key: &str,
    data: &[u8],
    args: &Value,
    marker: Option<PathBuf>,
) -> Result<Vec<u8>, String> {
    let failed = |reason: String| {
        if let Some(path) = &marker
            && fs::write(path, args["plugin"].to_string()).is_err()
        {
            return format!("{reason}。隔離情報を保存できません");
        }
        reason
    };
    let editor = args["action"] == "insert_editor"
        || args["action"] == "editor"
        || args["action"] == "effect";
    let python = worker_python()?;
    let mut child = crate::worker_command(python)
        .env(
            "THEORENONE_HOST",
            std::env::current_exe().map_err(|e| e.to_string())?,
        )
        .args(["-I", "-X", "utf8", "-c", include_str!("plugin.py")])
        .arg(dir)
        .arg(key)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| WORKER_HELP)?;
    let start = Instant::now();
    let mut input = child.stdin.take().unwrap();
    let payload = data.to_owned();
    std::thread::spawn(move || {
        let _ = input.write_all(&payload);
    });
    loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            if !status.success() {
                return Err(failed(format!("音の処理が途中で停止しました。音源の設定を確認してください。初めて使うときは、配布フォルダーの Setup-VST.ps1 を実行してください ({status})")));
            }
            break;
        }
        if start.elapsed() > Duration::from_secs(if editor { 3600 } else { 180 }) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(failed("VST3 の処理がタイムアウトしました".into()));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let result = fs::read(dir.join(format!("{key}.json"))).map_err(|e| e.to_string())?;
    let result: Value = serde_json::from_slice(&result).map_err(|e| e.to_string())?;
    if let Some(e) = result["error"].as_str() {
        return Err(own_words(
            e,
            "音を処理できません。音源の提供元の手順でVST3を入れ、音源の設定を確認してください。内蔵音源も使えます。",
        ));
    }
    if args["action"] == "catalog" {
        let _ = fs::remove_file(dir.join(format!("{key}.json")));
    }
    let blocked: Vec<_> = result
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .chain(
            result
                .as_object()
                .into_iter()
                .flat_map(|items| items.keys().map(String::as_str))
                .filter(|_| args["action"] == "catalog"),
        )
        .filter(|name| quarantine(dir, name).exists())
        .collect();
    Ok(json!({"id":key,"result":result,"blocked":blocked})
        .to_string()
        .into_bytes())
}

#[test]
fn isolated_plugin_survives_restart_until_explicit_reset() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    fs::create_dir(&dir).unwrap();
    let probe = json!({"action":"probe","plugin":"failed.vst3"});
    let file = check_plugin(&dir, &probe).unwrap().unwrap();
    fs::write(&file, "failed.vst3").unwrap();
    assert!(check_plugin(&dir, &probe).is_err());
    assert!(check_plugin(&dir, &json!({"action":"render","plugin":"other.vst3"})).is_ok());
    check_plugin(&dir, &json!({"action":"unblock","plugin":"failed.vst3"})).unwrap();
    assert!(check_plugin(&dir, &probe).is_ok());
    fs::remove_dir(dir).unwrap();
}

pub const WORKER_HELP: &str = "Python 3.12 が必要です。https://www.python.org/downloads/windows/ から入れ、配布ZIPを展開して、使うアプリと同じ場所で Setup-VST.ps1 を実行してください。";

/// The scripts explain what they can in Japanese. Anything else comes from a library or the OS.
pub fn own_words(message: &str, other: &str) -> String {
    let own = message.chars().any(|c| ('ぁ'..='ヿ').contains(&c));
    if own { message } else { other }.trim().to_owned()
}

#[test]
fn a_reason_we_wrote_is_kept() {
    let reason = "出力先を選び直してください";
    assert_eq!(own_words(reason, "other"), reason);
    assert_eq!(own_words("No module named 'numpy'", "other"), "other");
}

pub fn worker_python() -> Result<PathBuf, String> {
    if !cfg!(windows) {
        return Err("この機能は今のところWindows版だけで使えます".into());
    }
    let executable = std::env::current_exe().map_err(|e| e.to_string())?;
    let folder = executable.parent().ok_or("実行フォルダを取得できません")?;
    let local = folder.join(".venv/Scripts/python.exe");
    let python = if local.exists() {
        local
    } else if folder
        .parent()
        .and_then(|p| p.file_name())
        .is_some_and(|s| s == "target")
    {
        folder.join("../../.venv/Scripts/python.exe")
    } else {
        return Err(WORKER_HELP.into());
    };
    Ok(python)
}

pub fn allow_live(args: &Value) -> Result<(), String> {
    check_plugin(&root(), args)?.ok_or("音源を選択してください")?;
    Ok(())
}

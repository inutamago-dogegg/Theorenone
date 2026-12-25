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
    let name = meta["name"].as_str().ok_or("VST3 name")?;
    let version = meta["version"].as_str().unwrap_or_default();
    let mut header = json!({"name":name,"version":version});
    if let Some(id) = meta["classId"].as_str() {
        if id.len() != 32 || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err("VST3 class ID".into());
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

pub fn run(path: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let dir = root();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let key = uuid::Uuid::new_v4().simple().to_string();
    if path == "/voice-state" {
        let split = data.iter().position(|&b| b == b'\n').ok_or("VST3 header")?;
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
        fs::write(dir.join(format!("{key}.wav")), data).map_err(|e| e.to_string())?;
        return Ok(key.into_bytes());
    }
    let args: Value = serde_json::from_slice(data).map_err(|e| e.to_string())?;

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
        .arg(&dir)
        .arg(&key)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "VST3 ワーカーをセットアップしてください")?;
    let start = Instant::now();
    let mut input = child.stdin.take().unwrap();
    let payload = data.to_owned();
    std::thread::spawn(move || {
        let _ = input.write_all(&payload);
    });
    loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            if !status.success() {
                return Err(failed(format!(
                    "VST3 子プロセスが異常終了しました ({status})"
                )));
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
        return Err(e.to_owned());
    }
    let blocked: Vec<_> = result
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|name| quarantine(&dir, name).exists())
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
        return Err("配布フォルダの Setup-VST.ps1 を実行してください".into());
    };
    Ok(python)
}

pub fn allow_live(args: &Value) -> Result<(), String> {
    check_plugin(&root(), args)?.ok_or("音源を選択してください")?;
    Ok(())
}

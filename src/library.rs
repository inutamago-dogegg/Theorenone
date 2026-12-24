use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
pub fn root() -> PathBuf {
    PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_else(|| ".".into()))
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
pub fn run(path: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let dir = root();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let key = uuid::Uuid::new_v4().simple().to_string();
    if path == "/asset" {
        if !data.starts_with(b"RIFF") || data.get(8..12) != Some(b"WAVE") {
            return Err("WAVを指定してください".into());
        }
        fs::write(dir.join(format!("{key}.wav")), data).map_err(|e| e.to_string())?;
        return Ok(key.into_bytes());
    }
    let args: Value = serde_json::from_slice(data).map_err(|e| e.to_string())?;
    let editor = args["action"] == "editor";
    let python = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(".venv/Scripts/python.exe");
    let mut child = Command::new(python)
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
                return Err(format!("VST3 子プロセスが異常終了しました ({status})"));
            }
            break;
        }
        if start.elapsed() > Duration::from_secs(if editor { 3600 } else { 180 }) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("VST3 の処理がタイムアウトしました".into());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let result = fs::read(dir.join(format!("{key}.json"))).map_err(|e| e.to_string())?;
    let result: Value = serde_json::from_slice(&result).map_err(|e| e.to_string())?;
    if let Some(e) = result["error"].as_str() {
        return Err(e.to_owned());
    }
    Ok(json!({"id":key,"result":result}).to_string().into_bytes())
}

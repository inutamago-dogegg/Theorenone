use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, Command, Stdio},
    sync::{Mutex, mpsc},
    time::Duration,
};

struct Output {
    id: String,
    child: Child,
    events: mpsc::Receiver<String>,
    status: String,
}
impl Drop for Output {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
static OUTPUT: Mutex<Option<Output>> = Mutex::new(None);
fn command() -> Result<Command, String> {
    let mut c = crate::worker_command(crate::library::worker_python()?);
    c.args(["-I", "-X", "utf8", "-u", "-c", include_str!("native.py")])
        .arg(crate::library::root())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    Ok(c)
}
fn launch(data: &[u8]) -> Result<Output, String> {
    let mut child = command()?
        .spawn()
        .map_err(|_| crate::library::WORKER_HELP)?;
    let stdout = child.stdout.take().ok_or("出力の準備に失敗しました")?;
    let (tx, events) = mpsc::channel();
    std::thread::spawn(move || {
        for msg in BufReader::new(stdout).lines().map_while(Result::ok) {
            if serde_json::from_str::<Value>(&msg).is_ok_and(|v| v["status"].is_string())
                && tx.send(msg).is_err()
            {
                break;
            }
        }
    });
    let mut out = Output {
        id: uuid::Uuid::new_v4().simple().to_string(),
        child,
        events,
        status: String::new(),
    };
    let mut stdin = out.child.stdin.take().ok_or("出力設定")?;
    let payload = data.to_vec();
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        if stdin.write_all(&payload).is_ok() {
            let _ = sender.send(stdin);
        }
    });
    out.child.stdin = Some(
        receiver
            .recv_timeout(Duration::from_secs(20))
            .map_err(|_| "音声出力を開始できません。出力先を確認して再接続してください")?,
    );
    out.status = out
        .events
        .recv_timeout(Duration::from_secs(90))
        .map_err(|_| "機器を初期化できません。Setup-VST.ps1 と機器を確認してください")?;
    Ok(out)
}
pub fn handle(path: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    if path == "/native/list" {
        let out = launch(b"{\"mode\":\"devices\"}\n")?;
        return Ok(out.status.as_bytes().to_vec());
    }
    if path == "/native/open" {
        let end = data
            .iter()
            .position(|b| *b == 10)
            .ok_or("設定がありません")?;
        if end > 4096 {
            return Err("設定が大きすぎます".into());
        }
        let options: Value = serde_json::from_slice(&data[..end]).map_err(|e| e.to_string())?;
        if !matches!(options["mode"].as_str(), Some("wave" | "keys")) {
            return Err("出力モード".into());
        }
        if options["mode"] == "keys" {
            crate::library::allow_live(&options)?;
        }
        let mut lock = OUTPUT.try_lock().map_err(|_| "機器を準備中です")?;
        if let Some(active) = lock.as_mut()
            && active.child.try_wait().ok().flatten().is_none()
        {
            return Err("他の直接出力を停止してください".into());
        }
        let out = launch(data)?;
        let status: Value = serde_json::from_str(&out.status).map_err(|e| e.to_string())?;
        if status["status"] != "ready" {
            let reason = status["error"].as_str().unwrap_or_default();
            return Err(crate::library::own_words(
                reason,
                "直接出力を開始できません。機器の接続とドライバーを確認してください。初めて使うときは、配布フォルダーの Setup-VST.ps1 を実行してください。通常の再生も試せます。",
            ));
        }
        let reply = json!({"id":out.id,"status":"ready"})
            .to_string()
            .into_bytes();
        *lock = Some(out);
        return Ok(reply);
    }
    let args: Value = serde_json::from_slice(data).map_err(|e| e.to_string())?;
    let mut guard = OUTPUT.lock().map_err(|_| "出力を再起動してください")?;
    let session = guard
        .as_mut()
        .filter(|s| args["id"] == s.id)
        .ok_or("出力は終了しました")?;
    if path == "/native/stop" {
        guard.take();
        return Ok(b"{}".to_vec());
    }
    if path != "/native/pulse" {
        return Err("操作が不正です".into());
    }
    while let Ok(s) = session.events.try_recv() {
        session.status = s;
    }
    let status = session.status.clone();
    if session
        .child
        .try_wait()
        .map_err(|e| e.to_string())?
        .is_some()
    {
        guard.take();
        if !status.contains("\"finished\"") && !status.contains("\"error\"") {
            return Err("音声出力が切断されました".into());
        }
    } else {
        let notes = args["events"]
            .as_array()
            .filter(|x| x.len() <= 128)
            .ok_or("MIDI 入力")?;
        let bytes = serde_json::to_string(notes).map_err(|e| e.to_string())?;
        if bytes.len() > 4096 {
            return Err("MIDI 入力が多すぎます".into());
        }
        writeln!(session.child.stdin.as_mut().ok_or("出力の切断")?, "{bytes}")
            .map_err(|e| e.to_string())?;
    }
    Ok(status.into_bytes())
}

use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    process::Stdio,
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

static TASKS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = LazyLock::new(Default::default);
pub fn handle(path: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let (action, id) = path.split_once('/').ok_or("analysis request")?;
    if id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("analysis id".into());
    }
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut tasks = TASKS.lock().map_err(|_| "analysis")?;
        if action == "stop" {
            if let Some(flag) = tasks.get(id) {
                flag.store(true, Ordering::Release);
            }
            return Ok(vec![]);
        }
        if action != "start" || data.len() < 12 || !tasks.is_empty() {
            return Err("解析中か、入力に誤りがあります。解析中なら終了を待ってください。ほかの解析がなければ入力を確認してください".into());
        }
        tasks.insert(id.into(), cancelled.clone());
    }
    let dest = std::env::temp_dir().join(format!("theorenone-{}.stems", uuid::Uuid::new_v4()));
    let result = run(data, &dest, &cancelled);
    let _ = fs::remove_file(&dest);
    TASKS.lock().map_err(|_| "analysis")?.remove(id);
    result
}
fn run(data: &[u8], dest: &std::path::Path, cancelled: &AtomicBool) -> Result<Vec<u8>, String> {
    let mut child = crate::worker_command(crate::library::worker_python()?)
        .args(["-I", "-X", "utf8", "-c", include_str!("separate.py")])
        .arg(dest)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| crate::library::WORKER_HELP)?;
    let mut stdin = child.stdin.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let errors = std::thread::spawn(move || {
        let mut tail = Vec::new();
        let mut block = [0; 4096];
        while let Ok(n) = stderr.read(&mut block) {
            if n == 0 {
                break;
            }
            tail.extend_from_slice(&block[..n]);
            if tail.len() > 4096 {
                tail.drain(..tail.len() - 4096);
            }
        }
        tail
    });
    let start = Instant::now();
    std::thread::scope(|scope| {
        scope.spawn(move || {
            let _ = stdin.write_all(data);
        });
        loop {
            if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
                if !status.success() {
                    let detail = errors.join().unwrap_or_default();
                    let message = String::from_utf8_lossy(&detail);
                    if message.contains("ImportError") || message.contains("ModuleNotFound") || message.contains("DLL") {
                        return Err(crate::library::WORKER_HELP.into());
                    }
                    return Err(crate::library::own_words(
                        &message,
                        "分離できません。44.1 kHzのステレオ音声に対応した単体のONNXモデルを選ぶか、内蔵の分離方法をお試しください。",
                    ));
                }
                return fs::read(dest).map_err(|e| e.to_string());
            }
            if cancelled.load(Ordering::Acquire) || start.elapsed() > Duration::from_secs(300) {
                let _ = child.kill();
                let _ = child.wait();
                return Err("分離を中止しました。区間を短くして試してください".into());
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    })
}

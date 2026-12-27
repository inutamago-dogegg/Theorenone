//! One outstanding request per bridge. The browser owns approval and the active revision.
use serde_json::{Value, json};
use std::sync::{LazyLock, Mutex, mpsc};
use std::time::Duration;
struct Request {
    token: String,
    id: String,
    data: Value,
    claimed: bool,
    reply: mpsc::SyncSender<Value>,
}
static PENDING: LazyLock<Mutex<Option<Request>>> = LazyLock::new(|| Mutex::new(None));
pub fn handle(path: &str, body: &[u8]) -> Result<Vec<u8>, String> {
    let mut input: Value = serde_json::from_slice(body).map_err(|e| e.to_string())?;
    let token = input["token"].as_str().ok_or("token")?.to_owned();
    if token.len() != 36 {
        return Err("セッションが無効です".into());
    }
    let mut lock = PENDING.lock().map_err(|_| "busy")?;
    match path {
        "/control/poll" => {
            if let Some(r) = lock.as_mut().filter(|r| r.token == token && !r.claimed) {
                r.claimed = true;
                return Ok(json!({"id":r.id,"data":r.data}).to_string().into_bytes());
            }
            Ok(b"null".to_vec())
        }
        "/control/reply" => {
            if let Some(r) = lock
                .as_ref()
                .filter(|r| r.token == token && r.id == input["id"])
            {
                let _ = r.reply.try_send(input["result"].take());
            }
            Ok(b"null".to_vec())
        }
        "/control/run" => {
            if lock.is_some() {
                return Err("別の操作を実行中です".into());
            }
            let (tx, rx) = mpsc::sync_channel(1);
            *lock = Some(Request {
                token,
                id: uuid::Uuid::new_v4().to_string(),
                data: input["data"].take(),
                claimed: false,
                reply: tx,
            });
            drop(lock);
            let result = rx.recv_timeout(Duration::from_secs(8));
            *PENDING.lock().map_err(|_| "busy")? = None;
            Ok(result
                .map_err(|_| "編集画面から応答がありません。再実行の前に接続と曲の版を確認してください")?
                .to_string()
                .into_bytes())
        }
        _ => Err("unknown request".into()),
    }
}

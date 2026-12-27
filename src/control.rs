//! One outstanding request per bridge. The browser owns approval and the active revision.
use serde_json::{Value, json};
use std::sync::{LazyLock, Mutex, mpsc};
use std::time::Duration;
use sha2::{Digest, Sha256};
use crate::songs::Numbered;
struct Request {
    number: Option<Numbered>,
    status: bool,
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
                if let Some(number) = &r.number {
                    match crate::songs::lookup(number, r.status) {
                        Ok(None) => return Ok(json!({"id":r.id,"data":r.data,"numbered":true}).to_string().into_bytes()),
                        answer => {
                            let result = match answer {
                                Ok(Some(v)) => v,
                                _ if r.status => json!({"status":"unknown"}),
                                Err(e) => json!({"error":e.to_string()}),
                                Ok(None) => unreachable!(),
                            };
                            let _ = r.reply.try_send(result);
                            return Ok(b"null".to_vec());
                        }
                    }
                }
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
        "/control/commit" => {
            let r = lock.as_ref().filter(|r| r.claimed && !r.status && r.token == token && r.id == input["id"])
                .ok_or("接続を確認してください")?;
            let number = r.number.as_ref().ok_or("操作番号を確認してください")?;
            crate::songs::commit(number, &input["draft"], &input["result"]).map_err(|e| e.to_string())
        }
        "/control/run" | "/control/status" => {
            if lock.is_some() {
                return Err("別の操作を実行中です".into());
            }
            let (tx, rx) = mpsc::sync_channel(1);
            let status = path == "/control/status";
            let mut data = input["data"].take();
            let field = |key: &str| input.get(key).or_else(|| data.get(key));
            let number = if status || field("request").is_some() || field("time").is_some() {
                let id = field("request").and_then(Value::as_str)
                    .filter(|s| !s.is_empty() && s.len() <= 128 && *s != token &&
                        s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b)))
                    .ok_or("操作番号を確認してください")?.to_owned();
                let time = field("time").map(|v| v.as_u64().filter(|t| *t <= 9_007_199_254_740_991)
                    .ok_or("時刻を確認してください")).transpose()?;
                if !status && !matches!(data["method"].as_str(),Some("propose"|"undo"|"redo"|"unfreeze")) {
                    return Err("この操作に番号は付けられません".into());
                }
                if let Some(obj) = data.as_object_mut() {
                    obj.remove("request");
                    obj.remove("time");
                }
                let body = Sha256::digest(data.to_string().as_bytes()).iter()
                    .map(|byte| format!("{byte:02x}")).collect::<String>();
                Some(Numbered { id, body, time })
            } else { None };
            *lock = Some(Request {
                number,
                status,
                token,
                id: uuid::Uuid::new_v4().to_string(),
                data,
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

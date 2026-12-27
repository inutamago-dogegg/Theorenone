//! One outstanding request per bridge. The browser owns approval and the active revision.
use serde_json::{Value, json};
use std::sync::{LazyLock, Mutex, mpsc};
use std::time::Duration;
use sha2::{Digest, Sha256};
use crate::songs::Numbered;
#[path="editor_bridge.rs"]
mod adapter;
pub use adapter::cli;
use std::time::Instant;
use adapter::LIMIT;

pub fn respond(req:tiny_http::Request,path:String,data:Vec<u8>){
    use std::sync::atomic::{AtomicBool,Ordering};
    static WAITING:AtomicBool=AtomicBool::new(false);
    if WAITING.swap(true,Ordering::AcqRel){
        let _=req.respond(tiny_http::Response::from_string("別の操作を実行中です").with_status_code(400));
        return;
    }
    struct Done;
    impl Drop for Done{fn drop(&mut self){WAITING.store(false,Ordering::Release)}}
    std::thread::spawn(move||{
        let done=Done;
        let result=adapter::http(&path,&data);
        drop(done);
        let response=match result{
            Ok(bytes)=>tiny_http::Response::from_data(bytes),
            Err(e)=>tiny_http::Response::from_string(e).with_status_code(400)
        };
        let _=req.respond(response);
    });
}
struct Request {
    end:Instant,
    limited:bool, started:bool,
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
    deliver(path,body,false)
}
fn deliver(path:&str,body:&[u8],limited:bool)->Result<Vec<u8>,String>{
    if matches!(path,"/control/connect"|"/control/disconnect") && body.len()>1024{return Err("接続キーを確認してください".into())}
    let mut input: Value = serde_json::from_slice(body).map_err(|_| "入力項目を確認してください")?;
    let token = input["token"].as_str().ok_or("token")?.to_owned();
    if token.len() != 36 {
        return Err("セッションが無効です".into());
    }
    if matches!(path,"/control/connect"|"/control/disconnect"){
        return adapter::session(&token,path=="/control/connect");
    }
    if !adapter::valid(&token){return Err("接続キーを確認してください".into())}
    let mut lock = PENDING.lock().map_err(|_| "busy")?;
    match path {
        "/control/start" => {
            let Some(r)=lock.as_mut().filter(|r|r.token==token && r.id==input["id"] && r.claimed && !r.started && Instant::now()<r.end) else{return Ok(b"false".to_vec())};
            r.started=true;
            // Large songs take longer to check and write. The caller waits as long.
            r.end=Instant::now()+Duration::from_secs(22);
            Ok(b"true".to_vec())
        }
        "/control/poll" => {
            if let Some(r) = lock.as_mut().filter(|r| r.token == token && !r.claimed && Instant::now()<r.end) {
                r.claimed = true;
                if let Some(number) = &r.number {
                    match crate::songs::lookup(number, r.status) {
                        Ok(None) => return Ok(json!({"id":r.id,"limited":r.limited,"data":r.data,"numbered":true}).to_string().into_bytes()),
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
                return Ok(json!({"id":r.id,"limited":r.limited,"data":r.data}).to_string().into_bytes());
            }
            Ok(b"null".to_vec())
        }
        "/control/reply" => {
            if let Some(r) = lock
                .as_ref()
                .filter(|r| r.token == token && r.id == input["id"])
            {
                let result=input["result"].take();
                let _=r.reply.try_send(if r.limited && result.to_string().len()>LIMIT-100_000{json!({"error":adapter::LARGE})}else{result});
            }
            Ok(b"null".to_vec())
        }
        "/control/commit" => {
            let r = lock.as_ref().filter(|r| r.started && Instant::now()<r.end && !r.status && r.token == token && r.id == input["id"])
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
                    .filter(|s| !s.is_empty() && s.len() <= 128 && !s.contains(&token) &&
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
            if data.to_string().contains(&token){return Err("接続キーを確認してください".into())}
            let id=uuid::Uuid::new_v4().to_string();
            let pending=number.as_ref().filter(|_|!status).map(|n|n.id.clone());
            let end=Instant::now()+if limited{Duration::from_millis(7800)}else{Duration::from_secs(if status{5}else{8})};
            *lock = Some(Request {
                end,limited,started:false,
                number,
                status,
                token,
                id:id.clone(),
                data,
                claimed: false,
                reply: tx,
            });
            drop(lock);
            let mut result=rx.recv_timeout(end.saturating_duration_since(Instant::now()));
            if result==Err(mpsc::RecvTimeoutError::Timeout) {
                let more=PENDING.lock().map_err(|_|"busy")?.as_ref().filter(|r|r.id==id && r.started).map(|r|r.end);
                if let Some(end)=more{
                    result=rx.recv_timeout(end.saturating_duration_since(Instant::now()));
                }
            }
            let mut slot=PENDING.lock().map_err(|_|"busy")?;
            let started=if slot.as_ref().is_some_and(|r|r.id==id){
                slot.take().unwrap().started
            }else{true};
            let value=match (result,pending){
                (Ok(v),_)=>v,
                (Err(_),Some(request)) if started=>json!({"error":"返事が途切れました。同じ操作番号で結果を確認しています","detail":{"kind":"pending","request":request}}),
                _=>return Err("編集画面から応答がありません。再実行の前に接続と曲の版を確認してください".into())
            };
            Ok(value.to_string().into_bytes())
        }
        _ => Err("unknown request".into()),
    }
}

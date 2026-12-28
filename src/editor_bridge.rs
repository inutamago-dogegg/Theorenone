use super::{PENDING, handle};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::Duration,
};
use theocore::{
    bridge::*,
    state::{Confirmation, RequestStatus},
};

// The same size as the HTTP path, so a song that fits one fits the other.
pub(super) const LIMIT: usize = 16_000_000;
const DENIED: &str = "接続キーを確認してください";
pub(super) const LARGE: &str = "依頼が大きすぎます。対象を絞ってください";
static SESSION: Mutex<Option<String>> = Mutex::new(None);
static GATE: OnceLock<Lock> = OnceLock::new();
fn work() -> PathBuf {
    crate::library::root()
        .parent()
        .unwrap()
        .join("bridge")
        .join(
            std::env::var("THEORENONE_PORT")
                .ok()
                .and_then(|p| p.parse::<u16>().ok())
                .unwrap_or(17846)
                .to_string(),
        )
}
pub(super) fn session(key: &str, connect: bool) -> std::result::Result<Vec<u8>, String> {
    let mut active = SESSION.lock().unwrap();
    let gate = GATE.get_or_init(Lock::new);
    if connect {
        static STARTED: OnceLock<()> = OnceLock::new();
        if STARTED.get().is_none() {
            let path = work();
            std::fs::create_dir_all(&path).map_err(|_| DENIED)?;
            let (wake, ready) = std::sync::mpsc::channel();
            let owner = Owner::acquire_for::<Editor>(
                &path,
                Duration::ZERO,
                Some(gate.clone()),
                move || {
                    let _ = wake.send(());
                },
            )
            .map_err(|_| "別の画面で接続中です")?;
            std::thread::spawn(move || {
                while ready.recv().is_ok() {
                    let key = SESSION.lock().unwrap().clone().unwrap_or_default();
                    let mut editor = Editor(key, std::cell::RefCell::default());
                    owner.poll(&mut editor, Duration::ZERO);
                }
            });
            let _ = STARTED.set(());
        }
        // The last screen to connect takes over, so a screen that died cannot block the next one.
        PENDING.lock().unwrap().take();
        *active = Some(key.into());
        gate.allow(key);
    } else if active.as_deref() == Some(key) {
        gate.deny();
        *active = None;
        PENDING.lock().unwrap().take();
    }
    Ok(b"null".to_vec())
}
pub(super) fn valid(key: &str) -> bool {
    SESSION.lock().unwrap().as_deref() == Some(key)
}
pub fn cli() -> Option<i32> {
    let mut args = std::env::args().skip(1).collect::<Vec<_>>();
    let cmd = args.first()?;
    if cmd.starts_with('-') {
        return None;
    }
    if cmd != "operations"
        && !args.iter().any(|a| a == "--work")
        && (matches!(cmd.as_str(), "mcp" | "status" | "batch")
            || Editor::operations().iter().any(|o| &o.name == cmd))
    {
        args.extend(["--work".into(), work().to_string_lossy().into_owned()]);
    }
    theocore::bridge::cli::<Editor>(&args)
}
struct Editor(String, std::cell::RefCell<String>);
fn failure(message: String) -> Error {
    if message.starts_with("同じ操作番号") {
        Error::Reused
    } else if message == DENIED {
        Error::Denied
    } else if message.starts_with("編集画面から応答") {
        Error::Timeout
    } else {
        Error::Tool {
            code: if message == LARGE {
                "too_large"
            } else {
                "editor"
            }
            .into(),
            message,
        }
    }
}
impl Editor {
    fn send(&self, call: &Call, base: Option<&str>, record: Option<&Record>) -> Result<Value> {
        {
            let schema = operations()
                .into_iter()
                .find(|o| o.name == call.name)
                .ok_or(Error::Denied)?;
            if !accepts(&schema.input, &call.input) {
                return Err(Error::Invalid {
                    field: "input".into(),
                });
            }
        }
        let mut data = call.input.clone();
        let map = data.as_object_mut().ok_or(Error::Denied)?;
        for k in [
            "method",
            "request",
            "time",
            "token",
            "automatic",
            "approval",
        ] {
            if map.contains_key(k) {
                return Err(Error::Denied);
            }
        }
        data["method"] = json!(call.name);
        if let Some(b) = base {
            data["base"] = json!(b)
        }
        let mut input = json!({"token":self.0,"data":data});
        if let Some(r) = record {
            input["request"] = json!(r.id);
            if let Some(t) = r.time {
                input["time"] = json!(t)
            }
        }
        let bytes =
            super::deliver("/control/run", input.to_string().as_bytes(), true).map_err(failure)?;
        let v: Value = serde_json::from_slice(&bytes).map_err(|_| Error::Disconnected)?;
        if v["detail"]["kind"] == "pending" {
            return Err(Error::Pending {
                request: v["detail"]["request"].as_str().unwrap_or_default().into(),
            });
        }
        if let Some(s) = v["error"].as_str() {
            return Err(failure(s.into()));
        }
        Ok(v)
    }
}
impl Tool for Editor {
    const APP_ONLY: bool = true;
    const LOCKED: bool = true;
    const LIMIT: usize = LIMIT;
    type Draft = (String, Option<Call>);
    fn key() -> Option<String> {
        HTTP_KEY
            .with(|k| k.borrow().clone())
            .or_else(|| std::env::var("THEORENONE_SESSION").ok())
    }
    fn open(_: &Path) -> Result<Self> {
        Err(Error::AppRequired)
    }
    fn operations() -> Vec<Operation> {
        operations()
    }
    fn policy(&self, r: &Request) -> Result<Mode> {
        if let Request::Change {
            mode, calls, base, ..
        } = r
        {
            self.1.replace(base.clone());
            if calls.len() != 1 || matches!(mode, Some(Mode::Diff | Mode::Alternative)) {
                return Err(Error::Unsupported);
            }
        }
        if !valid(&self.0) {
            return Err(Error::Denied);
        }
        Ok(Mode::Auto)
    }
    fn status(&mut self, id: &str, time: Option<u64>) -> Result<RequestStatus> {
        let key = &self.0;
        let mut input = json!({"token":key,"request":id});
        if let Some(t) = time {
            input["time"] = json!(t)
        }
        let bytes = handle("/control/status", input.to_string().as_bytes()).map_err(failure)?;
        let v: Value = serde_json::from_slice(&bytes).map_err(|_| Error::Disconnected)?;
        Ok(match v["status"].as_str() {
            Some("applied") => RequestStatus::Confirmed(Confirmation {
                stamp: v["stamp"].as_str().unwrap_or_default().into(),
                result: v["result"].to_string(),
            }),
            Some("not_applied") => RequestStatus::NotConfirmed,
            _ => RequestStatus::Unknown,
        })
    }
    // The existing delivery path checks State before JS checks the base.
    fn previous(&mut self, _: &str, _: &str) -> Result<Option<Confirmation>> {
        Ok(None)
    }
    fn read(&self, c: &Call) -> Result<Value> {
        let editor = self;
        editor.send(c, None, None)
    }
    fn check(&self, b: &str) -> Result<()> {
        if b.is_empty() {
            Err(Error::Denied)
        } else {
            Ok(())
        }
    }
    fn draft(&self) -> Result<Self::Draft> {
        Ok((self.1.borrow().clone(), None))
    }
    fn stage(&self, d: &mut Self::Draft, c: &Call) -> Result<()> {
        d.1 = Some(c.clone());
        Ok(())
    }
    fn preview(&self, _: &Self::Draft, _: Mode) -> Result<Value> {
        Ok(Value::Null)
    }
    fn commit(&mut self, d: Self::Draft, _: Mode, r: Record) -> Result<Confirmation> {
        let c = d.1.ok_or(Error::Denied)?;
        let durable = matches!(c.name.as_str(), "propose" | "undo" | "redo" | "unfreeze");
        let v = self.send(&c, Some(&d.0), durable.then_some(&r))?;
        Ok(Confirmation {
            stamp: v["revision"].as_str().unwrap_or(&d.0).into(),
            result: v.to_string(),
        })
    }
    fn message(e: &Error) -> String {
        match e {
            Error::Invalid { field } if field == "length" || field == "size" => LARGE,
            Error::Denied => DENIED,
            Error::Pending { .. } => "返事が途切れました。同じ操作番号で結果を確認しています",
            Error::Timeout => "画面から応答がありません。接続を確認してください",
            Error::AppRequired => "Theorenone で対象の曲を開き、AI編集の「詳しい設定」から「つなぐ」を押してください",
            Error::Reused => "同じ操作番号で内容が違います。元の依頼を確認してください",
            Error::Unsupported => "この反映方法は使えません。変更案を送ってください",
            Error::Tool { message, .. } => return message.clone(),
            Error::Failed { reason, .. } => return Self::message(reason),
            _ => "入力項目を確認してください",
        }
        .into()
    }
}
fn operations() -> Vec<Operation> {
    use Kind::*;
    let string = json!({"type":"string"});
    let boolean = json!({"type":"boolean"});
    let integer = json!({"type":"integer"});
    let positive = json!({"type":"integer","minimum":1});
    let lines = json!({"type":"array","items":string});
    let changes = json!({"oneOf":[
        {"type":"array","minItems":1,"maxItems":500,"items":{"type":"object","required":["line","before","after","purpose"],"properties":{"line":positive,"before":lines,"after":lines,"purpose":string,"group":string}}},
        {"type":"object","required":["action","track","placement"],"properties":{"action":{"enum":["split","duplicate","paste","delete","rename"]},"track":string,"targetTrack":string,"placement":positive,"tick":{"type":"integer","minimum":0},"name":string}},
        {"type":"object","required":["action","first","count","name"],"properties":{"action":{"const":"bars_name"},"first":positive,"count":positive,"name":{"type":"string","minLength":1}}},
        {"type":"object","required":["action","first","count"],"properties":{"action":{"const":"remove_bar_name"},"first":positive,"count":positive}}
    ]});
    let mut ops = vec![];
    let mut add = |name: &str, description: &str, kind, properties: Value, required: Vec<&str>| {
        ops.push(Operation {
            name: name.into(),
            description: description.into(),
            kind,
            destructive: false,
            undoable: matches!(name, "propose" | "freeze" | "unfreeze" | "undo" | "redo"),
            // The screen gets 8 seconds to start and 30 in all. Leave room for its answer.
            timeout: Some(Duration::from_secs(32)),
            input: json!({"type":"object","properties":properties,"required":required}),
        });
    };
    add("inspect", "曲と版、選択範囲を読む", Read, json!({}), vec![]);
    add(
        "validate",
        "変更案を検査する",
        Read,
        json!({"base":string,"changes":changes}),
        vec!["base", "changes"],
    );
    add(
        "propose",
        "変更案を送る",
        Change,
        json!({"changes":changes,"preview":boolean,"name":string,"summary":string,"prompt":string,"namedProposal":boolean,"alternatives":{"type":"array","maxItems":7,"items":{"type":"object","required":["name","changes"],"properties":{"name":string,"summary":string,"changes":changes}}}}),
        vec!["changes"],
    );
    add(
        "compare",
        "聴き比べを切り替える",
        Change,
        json!({"side":{"enum":["A","B"]}}),
        vec!["side"],
    );
    add(
        "transport",
        "再生位置と再生状態を変える",
        Change,
        json!({"play":boolean,"tick":integer}),
        vec![],
    );
    for (n, d) in [("undo", "元に戻す"), ("redo", "やり直す")] {
        add(n, d, Change, json!({}), vec![])
    }
    for (n, d) in [("freeze", "音を固定する"), ("unfreeze", "固定を解除する")] {
        add(
            n,
            d,
            Change,
            json!({"track":string,"preview":boolean}),
            vec!["track"],
        )
    }
    add(
        "freeze_status",
        "固定の進み具合を読む",
        Read,
        json!({}),
        vec![],
    );
    add(
        "export",
        "書き出しを始める",
        Change,
        json!({"game":boolean,"master":boolean,"intro":boolean,"rate":integer,"stem":integer,"from":integer,"to":integer,"dry":boolean,"tail":boolean,"formats":{"type":"array","items":{"enum":["wav","flac","mp3","ogg","aiff","aac","m4a"]}}}),
        vec![],
    );
    add(
        "export_status",
        "書き出しの進み具合を読む",
        Read,
        json!({}),
        vec![],
    );
    add(
        "export_cancel",
        "書き出しを取り消す",
        Change,
        json!({"id":string}),
        vec!["id"],
    );
    ops
}

thread_local! {static HTTP_KEY:std::cell::RefCell<Option<String>>=const{std::cell::RefCell::new(None)};}

// Old clients can omit purpose and send large scores. Keep the original
// parser and response shape for those calls and for unnumbered changes.
pub(super) fn http(path: &str, bytes: &[u8]) -> std::result::Result<Vec<u8>, String> {
    if bytes.len() > LIMIT || path != "/control/run" {
        return handle(path, bytes);
    }
    let Ok(mut envelope) = serde_json::from_slice::<Value>(bytes) else {
        return handle(path, bytes);
    };
    let key = envelope["token"].as_str().ok_or(DENIED)?;
    if !valid(key) {
        return Err(DENIED.into());
    }
    let key = key.to_owned();
    let mut data = envelope["data"].take();
    let Some(map) = data.as_object_mut() else {
        return handle(path, bytes);
    };
    let Some(name) = map
        .remove("method")
        .and_then(|v| v.as_str().map(String::from))
    else {
        return handle(path, bytes);
    };
    let map = data.as_object().unwrap();
    let id = envelope
        .get("request")
        .or_else(|| map.get("request"))
        .and_then(Value::as_str);
    let time = envelope.get("time").or_else(|| map.get("time"));
    if time.is_some_and(|t| t.as_u64().is_none()) || data.to_string().contains(&key) {
        return handle(path, bytes);
    }
    if envelope
        .get("request")
        .or_else(|| map.get("request"))
        .is_some()
        && id.is_none()
    {
        return handle(path, bytes);
    }
    let request = match (name.as_str(), id) {
        ("freeze_status" | "export_status", None) if time.is_none() => Request::Read {
            call: Call { name, input: data },
        },
        ("propose" | "undo" | "redo" | "unfreeze", Some(id))
            if data["base"].is_string()
                && data["changes"]
                    .as_array()
                    .is_none_or(|a| a.iter().all(|c| c["purpose"].is_string())) =>
        {
            let request = id.to_owned();
            let time = time.and_then(Value::as_u64);
            let map = data.as_object_mut().unwrap();
            map.remove("request");
            map.remove("time");
            let base = map.remove("base").unwrap().as_str().unwrap().to_owned();
            Request::Change {
                base,
                request,
                time,
                mode: None,
                calls: vec![Call { name, input: data }],
            }
        }
        _ => return handle(path, bytes),
    };
    if let Request::Change { calls, .. } = &request {
        let Some(op) = operations().into_iter().find(|o| o.name == calls[0].name) else {
            return handle(path, bytes);
        };
        if !accepts(&op.input, &calls[0].input) {
            return handle(path, bytes);
        }
    }
    if serde_json::to_vec(&json!({"key":key,"request":request}))
        .unwrap()
        .len()
        > LIMIT
    {
        return handle(path, bytes);
    }
    HTTP_KEY.with(|k| k.replace(Some(key)));
    let result = route::<Editor>(&work(), &request);
    HTTP_KEY.with(|k| k.take());
    let v = match result {
        Ok(mut v) if matches!(request, Request::Change { .. }) => v["result"].take(),
        Ok(v) => v,
        Err(e) => json!({"error":Editor::message(&e),"detail":e}),
    };
    Ok(v.to_string().into_bytes())
}

fn accepts(schema: &Value, v: &Value) -> bool {
    if let Some(choices) = schema["oneOf"].as_array() {
        return choices.iter().any(|s| accepts(s, v));
    }
    if let Some(options) = schema["enum"].as_array() {
        return options.contains(v);
    }
    if let Some(c) = schema.get("const") {
        return c == v;
    }
    match schema["type"].as_str() {
        Some("object") => {
            v.is_object()
                && schema["required"]
                    .as_array()
                    .is_none_or(|keys| keys.iter().all(|k| v.get(k.as_str().unwrap()).is_some()))
                && schema["properties"].as_object().is_none_or(|fields| {
                    fields
                        .iter()
                        .all(|(k, s)| v.get(k).is_none_or(|x| accepts(s, x)))
                })
        }
        Some("array") => v.as_array().is_some_and(|a| {
            a.len() as u64 >= schema["minItems"].as_u64().unwrap_or(0)
                && a.len() as u64 <= schema["maxItems"].as_u64().unwrap_or(u64::MAX)
                && a.iter().all(|x| accepts(&schema["items"], x))
        }),
        Some("boolean") => v.is_boolean(),
        Some("string") => v
            .as_str()
            .is_some_and(|s| s.len() as u64 >= schema["minLength"].as_u64().unwrap_or(0)),
        Some("integer") => v
            .as_i64()
            .is_some_and(|i| i >= schema["minimum"].as_i64().unwrap_or(i64::MIN)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limits_and_inputs() {
        assert_eq!(<Editor as Tool>::LIMIT, 16_000_000);
        assert_eq!(
            Editor::message(&Error::Invalid {
                field: "length".into()
            }),
            LARGE
        );
        let op = operations()
            .into_iter()
            .find(|o| o.name == "propose")
            .unwrap();
        assert!(!accepts(&op.input, &json!({"changes":[]})));
        assert!(accepts(
            &op.input,
            &json!({"changes":{"action":"remove_bar_name","first":1,"count":1}})
        ));
        let dir = std::env::temp_dir().join(format!("theo-test-size-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let gate = Lock::new();
        let owner = Owner::acquire_for::<Editor>(&dir, Duration::ZERO, Some(gate), || {}).unwrap();
        let request = Request::Read {
            call: Call {
                name: "inspect".into(),
                input: json!({"text":"x".repeat(LIMIT)}),
            },
        };
        assert!(
            matches!(route::<Editor>(&dir,&request),Err(Error::Invalid{field}) if field=="length")
        );
        drop(owner);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn locked_owner() {
        let dir = std::env::temp_dir().join(format!("theo-test-bridge-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let gate = Lock::new();
        let owner =
            Owner::acquire_for::<Editor>(&dir, Duration::ZERO, Some(gate.clone()), || {}).unwrap();
        let request = Request::Status {
            request: "test".into(),
            time: None,
        };
        gate.allow("only-test");
        for key in ["", "other", "only-test"] {
            if key == "only-test" {
                gate.deny()
            }
            HTTP_KEY.with(|k| k.replace(Some(key.into())));
            assert!(matches!(
                route::<Editor>(&dir, &request),
                Err(Error::Denied)
            ));
        }
        HTTP_KEY.with(|k| k.take());
        drop(owner);
        std::fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn delivery_lifetime() {
        let key = uuid::Uuid::new_v4().to_string();
        SESSION.lock().unwrap().replace(key.clone());
        let input = json!({"token":key,"data":{"method":"inspect"}}).to_string();
        // Work the screen has started may take longer than the time it had to start.
        std::thread::scope(|scope| {
            let slow = scope.spawn(|| handle("/control/run", input.as_bytes()));
            let until = std::time::Instant::now() + Duration::from_secs(2);
            while PENDING.lock().unwrap().is_none() {
                assert!(std::time::Instant::now() < until);
                std::thread::yield_now()
            }
            let id = {
                let mut slot = PENDING.lock().unwrap();
                let r = slot.as_mut().unwrap();
                r.claimed = true;
                r.id.clone()
            };
            let start = json!({"token":key,"id":id}).to_string();
            assert_eq!(handle("/control/start", start.as_bytes()).unwrap(), b"true");
            let left = PENDING.lock().unwrap().as_ref().unwrap().end - std::time::Instant::now();
            assert!(left > Duration::from_secs(20));
            let reply = json!({"token":key,"id":id,"result":{"ok":true}}).to_string();
            handle("/control/reply", reply.as_bytes()).unwrap();
            assert_eq!(slow.join().unwrap().unwrap(), br#"{"ok":true}"#);
        });
        std::thread::scope(|scope| {
            let first = scope.spawn(|| handle("/control/run", input.as_bytes()));
            let until = std::time::Instant::now() + Duration::from_secs(2);
            while PENDING.lock().unwrap().is_none() {
                assert!(std::time::Instant::now() < until);
                std::thread::yield_now()
            }
            assert!(handle("/control/run", input.as_bytes()).is_err());
            let mut slot = PENDING.lock().unwrap();
            let r = slot.as_mut().unwrap();
            r.claimed = true;
            r.end = std::time::Instant::now();
            let start = json!({"token":key,"id":r.id}).to_string();
            drop(slot);
            assert_eq!(
                handle("/control/start", start.as_bytes()).unwrap(),
                b"false"
            );
            session(&key, false).unwrap();
            assert!(first.join().unwrap().is_err());
            assert!(handle("/control/run", input.as_bytes()).is_err());
            // Another screen may take over a session that was never closed.
            SESSION.lock().unwrap().replace("gone".into());
            GATE.get_or_init(Lock::new).allow("gone");
            session("gone", false).unwrap();
            assert!(!valid("gone"));
        });
    }
}

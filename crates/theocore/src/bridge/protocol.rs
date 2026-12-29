use super::*;
use std::{
    collections::HashMap,
    io::{self, BufRead, Read, Write},
    path::PathBuf,
    sync::{Arc, Mutex, mpsc},
    thread,
};
const VERSION: &str = "io.modelcontextprotocol/protocolVersion";
const CAPS: &str = "io.modelcontextprotocol/clientCapabilities";
const NEW: &str = "2026-07-28";
const OLD: &str = "2025-11-25";
const FIRST: &str = "2025-06-18";
fn failure<T: Tool>(e: &Error) -> Value {
    json!({"error":e,"message":T::message(e)})
}
fn string(v: &Value, k: &str) -> Result<String> {
    v[k].as_str()
        .filter(|s| !s.trim().is_empty())
        .map(String::from)
        .ok_or_else(|| Error::invalid(k))
}
fn operations<T: Tool>() -> Vec<Operation> {
    let mut ops = T::operations();
    ops.sort_by(|a, b| a.name.cmp(&b.name));
    ops
}
fn schema(op: Operation, fixed: bool) -> Value {
    let read = op.kind == Kind::Read;
    let mut properties = json!({"input":op.input});
    let mut required = Vec::new();
    if op
        .input
        .get("required")
        .and_then(Value::as_array)
        .is_some_and(|v| !v.is_empty())
    {
        required.push("input")
    }
    if !fixed {
        properties["work"] = json!({"type":"string"});
        required.push("work")
    }
    if !read {
        for key in ["base", "request"] {
            properties[key] = json!({"type":"string"});
            required.push(key)
        }
        properties["time"] =
            json!({"type":"integer","minimum":0,"description":"依頼を出した時刻（Unixミリ秒）"});
        properties["mode"] = json!({"enum":["auto","alternative","diff"]});
    }
    json!({"name":op.name,"description":op.description,"inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false},"annotations":{"readOnlyHint":read,"destructiveHint":op.destructive,"idempotentHint":true,"openWorldHint":false}})
}
fn invoke<T: Tool>(op: Operation, fixed: Option<&Path>, mut args: Value) -> Result<Value> {
    let map = args
        .as_object_mut()
        .ok_or_else(|| Error::invalid("arguments"))?;
    let work = match fixed {
        Some(p) => p.to_owned(),
        None => PathBuf::from(
            map.remove("work")
                .and_then(|v| v.as_str().map(String::from))
                .filter(|s| !s.is_empty())
                .ok_or_else(|| Error::invalid("work"))?,
        ),
    };
    let input = map.remove("input").unwrap_or_else(|| json!({}));
    let call = Call {
        name: op.name,
        input,
    };
    let r = if op.kind == Kind::Read {
        Request::Read { call }
    } else {
        let base = string(&args, "base")?;
        let request = string(&args, "request")?;
        let map = args.as_object_mut().unwrap();
        map.remove("base");
        map.remove("request");
        let time = map
            .remove("time")
            .map(|v| v.as_u64().ok_or_else(|| Error::invalid("time")))
            .transpose()?;
        let mode = map
            .remove("mode")
            .map(serde_json::from_value)
            .transpose()
            .map_err(|_| Error::invalid("mode"))?;
        Request::Change {
            base,
            request,
            time,
            mode,
            calls: vec![call],
        }
    };
    if let Some(k) = args.as_object().unwrap().keys().next() {
        return Err(Error::invalid(k));
    }
    route::<T>(&work, &r)
}
fn output(v: &Value) -> io::Result<()> {
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, v)?;
    out.write_all(b"\n")?;
    out.flush()
}
/// 実行ファイル名を除く引数を渡す。通常起動は None、操作時は終了コードを返す。
pub fn cli<T: Tool>(args: &[String]) -> Option<i32> {
    let cmd = args.first()?.as_str();
    if !matches!(cmd, "operations" | "mcp" | "status" | "batch")
        && operation::<T>(cmd).is_err()
        && !args.iter().any(|x| x == "--json")
    {
        return None;
    }
    let result = command::<T>(cmd, &args[1..]);
    Some(match result {
        Ok(None) => 0,
        Ok(Some(v)) => {
            if output(&v).is_ok() {
                0
            } else {
                11
            }
        }
        Err(e) => {
            let _ = output(&failure::<T>(&e));
            e.info().0
        }
    })
}
fn command<T: Tool>(cmd: &str, args: &[String]) -> Result<Option<Value>> {
    if cmd == "operations" {
        if !args.is_empty() && args != ["--json"] {
            return Err(Error::invalid("arguments"));
        }
        return Ok(Some(json!(operations::<T>())));
    }
    let mut options = json!({});
    for pair in args.chunks(2) {
        let key = pair[0]
            .strip_prefix("--")
            .ok_or_else(|| Error::invalid("arguments"))?;
        if pair.len() != 2 || !options[key].is_null() {
            return Err(Error::invalid(key));
        }
        options[key] = json!(pair[1])
    }
    if cmd == "mcp" && args.is_empty() {
        return mcp::<T>(None).map(|_| None);
    }
    let work = PathBuf::from(string(&options, "work")?);
    if cmd == "mcp" && args.len() == 2 {
        return mcp::<T>(Some(work)).map(|_| None);
    }
    if args.len() != 4 && !(cmd == "status" && args.len() == 6 && options.get("time").is_some()) {
        return Err(Error::invalid("arguments"));
    }
    if cmd == "status" {
        return route::<T>(
            &work,
            &Request::Status {
                request: string(&options, "request")?,
                time: options
                    .get("time")
                    .map(|_| {
                        string(&options, "time")?
                            .parse()
                            .map_err(|_| Error::invalid("time"))
                    })
                    .transpose()?,
            },
        )
        .map(Some);
    }
    let mut data = string(&options, "json")?;
    if data == "-" {
        data.clear();
        io::stdin()
            .take(T::LIMIT as u64 + 1)
            .read_to_string(&mut data)
            .map_err(|_| Error::invalid("json"))?;
    }
    if data.len() > T::LIMIT {
        return Err(Error::invalid("length"));
    }
    let mut v: Value = serde_json::from_str(&data).map_err(|_| Error::invalid("json"))?;
    if cmd == "batch" {
        if !v.is_object() {
            return Err(Error::invalid("calls"));
        }
        v["type"] = json!("change");
        return route::<T>(
            &work,
            &serde_json::from_value(v).map_err(|_| Error::invalid("calls"))?,
        )
        .map(Some);
    }
    let op = operation::<T>(cmd)?;
    if op.kind == Kind::Read {
        v = json!({"input":v})
    }
    invoke::<T>(op, Some(&work), v).map(Some)
}
fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}
/// 絵は、文字のままではAIが見られないので、MCP の絵として分けて渡す。
fn content(bad: bool, mut data: Value) -> Value {
    let image = &data["image"];
    let picture = (!bad && image["mimeType"].is_string() && image["data"].is_string())
        .then(|| json!({"type":"image","mimeType":image["mimeType"],"data":image["data"]}));
    if picture.is_some() {
        data.as_object_mut().unwrap().remove("image");
    }
    let mut list = vec![json!({"type":"text","text":data.to_string()})];
    list.extend(picture);
    json!({"content":list,"structuredContent":data,"isError":bad})
}
fn rpc<T: Tool>(v: &Value, work: Option<&Path>, legacy: bool) -> Value {
    let id = &v["id"];
    let p = &v["params"];
    let method = v["method"].as_str().unwrap_or("");
    let meta = &p["_meta"];
    let modern = method != "initialize"
        && (!legacy
            || meta.get(VERSION).is_some()
            || meta.get(CAPS).is_some()
            || method == "server/discover");
    let invalid = || error(id, -32602, "引数が正しくありません");
    if v.get("params").is_some() && !p.is_object() {
        return invalid();
    }
    if modern {
        if !meta[CAPS].is_object() || !meta[VERSION].is_string() {
            return invalid();
        }
        if meta[VERSION] != NEW {
            let mut e = error(id, -32022, "対応していない版です");
            e["error"]["data"] = json!({"supported":[NEW,OLD,FIRST],"requested":meta[VERSION]});
            return e;
        }
    }
    let info = json!({"name":"theocore","version":env!("CARGO_PKG_VERSION")});
    let mut result = match method {
        "initialize" => {
            if !p["protocolVersion"].is_string()
                || !p["capabilities"].is_object()
                || !p["clientInfo"].is_object()
            {
                return invalid();
            }
            json!({"protocolVersion":if p["protocolVersion"]==FIRST{FIRST}else{OLD},"capabilities":{"tools":{}},"serverInfo":info})
        }
        "ping" => json!({}),
        "server/discover" => {
            json!({"supportedVersions":[NEW,OLD,FIRST],"capabilities":{"tools":{}},"_meta":{"io.modelcontextprotocol/serverInfo":info}})
        }
        "tools/list" => {
            json!({"tools":operations::<T>().into_iter().map(|o|schema(o,work.is_some())).collect::<Vec<_>>()})
        }
        "tools/call" => {
            let Ok(name) = string(p, "name") else {
                return invalid();
            };
            let Ok(op) = operation::<T>(&name) else {
                return error(id, -32602, "操作がありません");
            };
            let args = p.get("arguments").cloned().unwrap_or_else(|| json!({}));
            if !args.is_object() {
                return invalid();
            }
            let (bad, data) = match invoke::<T>(op, work, args) {
                Ok(v) if v.is_object() => (false, v),
                Ok(v) => (false, json!({"result":v})),
                Err(e) => (true, failure::<T>(&e)),
            };
            content(bad, data)
        }
        _ => return error(id, -32601, "メソッドがありません"),
    };
    if modern {
        result["resultType"] = json!("complete");
        if matches!(method, "tools/list" | "server/discover") {
            result["ttlMs"] = json!(0);
            result["cacheScope"] = json!("private")
        }
    }
    json!({"jsonrpc":"2.0","id":id,"result":result})
}
fn mcp<T: Tool>(work: Option<PathBuf>) -> Result<()> {
    let (tx, rx) = mpsc::sync_channel::<(Value, bool, u64)>(64);
    let pending = Arc::new(Mutex::new(HashMap::<String, u64>::new()));
    let queue = pending.clone();
    let worker = thread::spawn(move || {
        while let Ok((v, legacy, ticket)) = rx.recv() {
            let key = v["id"].to_string();
            if queue.lock().unwrap().get(&key) != Some(&ticket) {
                continue;
            }
            let response = rpc::<T>(&v, work.as_deref(), legacy);
            let deliver = {
                let mut q = queue.lock().unwrap();
                q.get(&key) == Some(&ticket) && q.remove(&key).is_some()
            };
            if deliver && output(&response).is_err() {
                break;
            }
        }
    });
    let mut legacy = false;
    let mut ticket = 0;
    let mut input = io::stdin().lock();
    loop {
        let mut line = Vec::new();
        if input
            .by_ref()
            .take(T::LIMIT as u64 + 1)
            .read_until(b'\n', &mut line)
            .map_err(|_| Error::Disconnected)?
            == 0
        {
            break;
        }
        if line.len() > T::LIMIT {
            if !line.ends_with(b"\n") {
                input.skip_until(b'\n').map_err(|_| Error::Disconnected)?;
            }
            let _ = output(&error(&Value::Null, -32700, "入力が長すぎます"));
            continue;
        }
        let Ok(v) = serde_json::from_slice::<Value>(&line) else {
            let _ = output(&error(&Value::Null, -32700, "JSONを読めません"));
            continue;
        };
        if v["jsonrpc"] != "2.0"
            || !v["method"].is_string()
            || v.get("id").is_some()
                && !(v["id"].is_string() || v["id"].is_i64() || v["id"].is_u64())
        {
            let _ = output(&error(&Value::Null, -32600, "依頼が正しくありません"));
            continue;
        }
        if v.get("id").is_none() {
            if v["method"] == "notifications/cancelled" {
                pending
                    .lock()
                    .unwrap()
                    .remove(&v["params"]["requestId"].to_string());
            }
            continue;
        }
        let key = v["id"].to_string();
        if pending.lock().unwrap().contains_key(&key) {
            let _ = output(&error(&v["id"], -32600, "番号が重複しています"));
            continue;
        }
        if v["method"] == "initialize" {
            legacy = true
        }
        ticket += 1;
        pending.lock().unwrap().insert(key.clone(), ticket);
        if let Err(e) = tx.try_send((v, legacy, ticket)) {
            pending.lock().unwrap().remove(&key);
            let _ = output(&error(
                &match e {
                    mpsc::TrySendError::Full((v, _, _))
                    | mpsc::TrySendError::Disconnected((v, _, _)) => v,
                }["id"],
                -32603,
                "使用中です",
            ));
        }
    }
    pending.lock().unwrap().clear();
    drop(tx);
    worker.join().map_err(|_| Error::Disconnected)
}

#[test]
fn pictures_are_shown_not_spelled_out() {
    let picture = json!({"mimeType":"image/png","data":"iVBORw=="});
    let v = content(false, json!({"width":4,"image":picture}));
    assert_eq!(
        v["content"][1],
        json!({"type":"image","mimeType":"image/png","data":"iVBORw=="})
    );
    assert_eq!(v["structuredContent"], json!({"width":4}));
    assert_eq!(v["content"][0]["text"], r#"{"width":4}"#);
    // 名前が同じだけの普通の値と、失敗の返事は、そのまま返す。
    for (bad, data) in [
        (false, json!({"image":"空.png"})),
        (true, json!({"image":picture})),
    ] {
        let v = content(bad, data.clone());
        assert_eq!(v["content"].as_array().unwrap().len(), 1);
        assert_eq!(v["structuredContent"], data);
    }
}

#![cfg(feature = "bridge")]
use serde_json::{Value, json};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use theocore::bridge::Owner;
struct Work {
    path: PathBuf,
    grid: bool,
}
impl Drop for Work {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.path).unwrap()
    }
}
struct Server(Child);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
impl Work {
    fn new(grid: bool) -> Self {
        // Macの時計は刻みが粗く、並んで始まる試験が同じ時刻になる。
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = std::env::temp_dir().join(format!(
            "窓口 試験 {} {} {}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&path).unwrap();
        Self { path, grid }
    }
    fn cmd(&self, op: &str) -> Command {
        // cargoの版で試験の置き場所の深さが違うので、上へたどって探す。
        let name = format!("examples/bridge_mock{}", std::env::consts::EXE_SUFFIX);
        let exe = std::env::current_exe()
            .unwrap()
            .ancestors()
            .map(|dir| dir.join(&name))
            .find(|path| path.is_file())
            .unwrap();
        let mut c = Command::new(exe);
        if self.grid {
            c.arg("--grid");
        }
        c.arg(op);
        if op == "operations" {
            return c;
        }
        if op != "serve" {
            c.arg("--work");
        }
        c.arg(&self.path);
        c
    }
    fn call(&self, op: &str, input: &Value, code: i32) -> Value {
        let o = self
            .cmd(op)
            .args(["--json", &input.to_string()])
            .output()
            .unwrap();
        assert_eq!(o.status.code(), Some(code), "{o:?}");
        serde_json::from_slice(&o.stdout).unwrap()
    }
    fn change(&self) -> Value {
        json!({"base":"0","request":"一","input":{"value":if self.grid{json!(3)}else{json!("雪")}}})
    }
    fn status(&self) -> Value {
        let o = self
            .cmd("status")
            .args(["--request", "一"])
            .output()
            .unwrap();
        serde_json::from_slice(&o.stdout).unwrap()
    }
    fn server(&self, flags: &[&str]) -> Server {
        let mut s = Server(
            self.cmd("serve")
                .args(flags)
                .stdout(Stdio::piped())
                .spawn()
                .unwrap(),
        );
        let mut line = String::new();
        BufReader::new(s.0.stdout.take().unwrap())
            .read_line(&mut line)
            .unwrap();
        assert_eq!(line.trim(), "ready");
        s
    }
}
#[test]
fn transaction() {
    for grid in [false, true] {
        let w = Work::new(grid);
        let mut c = w.change();
        let batch = json!({"base":"0","request":"一","calls":[{"name":"edit","input":c["input"]},{"name":"edit","input":{}}]});
        assert_eq!(w.call("batch", &batch, 2)["error"]["index"], 2);
        assert_eq!(w.status()["status"], "unknown");
        let result = w.call("edit", &c, 0);
        assert_eq!(result["result"]["base"], "1");
        assert_eq!(result["stamp"], "1");
        c["time"] = json!(u64::MAX);
        assert_eq!(w.call("edit", &c, 0), result);
        assert_eq!(w.status()["result"], result["result"]);
        assert_eq!(w.status()["stamp"], result["stamp"]);
        c["mode"] = json!("auto");
        assert_eq!(w.call("edit", &c, 5)["error"]["kind"], "reused");
        c["request"] = json!("二");
        assert_eq!(w.call("edit", &c, 4)["error"]["current"], "1");
        c["base"] = json!("1");
        c["mode"] = json!("alternative");
        w.call("edit", &c, 9);
        c["mode"] = json!("auto");
        let server = w.server(&["--diff"]);
        assert_eq!(w.call("edit", &c, 0)["result"]["mode"], "diff");
        assert_eq!(w.call("read_word", &json!({}), 0)["pid"], server.0.id());
        let other = Work::new(grid);
        assert_eq!(other.call("read_word", &json!({}), 0)["base"], "0");
        drop(server);
        assert_eq!(w.call("read_word", &json!({}), 0)["base"], "1");
    }
}
#[test]
fn crash() {
    for grid in [false, true] {
        for (flag, code, status) in [("--before", 81, "unknown"), ("--after", 82, "applied")] {
            let w = Work::new(grid);
            let mut s = w.server(&[flag]);
            let o = w
                .cmd("edit")
                .args(["--json", &w.change().to_string()])
                .output()
                .unwrap();
            assert!(!o.status.success());
            assert_eq!(s.0.wait().unwrap().code(), Some(code));
            assert_eq!(w.status()["status"], status);
            assert_eq!(w.call("edit", &w.change(), 0)["result"]["base"], "1");
        }
    }
}
#[test]
fn concurrent() {
    for grid in [false, true] {
        let w = Work::new(grid);
        let hold = w.path.join("hold");
        fs::write(&hold, []).unwrap();
        let mut child = w
            .cmd("edit")
            .args(["--json", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        write!(child.stdin.take().unwrap(), "{}", w.change()).unwrap();
        let start = Instant::now();
        while w.status()["status"] != "running" {
            assert!(start.elapsed() < Duration::from_secs(30));
        }
        let second = std::thread::scope(|s| {
            let second = s.spawn(|| w.call("edit", &w.change(), 0));
            std::thread::sleep(Duration::from_millis(160));
            fs::remove_file(&hold).unwrap();
            second.join().unwrap()
        });
        let o = child.wait_with_output().unwrap();
        assert_eq!(serde_json::from_slice::<Value>(&o.stdout).unwrap(), second);
        assert_eq!(second["result"]["base"], "1");
    }
}
/// 二本目が、実行中、確定の直後、持ち主の入れ替わりのどこで届いても、一度だけ適用し同じ結果を返す。
#[test]
fn handover() {
    let mut bad = Vec::new();
    for round in 0..40u64 {
        let w = Work::new(false);
        let hold = w.path.join("hold");
        fs::write(&hold, []).unwrap();
        let input = w.change().to_string();
        let run = || {
            w.cmd("edit")
                .args(["--json", &input])
                .stdout(Stdio::piped())
                .spawn()
                .unwrap()
        };
        let first = run();
        let start = Instant::now();
        while w.status()["status"] != "running" {
            assert!(start.elapsed() < Duration::from_secs(30));
        }
        // 前半は二本目を先に、後半は確定を先にする。
        let (second, gap) = if round < 20 {
            let second = run();
            std::thread::sleep(Duration::from_millis(round * 5));
            fs::remove_file(&hold).unwrap();
            (second, -(round as i64 * 5))
        } else {
            fs::remove_file(&hold).unwrap();
            std::thread::sleep(Duration::from_millis((round - 20) * 5));
            (run(), (round as i64 - 20) * 5)
        };
        let first = first.wait_with_output().unwrap();
        let second = second.wait_with_output().unwrap();
        let state: Value =
            serde_json::from_slice(&fs::read(w.path.join("bridge-mock.json")).unwrap()).unwrap();
        // 二重の適用は、返事の違いより先に調べる。
        assert_eq!(state["revision"], 1, "{gap}ms 二重に適用した");
        assert_eq!(state["data"]["text"], "雪", "{gap}ms 二重に適用した");
        if !first.status.success() || first.stdout != second.stdout {
            bad.push(format!(
                "{gap}ms 一本目 {:?} {} 二本目 {:?} {}",
                first.status.code(),
                String::from_utf8_lossy(&first.stdout).trim(),
                second.status.code(),
                String::from_utf8_lossy(&second.stdout).trim()
            ));
        }
    }
    assert!(bad.is_empty(), "40回中{}回\n{}", bad.len(), bad.join("\n"));
}
fn exchange(w: &Work, lines: Vec<Value>) -> Vec<Value> {
    exchange_with(w.cmd("mcp").arg("--slow"), lines)
}

fn exchange_with(cmd: &mut Command, lines: Vec<Value>) -> Vec<Value> {
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let count = if lines[0]["method"] == "initialize" {
        4
    } else {
        lines.len()
    };
    let mut stdin = child.stdin.take().unwrap();
    for v in lines {
        writeln!(stdin, "{v}").unwrap()
    }
    let mut out = BufReader::new(child.stdout.take().unwrap());
    let mut responses = Vec::new();
    for _ in 0..count {
        let mut line = String::new();
        out.read_line(&mut line).unwrap();
        responses.push(serde_json::from_str(&line).unwrap());
    }
    drop(stdin);
    assert!(child.wait().unwrap().success());
    assert!(out.lines().next().is_none());
    responses
}

fn rpc_call(name: &str, args: Value) -> Value {
    json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{
        "name":name,"arguments":args,"_meta":{
            "io.modelcontextprotocol/protocolVersion":"2026-07-28",
            "io.modelcontextprotocol/clientCapabilities":{}
        }
    }})
}

#[test]
fn pending_change() {
    for mcp in [false, true] {
        let w = Work::new(false);
        let _server = w.server(&["--short", "--slow"]);
        let change = w.change();
        let error = if mcp {
            let response = exchange(&w, vec![rpc_call("edit", change.clone())]);
            let result = &response[0]["result"];
            assert_eq!(result["isError"], true);
            result["structuredContent"]["error"].clone()
        } else {
            w.call("edit", &change, 13)["error"].clone()
        };
        assert_eq!(error, json!({"kind":"pending","request":"一"}));
        let start = Instant::now();
        let result = loop {
            let status = w.status();
            if status["status"] == "applied" {
                break json!({"result":status["result"],"stamp":status["stamp"]});
            }
            assert_eq!(status["status"], "running");
            assert!(start.elapsed() < Duration::from_secs(5));
            std::thread::sleep(Duration::from_millis(50));
        };
        assert_eq!(result["result"]["base"], "1");
        assert_eq!(w.call("edit", &change, 0), result);
    }
}

#[test]
fn waiting_running_applied() {
    let w = Work::new(false);
    let hold = w.path.join("hold");
    fs::write(&hold, []).unwrap();
    let _server = w.server(&["--paused"]);
    let child = w
        .cmd("edit")
        .args(["--json", &w.change().to_string()])
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let start = Instant::now();
    while !w.path.join("queued").exists() {
        assert!(start.elapsed() < Duration::from_secs(5));
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(w.status()["status"], "waiting");
    fs::write(w.path.join("resume"), []).unwrap();
    let start = Instant::now();
    while w.status()["status"] != "running" {
        assert!(start.elapsed() < Duration::from_secs(5));
    }
    fs::remove_file(hold).unwrap();
    let out = child.wait_with_output().unwrap();
    assert!(out.status.success());
    let reply: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(
        w.status(),
        json!({"status":"applied","stamp":"1","result":reply["result"]})
    );
    assert_eq!(
        w.cmd("status")
            .args(["--request", "二", "--time", &u64::MAX.to_string()])
            .output()
            .map(|o| serde_json::from_slice::<Value>(&o.stdout).unwrap())
            .unwrap()["status"],
        "not_applied"
    );
}

#[test]
fn expired_queue_never_runs() {
    let w = Work::new(false);
    let _server = w.server(&["--paused"]);
    assert_eq!(w.call("edit", &w.change(), 12)["error"]["kind"], "timeout");
    assert_eq!(w.status()["status"], "unknown");
    assert_eq!(w.call("read_word", &json!({}), 0)["base"], "0");
}

#[test]
fn read_deadline() {
    let w = Work::new(false);
    let _server = w.server(&["--short"]);
    assert_eq!(
        w.call("read_word", &json!({}), 12)["error"]["kind"],
        "timeout"
    );
    let response = exchange(&w, vec![rpc_call("read_word", json!({}))]);
    assert_eq!(
        response[0]["result"]["structuredContent"]["error"]["kind"],
        "timeout"
    );
}

#[test]
fn extended_read() {
    let w = Work::new(false);
    let server = w.server(&["--long-read"]);
    let start = Instant::now();
    assert_eq!(w.call("read_word", &json!({}), 0)["pid"], server.0.id());
    assert!(start.elapsed() > Duration::from_secs(5));
}

#[test]
fn stop_idle_listener() {
    let w = Work::new(false);
    let owner = Owner::acquire(&w.path, Duration::ZERO).unwrap();
    std::thread::sleep(Duration::from_millis(50));
    let start = Instant::now();
    drop(owner);
    assert!(start.elapsed() < Duration::from_secs(1));
    drop(Owner::acquire(&w.path, Duration::ZERO).unwrap());
}

/// 起動の途中の子が錠を写し持っていても、閉じた側はすぐに明け渡す。
#[cfg(unix)]
#[test]
fn release_while_starting_children() {
    let w = Work::new(false);
    let done = std::sync::atomic::AtomicBool::new(false);
    let failed = std::thread::scope(|s| {
        for _ in 0..4 {
            s.spawn(|| {
                while !done.load(std::sync::atomic::Ordering::Relaxed) {
                    let _ = Command::new("true").status();
                }
            });
        }
        let failed = (0..300)
            .filter(|_| Owner::acquire(&w.path, Duration::ZERO).is_err())
            .count();
        done.store(true, std::sync::atomic::Ordering::Relaxed);
        failed
    });
    assert_eq!(failed, 0);
}

#[cfg(unix)]
fn cpu() -> Duration {
    unsafe extern "C" {
        fn clock() -> std::os::raw::c_long;
    }
    let ticks = unsafe { clock() };
    assert!(ticks >= 0);
    Duration::from_micros(ticks as u64)
}

#[cfg(windows)]
fn cpu() -> Duration {
    use windows::Win32::{
        Foundation::FILETIME,
        System::Threading::{GetCurrentProcess, GetProcessTimes},
    };
    let [mut created, mut exit, mut kernel, mut user] = [FILETIME::default(); 4];
    unsafe {
        GetProcessTimes(
            GetCurrentProcess(),
            &mut created,
            &mut exit,
            &mut kernel,
            &mut user,
        )
        .unwrap();
    }
    let ticks = |t: FILETIME| (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime);
    Duration::from_nanos((ticks(kernel) + ticks(user)) * 100)
}

#[test]
#[ignore = "ほかの試験を止めて10秒間測る"]
fn idle_cpu_and_latency() {
    let w = Work::new(false);
    let owner = Owner::acquire(&w.path, Duration::ZERO).unwrap();
    let before = cpu();
    std::thread::sleep(Duration::from_secs(10));
    println!("待機10秒のプロセスCPU時間 {:?}", cpu() - before);
    drop(owner);
    let server = w.server(&[]);
    let mut client = Server(
        w.cmd("mcp")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut input = client.0.stdin.take().unwrap();
    let mut output = BufReader::new(client.0.stdout.take().unwrap());
    let request = rpc_call("read_word", json!({})).to_string();
    let mut times = Vec::new();
    for i in 0..102 {
        let mut line = String::new();
        let start = Instant::now();
        writeln!(input, "{request}").unwrap();
        output.read_line(&mut line).unwrap();
        if i != 0 {
            times.push(start.elapsed());
        }
        let response: Value = serde_json::from_str(&line).unwrap();
        assert_eq!(
            response["result"]["structuredContent"]["pid"],
            server.0.id()
        );
    }
    times.sort_unstable();
    println!("MCP 読み取り101回の中央値 {:?}", times[50]);
}
#[test]
fn protocols() {
    for grid in [false, true] {
        let w = Work::new(grid);
        let mut lines = vec![
            json!({"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{"experimental":{"codex/auth-change":{}},"elicitation":{"form":{},"url":{}}},"clientInfo":{"name":"codex-mcp-client","title":"Codex","version":"0.170.0"}}}),
            json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
            json!({"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"progressToken":0}}}),
            json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"_meta":{"progressToken":1},"name":"read_word","arguments":{}}}),
            json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"edit","arguments":w.change()}}),
            json!({"jsonrpc":"2.0","id":4,"method":"ping"}),
            json!({"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":4}}),
        ];
        let old = exchange(&w, std::mem::take(&mut lines));
        assert_eq!(old.len(), 4, "{old:?}");
        assert_eq!(old[0]["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(old[1]["result"]["tools"][0]["name"], "edit");
        assert_eq!(old[2]["result"]["structuredContent"]["base"], "0");
        assert_eq!(old[3]["result"]["isError"], false);
        let meta = json!({"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}});
        for (id, method) in [
            "server/discover",
            "tools/list",
            "tools/call",
            "ping",
            "ping",
        ]
        .iter()
        .enumerate()
        {
            lines.push(json!({"jsonrpc":"2.0","id":id,"method":method,"params":{"_meta":meta}}));
        }
        lines[2]["params"]["name"] = json!("read_word");
        lines[3]["params"]["_meta"]["io.modelcontextprotocol/protocolVersion"] = json!("other");
        lines[4]["params"] = json!({});
        let new = exchange(&w, lines);
        for v in &new[..3] {
            assert_eq!(v["result"]["resultType"], "complete")
        }
        assert_eq!(new[2]["result"]["structuredContent"]["base"], "1");
        assert_eq!(new[3]["error"]["code"], -32022);
        assert_eq!(new[4]["error"]["code"], -32602);
    }
}

#[test]
fn app_only() {
    let w = Work::new(false);
    let call = |op: &str, input: Value, code: i32| {
        let output = w
            .cmd(op)
            .args(["--app-only", "--json", &input.to_string()])
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(code), "{output:?}");
        serde_json::from_slice::<Value>(&output.stdout).unwrap()
    };
    let unavailable = || {
        for (op, input) in [("read_word", json!({})), ("edit", w.change())] {
            assert_eq!(call(op, input, 14)["error"]["kind"], "app_required");
        }
    };
    unavailable();
    let other = Work::new(false);
    let _other_app = other.server(&["--app-only"]);
    unavailable();
    assert!(fs::read_dir(&w.path).unwrap().next().is_none());

    let mut app = w.server(&["--app-only", "--after"]);
    assert_eq!(call("read_word", json!({}), 0)["pid"], app.0.id());
    assert_eq!(
        call("edit", w.change(), 13)["error"],
        json!({"kind":"pending","request":"一"})
    );
    assert_eq!(app.0.wait().unwrap().code(), Some(82));
    unavailable();

    let _reopened = w.server(&["--app-only"]);
    assert_eq!(call("edit", w.change(), 0)["result"]["base"], "1");
    assert_eq!(call("read_word", json!({}), 0)["data"]["text"], "雪");
}

#[test]
fn app_only_descriptions() {
    let w = Work::new(false);
    let output = w.cmd("operations").arg("--app-only").output().unwrap();
    assert!(output.status.success());
    let ops: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(ops[0]["description"], "文章を追記する");
    let list = json!({"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{
        "io.modelcontextprotocol/protocolVersion":"2026-07-28",
        "io.modelcontextprotocol/clientCapabilities":{}
    }}});
    let replies = exchange_with(w.cmd("mcp").arg("--app-only"), vec![list]);
    assert_eq!(
        replies[0]["result"]["tools"][0]["description"],
        ops[0]["description"]
    );
}

#[test]
fn standalone_after_app_exit() {
    let w = Work::new(false);
    drop(w.server(&[]));
    assert_eq!(w.call("edit", &w.change(), 0)["result"]["base"], "1");
    assert_eq!(w.call("read_word", &json!({}), 0)["data"]["text"], "雪");
}

#[test]
fn locked_app_answers_only_the_key() {
    let w = Work::new(false);
    let ask = |op: &str, key: Option<&str>| {
        let mut cmd = w.cmd(op);
        cmd.arg("--locked").env_remove("BRIDGE_MOCK_KEY");
        if let Some(key) = key {
            cmd.env("BRIDGE_MOCK_KEY", key);
        }
        cmd
    };
    let run = |mut cmd: Command, input: Option<String>| -> Value {
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped());
        let mut child = cmd.spawn().unwrap();
        let mut stdin = child.stdin.take().unwrap();
        stdin
            .write_all(input.unwrap_or_default().as_bytes())
            .unwrap();
        drop(stdin);
        serde_json::from_slice(&child.wait_with_output().unwrap().stdout).unwrap()
    };
    let read = |key: Option<&str>| {
        let mut cmd = ask("read_word", key);
        cmd.args(["--json", "{}"]);
        run(cmd, None)
    };
    let status = |key: Option<&str>| {
        let mut cmd = ask("status", key);
        cmd.args(["--request", "一"]);
        run(cmd, None)
    };
    let edit = |key: &str, input: Value| {
        let mut cmd = ask("edit", Some(key));
        cmd.args(["--json", "-"]);
        run(cmd, Some(input.to_string()))
    };
    const KEY: &str = "試験の鍵";
    let app = w.server(&["--locked"]);
    for key in [None, Some(""), Some("違う鍵"), Some("試験の鍵2")] {
        assert_eq!(read(key)["error"]["kind"], "denied", "{key:?}");
        // 照会からも、依頼があったかを知らせない。
        assert_eq!(status(key)["error"]["kind"], "denied", "{key:?}");
    }
    assert_eq!(edit("違う鍵", w.change())["error"]["kind"], "denied");
    assert_eq!(read(Some(KEY))["base"], "0");
    // 既定の4 MiBより長い依頼と返事。
    let mut long = w.change();
    long["input"]["value"] = json!("雪".repeat(2_000_000));
    let reply = edit(KEY, long);
    assert_eq!(reply["stamp"], "1", "{}", reply["error"]);
    assert_eq!(status(Some(KEY))["status"], "applied");
    let text = read(Some(KEY));
    assert_eq!(text["data"]["text"].as_str().unwrap().len(), 6_000_000);
    drop(app);

    // 待っている間に鍵を取り消すと、始めない。
    let w = Work::new(false);
    let _app = w.server(&["--locked", "--paused"]);
    let mut child = w
        .cmd("edit")
        .args(["--locked", "--json", &w.change().to_string()])
        .env("BRIDGE_MOCK_KEY", KEY)
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let start = Instant::now();
    while !w.path.join("queued").exists() {
        assert!(start.elapsed() < Duration::from_secs(5));
        std::thread::sleep(Duration::from_millis(5));
    }
    fs::write(w.path.join("revoke"), []).unwrap();
    fs::write(w.path.join("resume"), []).unwrap();
    let mut out = String::new();
    std::io::Read::read_to_string(&mut child.stdout.take().unwrap(), &mut out).unwrap();
    child.wait().unwrap();
    let reply: Value = serde_json::from_str(&out).unwrap();
    assert_eq!(reply["error"]["kind"], "denied");
    assert!(!w.path.join("bridge-mock.json").exists());
}

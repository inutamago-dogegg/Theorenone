#[path = "settle_tests.rs"]
pub(super) mod settle_tests;
#[path = "talks_tests.rs"]
mod talks_tests;

fn settings() -> Settings {
    Settings {
        client: "other-studio".into(),
        executable: Some(std::env::current_exe().unwrap()),
        directory: std::env::temp_dir(),
        instructions: Default::default(),
        model: None,
        effort: None,
        limits: [Duration::from_secs(90); 2],
        talks: None,
    }
}
#[test]
fn alternate_client_and_folder() {
    let mut opts = settings();
    opts.client = "canvas".into();
    opts.directory
        .push(format!("custom-test-{}", std::process::id()));
    std::fs::create_dir(&opts.directory).unwrap();
    let c = Codex::new(opts.clone());
    assert_eq!(play(&c, "hello").last(), Some(&Event::Finished));
    let path = c.idle.lock().unwrap().as_ref().unwrap().folder.0.clone();
    assert!(path.starts_with(&opts.directory));
    assert!(
        path.file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("canvas-")
    );
    c.shutdown();
    assert!(!path.exists());
    std::fs::remove_dir(opts.directory).unwrap();
}

use super::*;
use crate::assist::{Turn, start};
use compat::{REQUIRED, compatible, overrides};
use std::io;
impl Codex {
    fn trace(&self) -> Vec<Value> {
        self.trace.lock().unwrap().clone()
    }
}
thread_local! {pub(super) static CASE:std::cell::Cell<&'static str>=const{std::cell::Cell::new("normal")};}

const NOTE: &str = "note-only-7dA9";
const PRIVATE: [&str; 4] = ["skill-6aX", "memory-4bY", "user-2cZ", "work-9dW"];

// 子が実際に受け取った物だけをメモリで調べる。環境の値はログに出さない。
fn inspect_input(case: &str, input: &str) {
    fn files(path: &Path, record: &mut Vec<u8>) {
        for entry in fs::read_dir(path).unwrap() {
            let path = entry.unwrap().path();
            record.extend(path.as_os_str().as_encoded_bytes());
            if path.is_dir() {
                files(&path, record);
            } else {
                record.extend(fs::read(path).unwrap());
            }
        }
    }
    let mut record = input.as_bytes().to_vec();
    let cwd = env::current_dir().unwrap();
    record.extend(cwd.as_os_str().as_encoded_bytes());
    for arg in env::args_os() {
        record.extend(arg.as_encoded_bytes());
    }
    for (name, value) in env::vars_os() {
        if case == "private-exec" {
            // 親で用意した起動・一時領域・設定・偽引数のほか、Unixのシェルが
            // 作り直す現在地と起動情報、macOSが起動時に足す文字コードの番号だけを許す。
            // 値は全て下で調べる。子の表示は親に届かないので、名前だけを残す。
            let known = matches!(
                name.to_string_lossy().to_ascii_uppercase().as_str(),
                "SYSTEMROOT"
                    | "WINDIR"
                    | "TEMP"
                    | "TMP"
                    | "TMPDIR"
                    | "HOME"
                    | "USERPROFILE"
                    | "CODEX_HOME"
                    | "THEO_FAKE_ARGS"
                    | "PWD"
                    | "SHLVL"
                    | "_"
                    | "__CF_USER_TEXT_ENCODING"
            );
            if !known {
                fs::write(env::temp_dir().join("unexpected"), name.as_encoded_bytes()).unwrap();
            }
            assert!(known);
        }
        record.extend(name.as_encoded_bytes());
        record.extend(value.as_encoded_bytes());
    }
    files(&cwd, &mut record);
    let marks = if case == "private-exec" {
        &PRIVATE[..]
    } else {
        &[NOTE][..]
    };
    for mark in marks {
        assert!(
            !record.windows(mark.len()).any(|w| w == mark.as_bytes()),
            "混入: {mark}"
        );
    }
}

#[test]
fn note_stays_out_of_app_server() {
    let c = provider("note-server");
    let mut r = request("hello");
    r.note = Some(NOTE.into());
    assert_eq!(run(&c, r).last(), Some(&Event::Finished));
    assert!(c.trace().iter().any(|v| v["submitted"] == true));
    c.shutdown();
}

fn checked_fallback(case: &'static str) {
    let c = provider(case);
    let mut r = request("fallback");
    r.note = Some(NOTE.into());
    r.work = PRIVATE[3].into();
    r.schema = Some(json!({"type":"object"}));
    r.images.push(Image {
        format: Format::Jpeg,
        bytes: vec![1, 2],
    });
    assert_eq!(run(&c, r).last(), Some(&Event::Finished));
    let trace = c.trace();
    let modes: Vec<_> = trace.iter().filter_map(|v| v["mode"].as_str()).collect();
    assert_eq!(modes, ["app-server", "exec"]);
}

#[test]
fn note_stays_out_of_exec() {
    checked_fallback("note-exec");
}

#[test]
fn fallback_excludes_personal_context() {
    if env::var("USERNAME").as_deref() == Ok(PRIVATE[2]) {
        checked_fallback("private-exec");
        fs::write("checked", []).unwrap();
        return;
    }
    let root = Folder::create(&settings()).unwrap();
    let work = root.0.join(PRIVATE[3]);
    let home = root.0.join("home");
    let codex = home.join(".codex");
    let skill = codex.join("skills").join(PRIVATE[0]);
    fs::create_dir_all(&skill).unwrap();
    fs::write(skill.join("SKILL.md"), PRIVATE[0]).unwrap();
    fs::create_dir(codex.join("memories")).unwrap();
    fs::write(codex.join("memories/MEMORY.md"), PRIVATE[1]).unwrap();
    fs::create_dir(&work).unwrap();
    let mut cmd = std::process::Command::new(env::current_exe().unwrap());
    cmd.args([
        "--exact",
        "assist::codex::tests::fallback_excludes_personal_context",
    ])
    .current_dir(&work)
    .env_clear();
    // OSの起動にSystemRootとWINDIR、一時領域にTEMP/TMP/TMPDIR、
    // 偽の設定にHOME/USERPROFILE/CODEX_HOME。THEO_FAKE_ARGSは偽の子の引数。
    for key in ["SystemRoot", "WINDIR"] {
        if let Some(value) = env::var_os(key) {
            cmd.env(key, value);
        }
    }
    for key in ["TEMP", "TMP", "TMPDIR"] {
        cmd.env(key, &root.0);
    }
    cmd.env("HOME", &home)
        .env("USERPROFILE", &home)
        .env("CODEX_HOME", &codex);
    for key in ["USER", "USERNAME", "LOGNAME"] {
        cmd.env(key, PRIVATE[2]);
    }
    for key in ["PWD", "OLDPWD", "INIT_CWD"] {
        cmd.env(key, &work);
    }
    let passed = cmd.status().unwrap().success();
    let unexpected = fs::read_to_string(root.0.join("unexpected")).unwrap_or_default();
    assert!(passed, "余分な環境変数: {unexpected}");
    assert!(work.join("checked").is_file());
}
#[test]
fn exec() {
    if !std::path::Path::new("test-transport").exists() {
        return;
    }
    let prompt = io::read_to_string(io::stdin()).unwrap();
    assert_eq!(prompt, "fallback");
    println!(
        "{}",
        json!({"type":"item.completed","item":{"type":"agent_message","text":"reply"}})
    );
    println!("{}", json!({"type":"turn.completed"}))
}
#[test]
fn fallback_once_before_submission() {
    CASE.set("mismatch");
    let c = Codex::new(settings());
    let events = play(&c, "fallback");
    assert!(events.contains(&Event::Reply("reply".into())));
    assert_eq!(events.last(), Some(&Event::Finished));
    assert!(!events.iter().any(|e| matches!(e, Event::Delta(_))));
    let trace = c.trace();
    assert_eq!(trace.iter().filter(|v| v["mode"] == "exec").count(), 1);
    assert!(!trace.iter().any(|v| v["submitted"] == true));
}
#[test]
fn no_work_is_sent_when_isolation_fails() {
    for case in ["mcp", "hook", "tool"] {
        CASE.set(case);
        let c = Codex::new(settings());
        assert_eq!(
            play(&c, "private-work").last(),
            Some(&Event::Failed(Failure::Isolation { sent: false }))
        );
        assert!(
            !c.trace()
                .iter()
                .any(|v| v["submitted"] == true || v["mode"] == "exec")
        );
    }
}
#[test]
fn stdio() {
    let Ok(case) = std::fs::read_to_string("test-transport") else {
        return;
    };
    let mut count = 0;
    for line in io::stdin()
        .lock()
        .lines()
        .map_while(std::result::Result::ok)
    {
        if case.starts_with("note-") {
            inspect_input(&case, &line);
        }
        if case == "private-exec" {
            for (name, value) in env::vars() {
                assert!(
                    !PRIVATE[2..].iter().any(|m| value.contains(m)),
                    "混入: {name}"
                );
            }
        }
        let r: Value = serde_json::from_str(&line).unwrap();
        if case.starts_with("settle-") && settle_tests::rpc(&case, &r, count) {
            continue;
        }
        if case == "record" && record_rpc(&r) {
            continue;
        }
        match r["method"].as_str().unwrap() {
            "account/read" => {
                assert_eq!(r["params"]["refreshToken"], false);
                println!(
                    "{}",
                    json!({"id":6,"result":{"requiresOpenaiAuth":true,"account":if case=="login"{Value::Null}else{json!({"email":"private"})}}})
                );
            }
            "account/rateLimits/read" => println!(
                "{}",
                json!({"id":7,"result":{"rateLimits":{"primary":{"usedPercent":99,"resetsAt":2000000000},"secondary":{"usedPercent":if case=="limit"{101}else{0},"resetsAt":1900000000}},"rateLimitsByLimitId":{"a":{"primary":{"usedPercent":if case=="limit"{100}else{0},"resetsAt":1800000000}}}}})
            ),
            "initialize" => {
                println!("{}", json!({"id":1,"result":{}}));
                if case == "unread" {
                    fs::write("../unread", "ready").unwrap();
                    thread::sleep(Duration::from_secs(120));
                }
            }
            "config/read" => {
                if case == "listing" {
                    fs::write("../listing", "ready").unwrap();
                    thread::sleep(Duration::from_secs(120));
                }
                let name = if case == "bad-name" {
                    "private.url"
                } else {
                    "fake"
                };
                println!(
                    "{}",
                    json!({"id":8,"result":{"config":{"mcp_servers":{(name):{"command":"private"}}},"origins":{}}})
                );
            }
            "thread/start" | "thread/resume" => {
                let p = &r["params"];
                assert_eq!(p["sandbox"], "read-only");
                assert_eq!(p["approvalPolicy"], "never");
                assert!(p["cwd"].is_string());
                if case == "options" {
                    assert_eq!(p["model"], "model-a");
                    assert_eq!(p["developerInstructions"], "rules");
                    if r["method"] == "thread/resume" {
                        assert_eq!(p["threadId"], ID);
                        assert_eq!(p["excludeTurns"], true);
                        assert!(p.get("environments").is_none() && p.get("dynamicTools").is_none());
                    } else {
                        assert_eq!(p["ephemeral"], false)
                    }
                }
                assert_eq!(
                    r["params"]["config"]["mcp_servers"]["fake"]["enabled"],
                    false
                );
                count += 1;
                println!(
                    "{}",
                    json!({"id":2,"result":{"thread":{"id":if case=="options" || case.starts_with("settle-"){ID.to_string()}else{count.to_string()}}}})
                );
            }
            "mcpServerStatus/list" => println!(
                "{}",
                match case.as_str() {
                    "mismatch" | "note-exec" | "private-exec" =>
                        json!({"id":5,"error":{"code":-32601}}),
                    "hook" => json!({"method":"hook/started"}),
                    "cursor" => json!({"id":5,"result":{"data":[],"nextCursor":"private"}}),
                    "tool" =>
                        json!({"method":"item/started","params":{"item":{"type":"commandExecution"}}}),
                    "mcp" =>
                        json!({"id":5,"result":{"data":[{"name":"fake","args":["private"]},{"name":"other","url":"private","token":"private"}]}}),
                    _ => json!({"id":5,"result":{"data":[]}}),
                }
            ),
            "turn/start" => {
                let id = &r["params"]["threadId"];
                // 指定できる版で、頼まれた時だけ速さが届く。
                let tier = (case == "tier").then(|| json!("priority"));
                assert_eq!(r["params"].get("serviceTier"), tier.as_ref());
                println!(
                    "{}",
                    json!({"method":"turn/started","params":{"threadId":id,"turn":{"id":"test"}}})
                );
                let input = &r["params"]["input"][0]["text"];
                if case == "options" {
                    assert_eq!(r["params"]["effort"], "low");
                    assert_eq!(r["params"]["outputSchema"], json!({"type":"object"}));
                    assert_eq!(r["params"]["environments"], json!([]));
                    assert_eq!(
                        r["params"]["input"][1]["url"],
                        "data:image/webp;base64,/w=="
                    );
                }
                if case == "cut" {
                    println!(
                        "{}",
                        json!({"method":"item/agentMessage/delta","params":{"delta":"private"}})
                    );
                    std::process::exit(1)
                }
                if case == "after" {
                    eprintln!("private network");
                    std::process::exit(2)
                }
                if case.starts_with("limit") {
                    let mut err =
                        json!({"message":"private","codexErrorInfo":"usageLimitExceeded"});
                    if case == "limit-direct" {
                        err["resetsAt"] = json!(1700000000)
                    }
                    println!("{}", json!({"method":"error","params":{"error":err}}));
                    continue;
                }
                if matches!(
                    case.as_str(),
                    "multi" | "echo" | "options" | "large" | "late"
                ) {
                    println!(
                        "{}",
                        json!({"method":"item/agentMessage/delta","params":{"threadId":"elsewhere","delta":"private"}})
                    );
                    println!(
                        "{}",
                        json!({"method":"item/agentMessage/delta","params":{"threadId":id,"delta":"p"}})
                    );
                    let reply = match case.as_str() {
                        "large" => "z".repeat(9 * 1024 * 1024),
                        "options" => "{}".into(),
                        _ => input.as_str().unwrap().to_owned(),
                    };
                    println!(
                        "{}",
                        json!({"method":"item/completed","params":{"threadId":id,"item":{"type":"agentMessage","text":reply}}})
                    );
                    if case == "multi" {
                        println!(
                            "{}",
                            json!({"method":"item/completed","params":{"item":{"type":"agentMessage","text":"second"}}})
                        )
                    }
                    if case != "late" {
                        println!(
                            "{}",
                            json!({"method":"turn/completed","params":{"turn":{"status":"completed"}}})
                        )
                    }
                    continue;
                }

                if input == "research" {
                    let blocked = match case.as_str() {
                        "request" => {
                            json!({"id":10,"method":"item/tool/requestUserInput","params":{"text":"private"}})
                        }
                        "mcp-notice" => json!({"method":"mcpServer/startupStatus/updated"}),
                        "hook-notice" => json!({"method":"hook/completed"}),
                        "normal" => Value::Null,
                        kind => {
                            json!({"method":"item/started","params":{"item":{"type":kind,"url":"https://example.org/private"}}})
                        }
                    };
                    if !blocked.is_null() {
                        println!("{blocked}");
                        continue;
                    }
                }
                if matches!(input.as_str(), Some("research" | "web")) {
                    println!(
                        "{}",
                        json!({"method":"item/started","params":{"threadId":id,"item":{"type":"webSearch","action":{"type":"openPage","url":"https://example.org/secret"}}}})
                    )
                }
                if input == "research" {
                    println!(
                        "{}",
                        json!({"method":"item/completed","params":{"threadId":id,"item":{"type":"webSearch","action":{"type":"other"},"results":[
                            {"ref_id":"turn1view0","url":"https://museum.example/private"},
                            {"ref_id":"turn0search0","url":"https://listed.example/"}]}}})
                    )
                }
                if input == "hook" {
                    println!("{}", json!({"method":"hook/started"}));
                    continue;
                }
                if input == "cancel" {
                    continue;
                }
                println!(
                    "{}",
                    json!({"method":"item/agentMessage/delta","params":{"threadId":id,"delta":id}})
                );
                println!(
                    "{}",
                    json!({"method":"turn/completed","params":{"threadId":id,"turn":{"status":"completed"}}})
                );
            }
            "turn/interrupt" if case == "ignore" => continue,
            "turn/interrupt" => println!("{}", json!({"id":4,"result":{}})),
            _ => {}
        }
        if r["method"] == "turn/interrupt" {
            println!(
                "{}",
                json!({"method":"turn/completed","params":{"threadId":r["params"]["threadId"],"turn":{"status":"interrupted"}}})
            )
        }
    }
}
fn play(c: &Codex, prompt: &str) -> Vec<Event> {
    let mut turn = start(
        Arc::new(c.clone()),
        Request {
            research: prompt == "research",
            work: "w".into(),
            prompt: prompt.into(),
            images: vec![],
            ..Default::default()
        },
    );
    let now = std::time::Instant::now();
    let mut events = vec![];
    while now.elapsed() < Duration::from_secs(170) {
        if let Some(event) = turn.poll() {
            let done = event.terminal();
            if prompt == "cancel" && event == Event::State(State::Accepted) {
                turn.cancel()
            }
            events.push(event);
            if done {
                return events;
            }
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    panic!("no terminal event: {events:?}")
}
#[test]
fn reset_time() {
    assert_eq!(
        classify(&json!({"error":{"code":"usage_limit","resets_at":1800000000}})),
        Failure::Limit(Some(1800000000))
    );
}
#[test]
fn only_explicitly_disabled_servers_with_empty_catalogs_pass() {
    let disabled = json!({"name":"fake","runtimeStatus":"disabled","tools":{}});
    assert!(isolated(&json!({"data":[disabled]})));
    for status in [
        "connected",
        "starting",
        "notStarted",
        "failed",
        "cancelled",
        "authenticationRequired",
        "unknown",
    ] {
        assert!(!isolated(
            &json!({"data":[disabled,{"name":"other","runtimeStatus":status,"tools":{}}]})
        ));
    }
    for row in [
        json!({"name":"fake","tools":{}}),
        json!({"name":"fake","runtimeStatus":null,"tools":{}}),
        json!({"name":"fake","runtimeStatus":"disabled"}),
        json!({"name":"fake","runtimeStatus":"disabled","tools":{"x":{}}}),
        json!({"name":"fake","runtimeStatus":"disabled","tools":{},"toolsError":"error"}),
    ] {
        assert!(!isolated(&json!({"data":[row]})));
    }
    assert!(!isolated(&json!({"data":[disabled],"nextCursor":"more"})));
    assert!(!isolated(&json!({})));
}

#[test]
fn research_isolation_only_reports_protocol_names() {
    isolation_cases();
}
/// まれな待ちを探す。落ちた時は、終わった段階と時間が記録に出る。
#[test]
#[ignore = "時間がかかるため手動で実行"]
fn research_isolation_repeats() {
    for i in 1..=20 {
        let start = Instant::now();
        isolation_cases();
        eprintln!("{i}回目 {:?}", start.elapsed());
    }
}
#[test]
#[ignore = "接続一回の時間を測る"]
fn connection_time() {
    CASE.set("replies");
    let c = Codex::new(settings());
    for i in 1..=10 {
        let start = Instant::now();
        assert_eq!(c.check(&|| false), Ok(()));
        eprintln!("接続{i} {:?}", start.elapsed());
    }
}
fn isolation_cases() {
    for (case, method, item) in [
        ("mcp", "mcpServerStatus/list", None),
        ("cursor", "mcpServerStatus/list", None),
        ("request", "item/tool/requestUserInput", None),
        ("hook-notice", "hook/completed", None),
        ("mcp-notice", "mcpServer/startupStatus/updated", None),
        ("commandExecution", "item/started", Some("commandExecution")),
        ("fileChange", "item/started", Some("fileChange")),
        ("mcpToolCall", "item/started", Some("mcpToolCall")),
        ("dynamicToolCall", "item/started", Some("dynamicToolCall")),
        (
            "functionCallOutput",
            "item/started",
            Some("functionCallOutput"),
        ),
        ("web_search", "item/started", Some("web_search")),
        ("private title", "item/started", Some("unknown")),
    ] {
        CASE.set(case);
        let c = Codex::new(settings());
        let mut turn = start(
            Arc::new(c.clone()),
            Request {
                work: "w".into(),
                research: true,
                prompt: "research".into(),
                images: vec![],
                ..Default::default()
            },
        );
        let mut isolation = None;
        let clock = Instant::now();
        loop {
            let elapsed = clock.elapsed();
            assert!(elapsed < Duration::from_secs(30), "{case}");
            if let Some(event) = turn.poll() {
                if let Event::Blocked {
                    method,
                    item,
                    names,
                } = &event
                {
                    assert!(isolation.is_none());
                    isolation = Some(if method == "mcpServerStatus/list" {
                        json!({"method":method,"item":item,"names":names,"count":names.len()})
                    } else {
                        json!({"method":method,"item":item})
                    });
                }
                if !event.terminal() {
                    continue;
                }
                assert_eq!(
                    event,
                    Event::Failed(Failure::Isolation {
                        sent: !matches!(case, "mcp" | "cursor")
                    }),
                    "{case}"
                );
                let expected = match case {
                    "mcp" => {
                        json!({"method":method,"item":item,"names":["fake","other"],"count":2})
                    }
                    "cursor" => json!({"method":method,"item":item,"names":[],"count":0}),
                    _ => json!({"method":method,"item":item}),
                };
                assert_eq!(isolation.as_ref(), Some(&expected));
                break;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
    }
}

#[test]
fn search_events_are_specific_to_the_transport() {
    for method in ["item/started", "item/completed"] {
        assert!(web_search(true, false, method, &json!("webSearch")));
        assert!(!web_search(false, false, method, &json!("webSearch")));
        assert!(!web_search(true, false, method, &json!("openPage")));
    }
    assert!(web_search(true, true, "item.started", &json!("web_search")));
    assert_eq!(
        blocked_event("hook/private", &json!({"text":"private"})),
        json!({"method":"hook/unknown","item":"unknown"})
    );
}

#[test]
fn only_pages_that_opened_count() {
    let other = json!({"action":{"type":"other"},"results":[
        {"ref_id":"turn0search0","url":"https://listed.example/"},
        {"ref_id":"turn12view3","url":"https://opened.example/"},
        {"ref_id":"turn1view1"},
        {"ref_id":"turnview1","url":"https://broken.example/"},
        {"ref_id":"xturn1view1","url":"https://broken.example/"},
        {"url":"https://unnamed.example/"}]});
    for k in ["item/completed", "item.completed"] {
        assert_eq!(opened(k, &other), ["https://opened.example/"]);
    }
    assert!(opened("item/started", &other).is_empty());
    // まとめて開くと、action には最初の一つしか入らない。
    let both = json!({"action":{"type":"openPage","url":"https://a.example/"},"results":[
        {"ref_id":"turn1view0","url":"https://a.example/"},
        {"ref_id":"turn1view1","url":"https://b.example/"}]});
    assert_eq!(
        opened("item/completed", &both),
        ["https://a.example/", "https://b.example/"]
    );
    // 開けなかったページ。
    let failed = json!({"action":{"type":"openPage","url":"https://a.example/"},"results":[{"ref_id":"turn1view0"}]});
    assert!(opened("item/completed", &failed).is_empty());
    // results を返さない版。
    let old = json!({"action":{"type":"openPage","url":"https://a.example/"},"results":null});
    assert_eq!(opened("item/completed", &old), ["https://a.example/"]);
}

#[test]
fn only_research_can_open_pages() {
    CASE.set("normal");
    let c = Codex::new(settings());
    let events = play(&c, "research");
    let opened: Vec<_> = events
        .iter()
        .filter_map(|e| match e {
            Event::State(State::Opening(host)) => Some(host.as_str()),
            _ => None,
        })
        .collect();
    // 番号で開いたページも届き、検索に出ただけのページは届かない。
    assert_eq!(opened, ["example.org", "museum.example"]);
    assert_eq!(events.last(), Some(&Event::Finished));
    assert_eq!(
        play(&c, "web").last(),
        Some(&Event::Failed(Failure::Isolation { sent: true }))
    );
    assert_eq!(
        c.trace()
            .iter()
            .filter(|x| x["mode"] == "app-server")
            .count(),
        2
    );
}
#[test]
fn reuse_interrupt_isolate_restart_shutdown() {
    let c = Codex::new(settings());
    assert!(play(&c, "one").contains(&Event::Delta("1".into())));
    assert!(play(&c, "two").contains(&Event::Delta("2".into())));
    assert_eq!(play(&c, "cancel").last(), Some(&Event::Cancelled));
    assert_eq!(
        play(&c, "hook").last(),
        Some(&Event::Failed(Failure::Isolation { sent: true }))
    );
    assert!(c.idle.lock().unwrap().is_none());
    assert!(play(&c, "again").contains(&Event::Delta("1".into())));
    {
        let mut slot = c.idle.lock().unwrap();
        let child = &mut slot.as_mut().unwrap().process.tree.child;
        child.kill().unwrap();
        child.wait().unwrap();
    }
    assert!(play(&c, "restart").contains(&Event::Delta("1".into())));
    let dir = c.idle.lock().unwrap().as_ref().unwrap().folder.0.clone();
    c.shutdown();
    assert!(!dir.exists());
}

#[test]
fn check_each_feature() {
    for missing in 0..=6 {
        let schema = |lo: usize, hi: usize| json!({"oneOf":(lo..hi).filter(|i|*i!=missing).map(|i|json!({"properties":{"method":{"enum":[REQUIRED[i]]}}})).collect::<Vec<_>>()});
        assert_eq!(
            compatible("codex-cli 0.170.0", &schema(0, 4), &schema(4, 6)),
            missing == 6
        );
        assert!(!compatible(
            "codex-cli 0.169.0",
            &schema(0, 4),
            &schema(4, 6)
        ));
        assert!(!compatible("unknown", &schema(0, 4), &schema(4, 6)));
    }
}
#[test]
fn inherited_settings_are_not_sent() {
    let read = |servers: Value| overrides(&json!({"config":{"mcp_servers":servers}}));
    assert_eq!(
        read(json!({"my-server":{"command":"private-label"},"other":{"enabled":false}})),
        Some(json!({"mcp_servers":{"my-server":{"enabled":false},"other":{"enabled":false}}}))
    );
    for empty in [json!({"config":{}}), json!({"config":{"mcp_servers":null}})] {
        assert_eq!(overrides(&empty), Some(json!({"mcp_servers":{}})));
    }
    for invalid in [
        json!([]),
        json!({"ok":{},"a.b":{}}),
        json!({"https://private":{}}),
    ] {
        assert!(read(invalid).is_none());
    }
    assert!(overrides(&Value::Null).is_none());
}
#[test]
fn startup_restrictions() {
    let args: Vec<String> = serde_json::from_str(include_str!("policy.json")).unwrap();
    for key in [
        "apps",
        "hooks",
        "plugins",
        "plugin_hooks",
        "remote_plugin",
        "enable_mcp_apps",
    ] {
        assert!(args.contains(&format!("features.{key}=false")));
    }
    // 使う人のスキルの名前、説明、場所を依頼に載せない。
    assert!(args.contains(&"skills.include_instructions=false".into()));
}

mod tree_tests {
    use super::Tree;
    use std::process::Command;
    use std::{
        env, fs,
        thread::sleep,
        time::{Duration, Instant},
    };

    #[cfg(windows)]
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    #[cfg(windows)]
    use windows::Win32::{
        Foundation::{HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT},
        System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject},
    };
    #[test]
    fn descendant() {
        let Ok(stage) = env::var("TEST_JOB_STAGE") else {
            return;
        };
        let dir = std::path::PathBuf::from(env::var_os("TEST_JOB_DIR").unwrap());
        fs::write(dir.join(&stage), std::process::id().to_string()).unwrap();
        let mut cmd = Command::new(env::current_exe().unwrap());
        cmd.args([
            "--exact",
            "assist::codex::tests::tree_tests::descendant",
            "--nocapture",
        ]);
        if stage == "owner" {
            // The owner is forcibly terminated while its managed CLI is alive.
            let args = [
                "--exact",
                "assist::codex::tests::tree_tests::descendant",
                "--nocapture",
            ]
            .map(String::from);
            let path = env::current_exe().unwrap();
            let tree = Tree::spawn(path.as_os_str(), &args, &dir).unwrap();
            fs::write(dir.join("assigned"), tree.child.id().to_string()).unwrap();
            sleep(Duration::from_secs(360));
        } else if stage == "child" {
            let mut child = cmd.env("TEST_JOB_STAGE", "grandchild").spawn().unwrap();
            let _ = child.wait();
        } else {
            sleep(Duration::from_secs(360))
        }
    }
    #[test]
    fn forced_owner_exit_reaps_two_generations() {
        let dir = env::temp_dir().join(format!("worker-job-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let mut owner = Command::new(env::current_exe().unwrap())
            .args([
                "--exact",
                "assist::codex::tests::tree_tests::descendant",
                "--nocapture",
            ])
            .env("TEST_JOB_STAGE", "owner")
            .env("TEST_JOB_DIR", &dir)
            .spawn()
            .unwrap();
        let start = Instant::now();
        while !dir.join("grandchild").exists() && start.elapsed() < Duration::from_secs(240) {
            sleep(Duration::from_millis(100))
        }
        sleep(Duration::from_millis(80));
        #[cfg(windows)]
        let handles = ["child", "grandchild"].map(|name| -> Option<OwnedHandle> {
            let id = fs::read_to_string(dir.join(name)).ok()?.parse().ok()?;
            // SAFETY: only synchronize with the two test processes; own the returned handles.
            unsafe {
                let h = OpenProcess(PROCESS_SYNCHRONIZE, false, id).ok()?;
                Some(OwnedHandle::from_raw_handle(h.0))
            }
        });
        #[cfg(windows)]
        for h in handles.iter().flatten() {
            assert_eq!(
                unsafe { WaitForSingleObject(HANDLE(h.as_raw_handle()), 0) },
                WAIT_TIMEOUT
            )
        }
        owner.kill().unwrap();
        owner.wait().unwrap();
        #[cfg(windows)]
        for h in handles {
            let h = h.expect("test child did not start");
            assert_eq!(
                unsafe { WaitForSingleObject(HANDLE(h.as_raw_handle()), 15000) },
                WAIT_OBJECT_0
            )
        }

        #[cfg(unix)]
        {
            let start = Instant::now();
            for name in ["child", "grandchild"] {
                let pid = fs::read_to_string(dir.join(name))
                    .unwrap()
                    .parse::<u32>()
                    .unwrap();
                loop {
                    let out = Command::new("ps")
                        .args(["-o", "stat=", "-p", &pid.to_string()])
                        .output()
                        .unwrap();
                    let state = String::from_utf8_lossy(&out.stdout);
                    if state.trim().is_empty() || state.trim().starts_with('Z') {
                        break;
                    }
                    assert!(start.elapsed() < Duration::from_secs(5));
                    sleep(Duration::from_millis(50));
                }
            }
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
const ID: &str = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
#[test]
fn fake() {
    let Ok(raw) = env::var("THEO_FAKE_ARGS") else {
        return;
    };
    let args: Vec<String> = serde_json::from_str(&raw).unwrap();
    let case = fs::read_to_string("test-transport").unwrap();
    if case == "record" {
        record_command(&args);
    }
    println!();
    let probe = |s: &str| println!("probe:{s}");
    let pause = || thread::sleep(Duration::from_secs(120));
    let marker = |name: &str| {
        fs::write(Path::new("..").join(name), b"ready").unwrap();
        pause()
    };
    if args[0] == "--version" {
        if case == "startup" {
            marker("startup")
        }
        probe(if case == "old" {
            "codex-cli 0.169.0"
        } else {
            "codex-cli 0.170.0"
        });
    } else if args.iter().any(|x| x == "generate-json-schema") {
        if matches!(case.as_str(), "noschema" | "exec-options") {
            return;
        }
        fs::create_dir_all("schema/v2").unwrap();
        let save =
            |name: &str, v: Value| fs::write(format!("schema/{name}.json"), v.to_string()).unwrap();
        let methods = |names: &[&str]| json!({"oneOf":names.iter().map(|n|json!({"properties":{"method":{"const":n}}})).collect::<Vec<_>>()});
        save(
            "ClientRequest",
            methods(
                &[
                    &REQUIRED[..4],
                    &[
                        "mcpServerStatus/list",
                        "account/read",
                        "config/read",
                        "thread/delete",
                    ],
                ]
                .concat(),
            ),
        );
        save("ServerNotification", methods(&REQUIRED[4..]));
        let mut schema = json!({"properties":{},"definitions":{"UserInput":{"oneOf":[{"properties":{"type":{"enum":["image"]},"url":{"type":"string"}}}]}}});
        for k in [
            "threadId",
            "environments",
            "dynamicTools",
            "config",
            "ephemeral",
            "approvalPolicy",
            "sandbox",
            "cwd",
            "developerInstructions",
            "input",
            "model",
            "effort",
            "excludeTurns",
            "outputSchema",
        ] {
            schema["properties"][k] = json!({})
        }
        if case == "tier" {
            schema["properties"]["serviceTier"] = json!({})
        }
        if case == "no-output" {
            schema["properties"]
                .as_object_mut()
                .unwrap()
                .remove("outputSchema");
        }
        for name in ["ThreadStartParams", "ThreadResumeParams", "TurnStartParams"] {
            save(&format!("v2/{name}"), schema.clone())
        }
    } else if args == ["exec", "--help"] {
        if !matches!(case.as_str(), "old" | "noschema") {
            probe(
                "--image --json --ignore-user-config --ignore-rules --ephemeral --skip-git-repo-check --model --output-schema resume",
            )
        }
    } else if args[0] == "exec"
        && matches!(case.as_str(), "exec-options" | "note-exec" | "private-exec")
    {
        let prompt = io::read_to_string(io::stdin()).unwrap();
        if case != "exec-options" {
            inspect_input(&case, &prompt);
            assert_eq!(prompt, "fallback");
        }
        if case == "private-exec" {
            for key in [
                "--ignore-user-config",
                "--ignore-rules",
                "features.memories=false",
                "features.skip_host_skill_discovery=true",
                "skills.include_instructions=false",
                "project_doc_max_bytes=0",
            ] {
                assert!(args.iter().any(|a| a == key), "{key}");
            }
        }
        assert!(
            args.windows(2)
                .any(|a| a == ["--output-schema", "schema.json"])
        );
        assert_eq!(
            fs::read_to_string("schema.json").unwrap(),
            r#"{"type":"object"}"#
        );
        assert!(args.windows(2).any(|a| a == ["--image", "picture-0.jpeg"]));
        assert_eq!(fs::read("picture-0.jpeg").unwrap(), [1, 2]);
        assert_eq!(
            args.iter().any(|a| a == "--ephemeral"),
            matches!(prompt.as_str(), "once" | "fallback")
        );
        assert_eq!(
            args.windows(2).any(|a| a == ["resume", ID]),
            prompt == "resume"
        );
        println!("{}", json!({"type":"thread.started","thread_id":ID}));
        println!(
            "{}",
            json!({"type":"item.completed","item":{"type":"agent_message","text":"{}"}})
        );
        println!("{}", json!({"type":"turn.completed"}));
    } else if args[0] == "exec" {
        exec()
    } else {
        assert_eq!(args[0], "app-server");
        if case == "silent" {
            std::process::exit(1)
        }
        if case == "before" {
            eprintln!("private authentication");
            std::process::exit(1)
        }

        if case == "options" {
            assert!(args.iter().any(|x| x == r#"model_reasoning_effort="low""#))
        }
        stdio()
    }
}
fn provider(case: &'static str) -> Codex {
    CASE.set(case);
    Codex::new(settings())
}
fn collect(t: &mut Turn) -> Vec<Event> {
    let mut events = vec![];
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(90) {
        if let Some(e) = t.poll() {
            let done = e.terminal();
            events.push(e);
            if done {
                return events;
            }
        }
        thread::sleep(Duration::from_millis(5))
    }
    panic!("終了しない")
}
fn request(prompt: &str) -> Request {
    Request {
        prompt: prompt.into(),
        work: prompt.into(),
        ..Default::default()
    }
}
fn run(c: &Codex, r: Request) -> Vec<Event> {
    collect(&mut start(Arc::new(c.clone()), r))
}
#[test]
fn priority_only_where_it_can_be_asked() {
    for case in ["tier", "normal"] {
        let c = provider(case).priority();
        assert_eq!(play(&c, "hello").last(), Some(&Event::Finished), "{case}");
        c.shutdown();
    }
}
#[test]
fn replies() {
    let events = play(&provider("multi"), "first");
    assert_eq!(
        events
            .iter()
            .filter(|e| matches!(e, Event::Reply(_) | Event::Delta(_)))
            .cloned()
            .collect::<Vec<_>>(),
        [
            Event::Delta("p".into()),
            Event::Reply("first".into()),
            Event::Reply("second".into())
        ]
    );
    assert_eq!(
        events
            .iter()
            .filter(|e| **e == Event::State(State::Writing))
            .count(),
        1
    );
    assert!(play(&provider("normal"), "one").contains(&Event::Reply("1".into())));
    assert!(
        play(&provider("large"), "big")
            .iter()
            .any(|e| matches!(e,Event::Reply(s) if s.len()==9*1024*1024))
    );
}
#[test]
fn two_works() {
    let c = Arc::new(provider("echo"));
    let a = start(c.clone(), request("a"));
    let b = start(c.clone(), request("b"));
    for (mut t, key) in [(a, "a"), (b, "b")] {
        assert_eq!(t.work(), key);
        let events = collect(&mut t);
        assert_eq!(
            events
                .iter()
                .filter_map(|e| if let Event::Reply(s) = e {
                    Some(s.as_str())
                } else {
                    None
                })
                .collect::<Vec<_>>(),
            [key]
        );
    }
}
#[test]
fn conversation_and_options() {
    CASE.set("options");
    let mut s = settings();
    s.instructions[0] = "rules".into();
    s.model = Some("model-a".into());
    s.effort = Some("low".into());
    let c = Codex::new(s);
    let mut r = request("first");
    r.schema = Some(json!({"type":"object"}));
    r.images.push(Image {
        format: Format::Webp,
        bytes: vec![255],
    });
    r.conversation = Conversation::New;
    let events = run(&c, r.clone());
    assert!(events.contains(&Event::Conversation(ID.into())));
    assert_eq!(events.last(), Some(&Event::Finished));
    r.conversation = Conversation::Resume(ID.into());
    assert_eq!(run(&c, r.clone()).last(), Some(&Event::Finished));
    assert_eq!(
        run(&provider("normal"), r.clone()).last(),
        Some(&Event::Failed(Failure::Settings))
    );
    r.conversation = Conversation::Resume("bad".into());
    assert_eq!(run(&c, r).last(), Some(&Event::Failed(Failure::Settings)));
    let mut r = request("schema");
    r.schema = Some(json!({}));
    assert_eq!(
        run(&provider("no-output"), r).last(),
        Some(&Event::Failed(Failure::Outdated))
    );
}
#[test]
fn pictures() {
    for (bytes, want) in [
        (b"".as_slice(), ""),
        (b"f", "Zg=="),
        (b"fo", "Zm8="),
        (b"foo", "Zm9v"),
        (&[251, 255, 255], "+///"),
    ] {
        assert_eq!(base64(bytes), want)
    }
    for (format, ext) in [
        (Format::Png, "png"),
        (Format::Jpeg, "jpeg"),
        (Format::Webp, "webp"),
    ] {
        assert_eq!(
            extension(&Image {
                format,
                bytes: vec![]
            }),
            ext
        )
    }
}
#[test]
fn check_and_failures() {
    for (case, expected) in [
        ("normal", Ok(())),
        ("old", Err(Failure::Outdated)),
        ("noschema", Err(Failure::Isolation { sent: false })),
        ("login", Err(Failure::Login)),
        ("before", Err(Failure::Login)),
        ("bad-name", Err(Failure::Isolation { sent: false })),
        ("mcp", Err(Failure::Isolation { sent: false })),
    ] {
        let c = provider(case);
        assert_eq!(c.check(&|| false), expected, "{case}");
        assert!(!c.trace().iter().any(|v| v["submitted"] == true));
    }
    let mut s = settings();
    s.executable = None;
    assert_eq!(Codex::new(s).check(&|| false), Err(Failure::Missing));
    let mut s = settings();
    s.directory = env::current_exe().unwrap();
    assert_eq!(Codex::new(s).check(&|| false), Err(Failure::Storage));
    let mut s = settings();
    s.limits[0] = Duration::ZERO;
    assert_eq!(Codex::new(s).check(&|| false), Err(Failure::Timeout));
    assert_eq!(
        provider("normal").check(&|| true),
        Err(Failure::Interrupted)
    );
    for bad in ["", "-x", "a b", "a\n", "a'", "a\"", "a\0"] {
        for model in [true, false] {
            let mut s = settings();
            if model {
                s.model = Some(bad.into())
            } else {
                s.effort = Some(bad.into())
            }
            assert_eq!(Codex::new(s).check(&|| false), Err(Failure::Settings))
        }
    }
    for (case, error) in [
        ("before", Failure::Login),
        ("after", Failure::Offline),
        ("silent", Failure::Interrupted),
        ("cut", Failure::Interrupted),
        ("limit-direct", Failure::Limit(Some(1700000000))),
        ("limit", Failure::Limit(Some(1900000000))),
        ("limit-none", Failure::Limit(None)),
        ("mcp", Failure::Isolation { sent: false }),
    ] {
        let events = play(&provider(case), "private");
        assert_eq!(events.last(), Some(&Event::Failed(error)), "{case}");
        assert!(!format!("{events:?}").contains("private"));
    }
}
#[test]
fn structured_errors() {
    for (name, expected) in [
        ("usageLimitExceeded", Failure::Limit(None)),
        ("rateLimitExceeded", Failure::Limit(None)),
        ("unauthorized", Failure::Login),
        ("modelNotFound", Failure::Settings),
    ] {
        assert_eq!(
            classify(&json!({"error":{"message":"network","codexErrorInfo":name}})),
            expected
        )
    }
    for name in [
        "httpConnectionFailed",
        "responseStreamConnectionFailed",
        "responseStreamDisconnected",
        "responseTooManyFailedAttempts",
    ] {
        for (status, expected) in [
            (401, Failure::Login),
            (429, Failure::Limit(None)),
            (500, Failure::Offline),
        ] {
            assert_eq!(
                classify(&json!({"codexErrorInfo":{(name):{"httpStatusCode":status}}})),
                expected
            )
        }
        assert_eq!(
            classify(&json!({"codexErrorInfo":{(name):{}}})),
            if name.ends_with("ConnectionFailed") {
                Failure::Offline
            } else {
                Failure::Interrupted
            }
        );
    }
}

#[test]
fn cancellation() {
    for case in ["startup", "listing", "unread", "ignore", "late", "normal"] {
        CASE.set(case);
        let mut s = settings();
        if case == "unread" {
            s.instructions[0] = "i".repeat(2 * 1024 * 1024);
        }
        s.directory
            .push(format!("cancel-{}-{case}", std::process::id()));
        fs::create_dir(&s.directory).unwrap();
        let dir = s.directory.clone();
        let c = Arc::new(Codex::new(s));
        let mut t = start(c.clone(), request("cancel"));
        let ready = Instant::now();
        loop {
            assert!(ready.elapsed() < Duration::from_secs(60), "{case}");
            if dir.join(case).exists() {
                if case == "unread" {
                    thread::sleep(Duration::from_millis(200))
                }
                break;
            }
            if let Some(e) = t.poll() {
                assert!(!e.terminal(), "{case} {e:?}");
                if case == "late" && matches!(e, Event::Reply(_))
                    || case != "late" && e == Event::State(State::Accepted)
                {
                    break;
                }
            }
            thread::sleep(Duration::from_millis(10))
        }
        let now = Instant::now();
        t.cancel();
        assert_eq!(collect(&mut t).last(), Some(&Event::Cancelled));
        assert!(now.elapsed() < Duration::from_secs(3));
        assert!(c.idle.lock().unwrap().is_none());
        c.shutdown();
        fs::remove_dir_all(dir).unwrap();
    }
}
#[test]
fn exec_options() {
    let c = provider("exec-options");
    for (prompt, conversation) in [
        ("once", Conversation::Once),
        ("new", Conversation::New),
        ("resume", Conversation::Resume(ID.into())),
    ] {
        let mut r = request(prompt);
        r.conversation = conversation;
        r.schema = Some(json!({"type":"object"}));
        r.images.push(Image {
            format: Format::Jpeg,
            bytes: vec![1, 2],
        });
        let events = run(&c, r);
        assert_eq!(events.last(), Some(&Event::Finished));
        assert!(events.contains(&Event::State(State::Waiting)));
        assert_eq!(
            events.contains(&Event::Conversation(ID.into())),
            prompt == "new"
        );
        assert!(c.idle.lock().unwrap().is_none());
    }
}
#[test]
fn blocked_and_debug() {
    let events = play(&provider("private title"), "research");
    assert!(
        matches!(events.as_slice(),[..,Event::Blocked{item:Some(i),..},Event::Failed(Failure::Isolation{sent:true})] if i=="unknown")
    );
    assert!(!format!("{events:?}").contains("private"));
    assert!(!format!("{:?}", Event::Reply("private".into())).contains("private"));
}

#[cfg(windows)]
mod windows_spawn {
    use super::Tree;
    use std::{
        env,
        io::{self, Read, Write},
        os::windows::io::AsRawHandle,
        process::Command,
        sync::mpsc,
        thread,
        time::{Duration, Instant},
    };
    use windows::Win32::Foundation::{HANDLE, HANDLE_FLAG_INHERIT, SetHandleInformation};

    const PROBE: &str = "assist::codex::tests::windows_spawn::probe";
    const OWNER: &str = "assist::codex::tests::windows_spawn::owner";

    #[test]
    fn probe() {
        let Ok(mode) = env::var("THEO_SPAWN_PROBE") else {
            return;
        };
        if mode == "args" {
            writeln!(io::stderr(), "{:?}", env::args_os().collect::<Vec<_>>()).unwrap();
            return;
        }
        assert_eq!(env::var("THEO_SPAWN_PROBE").unwrap(), "日本語");
        assert_eq!(env::var("TEST_JOB_STAGE").unwrap(), "child");
        assert!(env::var_os("CODEX_THREAD_ID").is_none());
        assert!(env::var_os("CODEX_INTERNAL_ORIGINATOR_OVERRIDE").is_none());
        io::stdin().read_exact(&mut [0]).unwrap();
        std::process::exit(259);
    }

    #[test]
    fn inherited_environment_and_handles() {
        for mode in ["args", "日本語"] {
            assert!(
                Command::new(env::current_exe().unwrap())
                    .args(["--exact", OWNER, "--nocapture"])
                    .env("THEO_SPAWN_PROBE", mode)
                    .env("TEST_JOB_STAGE", "owner")
                    .env("codex_thread_id", "remove")
                    .env("Codex_Internal_Originator_Override", "remove")
                    .status()
                    .unwrap()
                    .success()
            );
        }
    }

    #[test]
    fn owner() {
        let Ok(mode) = env::var("THEO_SPAWN_PROBE") else {
            return;
        };
        let exe = env::current_exe().unwrap();
        let dir = env::current_dir().unwrap();
        let mut args = ["--exact", PROBE, "--nocapture"].map(String::from).to_vec();
        if mode == "args" {
            args.extend(
                [
                    "a b",
                    "a\tb",
                    "a\"b",
                    "end\\",
                    "a b\\",
                    "a\\\"b",
                    "a b\\\\\"c",
                    "日本語",
                    "",
                ]
                .map(String::from),
            );
            let expected = Command::new(&exe).args(&args).output().unwrap();
            assert!(expected.status.success());
            assert!(!expected.stderr.is_empty());
            let mut tree = Tree::spawn(exe.as_os_str(), &args, &dir).unwrap();
            let mut actual = Vec::new();
            tree.child
                .stderr
                .take()
                .unwrap()
                .read_to_end(&mut actual)
                .unwrap();
            assert!(tree.child.wait().unwrap().success());
            assert_eq!(actual, expected.stderr);
            return;
        }

        let (mut read, write) = io::pipe().unwrap();
        unsafe {
            SetHandleInformation(
                HANDLE(write.as_raw_handle()),
                HANDLE_FLAG_INHERIT.0,
                HANDLE_FLAG_INHERIT,
            )
            .unwrap();
        }
        let mut tree = Tree::spawn(exe.as_os_str(), &args, &dir).unwrap();
        drop(write);
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let _ = tx.send(read.read(&mut [0]));
        });
        assert_eq!(rx.recv_timeout(Duration::from_secs(2)).unwrap().unwrap(), 0);
        assert!(tree.child.try_wait().unwrap().is_none());
        tree.child.stdin.take().unwrap().write_all(&[1]).unwrap();
        let start = Instant::now();
        loop {
            if let Some(status) = tree.child.try_wait().unwrap() {
                assert_eq!(status.code(), Some(259));
                break;
            }
            assert!(start.elapsed() < Duration::from_secs(30));
            thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(tree.child.wait().unwrap().code(), Some(259));
    }

    #[test]
    fn executable_and_input_errors() {
        let dir = env::temp_dir().join(format!("spawn-errors-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        for (name, kind) in [
            ("missing.exe", io::ErrorKind::NotFound),
            ("script.cmd", io::ErrorKind::InvalidInput),
            ("script.BAT", io::ErrorKind::InvalidInput),
            ("bad\0.exe", io::ErrorKind::InvalidInput),
        ] {
            assert_eq!(
                Tree::spawn(dir.join(name).as_os_str(), &[], &dir)
                    .err()
                    .unwrap()
                    .kind(),
                kind
            );
        }
        assert_eq!(
            Tree::spawn("relative.exe".as_ref(), &[], &dir)
                .err()
                .unwrap()
                .kind(),
            io::ErrorKind::InvalidInput
        );
        assert_eq!(
            Tree::spawn(
                env::current_exe().unwrap().as_os_str(),
                &["a\0b".into()],
                &dir
            )
            .err()
            .unwrap()
            .kind(),
            io::ErrorKind::InvalidInput
        );
        std::fs::remove_dir(dir).unwrap();
    }
}

fn wait_for(ready: impl Fn() -> bool) {
    let start = Instant::now();
    while !ready() {
        assert!(start.elapsed() < Duration::from_secs(20));
        thread::sleep(Duration::from_millis(5));
    }
}

fn record(name: &str) {
    let file = Path::new("..").join(format!("{name}-{}", std::process::id()));
    fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(file)
        .unwrap()
        .write_all(b"x")
        .unwrap();
}

fn record_command(args: &[String]) {
    let name = if args[0] == "--version" {
        "version"
    } else if args.iter().any(|a| a == "generate-json-schema") {
        "schema"
    } else if args[0] == "exec" {
        "exec"
    } else {
        "server"
    };
    record(name);
    if Path::new("../barrier").exists() && matches!(name, "version" | "schema") {
        fs::write(name.to_owned() + ".ready", []).unwrap();
        wait_for(|| {
            ["version.ready", "schema.ready"]
                .iter()
                .all(|p| Path::new(p).exists())
        });
    }
    if Path::new(&format!("../hold-{name}")).exists() {
        record(&format!("held-{name}"));
        wait_for(|| Path::new("../release").exists());
    }
    if name == "version" && Path::new("../bad-version").exists() {
        eprintln!("unauthorized");
        std::process::exit(1);
    }
    if name == "schema" && Path::new("../bad-schema").exists() {
        std::process::exit(1);
    }
}

fn record_rpc(r: &Value) -> bool {
    let method = r["method"].as_str().unwrap().replace('/', "_");
    record(&method);
    if Path::new(&format!("../hold-{method}")).exists() {
        wait_for(|| Path::new("../release").exists());
    }
    let response = match method.as_str() {
        "account_read" if Path::new("../login").exists() => {
            json!({"id":6,"result":{"requiresOpenaiAuth":true,"account":null}})
        }
        "config_read" if Path::new("../bad-config").exists() => {
            json!({"id":8,"error":{"code":-32000,"message":"offline"}})
        }
        "mcpServerStatus_list" if Path::new("../blocked").exists() => {
            json!({"id":5,"result":{"data":[{"name":"fake","runtimeStatus":"connected"}]}})
        }
        "mcpServerStatus_list" if Path::new("../fallback").exists() => {
            json!({"id":5,"error":{"code":-32602}})
        }
        "thread_start" | "thread_resume" if Path::new("../numbered").exists() => {
            let id = if method == "thread_start" {
                let count: u64 = fs::read_dir("..")
                    .unwrap()
                    .flatten()
                    .filter(|f| f.file_name().to_string_lossy().starts_with("thread_start-"))
                    .map(|f| f.metadata().unwrap().len())
                    .sum();
                json!(talk(count))
            } else {
                r["params"]["threadId"].clone()
            };
            json!({"id":2,"result":{"thread":{"id":id}}})
        }
        "turn_start" if Path::new("../thinking").exists() => {
            // 本物と同じく、返事を考えている間もほかの頼みに答える。
            thread::spawn(|| {
                wait_for(|| Path::new("../release").exists());
                println!(
                    "{}",
                    json!({"method":"item/completed","params":{"item":{"type":"agentMessage","text":"hi"}}})
                );
                println!(
                    "{}",
                    json!({"method":"turn/completed","params":{"turn":{"status":"completed"}}})
                );
            });
            return true;
        }
        "thread_delete" => {
            let id = r["params"]["threadId"].as_str().unwrap();
            if Path::new("../slow").exists() {
                // 本物と同じく、消している間もほかの頼みに答える。
                let (number, id) = (r["id"].clone(), id.to_owned());
                thread::spawn(move || {
                    wait_for(|| Path::new("../release").exists());
                    fs::write(Path::new("..").join(format!("deleted_{id}")), []).unwrap();
                    println!("{}", json!({"id":number,"result":{}}));
                });
                return true;
            }
            if Path::new("../locked").exists() {
                json!({"id":r["id"],"error":{"code":-32603,"message":"busy"}})
            } else if Path::new("../missing").exists() {
                json!({"id":r["id"],"error":{"code":-32600,"message":format!("no rollout found for thread id {id}")}})
            } else {
                fs::write(Path::new("..").join(format!("deleted_{id}")), []).unwrap();
                println!(
                    "{}",
                    json!({"method":"thread/deleted","params":{"threadId":id}})
                );
                json!({"id":r["id"],"result":{}})
            }
        }
        _ => return false,
    };
    println!("{response}");
    true
}

fn talk(n: u64) -> String {
    format!("aaaaaaaa-bbbb-cccc-dddd-{n:012}")
}

struct Fixture {
    c: Codex,
    root: Folder,
}
/// 自分の写しを作る。Unixでは別のプロセスに書かせる。
/// 自分で書くと、同時に走る別の試験の子が書き込み口を引き継ぎ、写しの起動が「使用中」で断られる。
fn copy_self(to: &Path) {
    let from = env::current_exe().unwrap();
    #[cfg(unix)]
    assert!(
        std::process::Command::new("cp")
            .arg(from)
            .arg(to)
            .status()
            .unwrap()
            .success()
    );
    #[cfg(not(unix))]
    fs::copy(from, to).unwrap();
}

impl Fixture {
    fn new(flags: &[&str]) -> Self {
        let mut s = settings();
        let root = Folder::create(&s).unwrap();
        s.directory = root.0.clone();
        s.talks = Some(root.0.join("talks"));
        for flag in flags {
            fs::write(root.0.join(flag), []).unwrap();
        }
        if flags.contains(&"copy") {
            let bin = root.0.join("fake.exe");
            copy_self(&bin);
            s.executable = Some(bin);
        }
        let mut c = Codex::new(s);
        c.case = "record";
        Self { c, root }
    }
    fn mark(&self, flag: &str) {
        fs::write(self.root.0.join(flag), []).unwrap();
    }
    fn calls(&self, name: &str) -> usize {
        let prefix = format!("{name}-");
        fs::read_dir(&self.root.0)
            .unwrap()
            .flatten()
            .filter(|f| {
                f.file_name()
                    .to_string_lossy()
                    .strip_prefix(&prefix)
                    .is_some_and(|id| id.parse::<u32>().is_ok())
            })
            .map(|f| f.metadata().unwrap().len() as usize)
            .sum()
    }
    fn assert_stopped(&self) {
        assert_eq!(self.folders(), 0);
        for file in fs::read_dir(&self.root.0).unwrap().flatten() {
            let name = file.file_name();
            let name = name.to_string_lossy();
            let Some(pid) = name
                .rsplit_once('-')
                .and_then(|(_, s)| s.parse::<u32>().ok())
            else {
                continue;
            };
            #[cfg(unix)]
            {
                unsafe extern "C" {
                    fn kill(pid: i32, signal: i32) -> i32;
                }
                // 信号を送らず、試験の子が残っていないかだけを見る。
                assert_eq!(unsafe { kill(pid as i32, 0) }, -1, "{name}");
            }
            #[cfg(windows)]
            {
                use windows::Win32::{
                    Foundation::{CloseHandle, WAIT_OBJECT_0},
                    System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject},
                };
                unsafe {
                    if let Ok(handle) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
                        let status = WaitForSingleObject(handle, 0);
                        CloseHandle(handle).unwrap();
                        assert_eq!(status, WAIT_OBJECT_0, "{name}");
                    }
                }
            }
        }
    }
    fn folders(&self) -> usize {
        fs::read_dir(&self.root.0)
            .unwrap()
            .flatten()
            .filter(|f| f.path().is_dir())
            .count()
    }
    fn prepare(&self) -> thread::JoinHandle<Result<()>> {
        let c = self.c.clone();
        thread::spawn(move || c.prepare(false, &|| false))
    }
    fn replace(&self) {
        let path = self.c.settings.executable.as_ref().unwrap();
        fs::rename(path, self.root.0.join("previous.exe")).unwrap();
        copy_self(path);
        // Unixでは読むだけで開いても時刻を変えられる。
        fs::File::options()
            .read(true)
            .write(cfg!(windows))
            .open(path)
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH + Duration::from_secs(1_000_000_000))
            .unwrap();
    }
}

#[test]
fn probes_overlap_and_keep_priority() {
    let f = Fixture::new(&["barrier"]);
    f.c.check(&|| false).unwrap();
    assert_eq!(f.calls("config_read"), 1);
    let f = Fixture::new(&["barrier", "bad-version", "hold-schema"]);
    assert_eq!(f.c.check(&|| false), Err(Failure::Login));
    f.assert_stopped();
    assert_eq!(f.calls("server"), 0);
    let f = Fixture::new(&["bad-schema"]);
    f.c.check(&|| false).unwrap();
    assert_eq!(f.calls("exec"), 1);
    f.assert_stopped();
    let f = Fixture::new(&["bad-config"]);
    assert!(f.c.check(&|| false).is_err());
    assert_eq!(f.calls("thread_start"), 0);
    fs::remove_file(f.root.0.join("bad-config")).unwrap();
    f.c.check(&|| false).unwrap();
}

#[test]
fn cancel_preparation_at_each_stage() {
    for name in ["version", "schema", "account_read"] {
        let f = Fixture::new(&[&format!("hold-{name}")]);
        let marker = if name == "account_read" {
            name.to_owned()
        } else {
            format!("held-{name}")
        };
        let cancel = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = cancel.clone();
        let c = f.c.clone();
        let job = thread::spawn(move || {
            c.prepare(false, &|| flag.load(std::sync::atomic::Ordering::Acquire))
        });
        wait_for(|| f.calls(&marker) == 1);
        let start = Instant::now();
        cancel.store(true, std::sync::atomic::Ordering::Release);
        assert_eq!(job.join().unwrap(), Err(Failure::Interrupted));
        assert!(start.elapsed() < Duration::from_secs(3));
        f.assert_stopped();
        f.mark("release");
        assert_eq!(run(&f.c, request("retry")).last(), Some(&Event::Finished));
    }
}

#[test]
fn cached_shape_never_skips_isolation() {
    let f = Fixture::new(&[]);
    f.c.check(&|| false).unwrap();
    f.mark("blocked");
    assert_eq!(
        run(&f.c, request("work")).last(),
        Some(&Event::Failed(Failure::Isolation { sent: false }))
    );
    for key in ["version", "schema"] {
        assert_eq!(f.calls(key), 1);
    }
    for key in ["config_read", "mcpServerStatus_list"] {
        assert_eq!(f.calls(key), 2);
    }
    assert_eq!(f.calls("turn_start"), 0);
}

#[test]
fn cache_requires_stable_executable() {
    let f = Fixture::new(&["copy"]);
    f.c.check(&|| false).unwrap();
    f.replace();
    f.c.check(&|| false).unwrap();
    assert_eq!(f.calls("version"), 2);
    let f = Fixture::new(&["copy", "hold-schema"]);
    let job = f.prepare();
    wait_for(|| f.calls("held-schema") == 1);
    f.replace();
    f.mark("release");
    job.join().unwrap().unwrap();
    f.c.shutdown();
    f.c.check(&|| false).unwrap();
    assert_eq!(f.calls("schema"), 2);
}

#[test]
fn fallback_forgets_shape() {
    let f = Fixture::new(&["fallback"]);
    f.c.check(&|| false).unwrap();
    fs::remove_file(f.root.0.join("fallback")).unwrap();
    f.c.check(&|| false).unwrap();
    assert_eq!(f.calls("version"), 3);
    assert_eq!(f.calls("schema"), 2);
    assert_eq!(f.calls("config_read"), 2);
}

#[test]
fn preparation_stops_before_thread_and_reuses_child() {
    let f = Fixture::new(&[]);
    for _ in 0..2 {
        f.c.prepare(false, &|| false).unwrap();
    }
    assert_eq!(f.calls("account_read"), 1);
    assert_eq!(f.calls("thread_start"), 0);
    assert_eq!(f.calls("turn_start"), 0);
    assert_eq!(run(&f.c, request("one")).last(), Some(&Event::Finished));
    assert_eq!(f.calls("server"), 1);
    assert_eq!(f.calls("initialize"), 1);
    assert_eq!(f.calls("mcpServerStatus_list"), 1);
    assert_eq!(f.calls("turn_start"), 1);
    f.c.prepare(true, &|| false).unwrap();
    assert_eq!(f.calls("server"), 2);
    assert_eq!(f.folders(), 1);
    f.c.shutdown();
    assert_eq!(f.folders(), 0);
    let f = Fixture::new(&["bad-schema"]);
    f.c.prepare(false, &|| false).unwrap();
    assert_eq!(f.folders(), 0);
}

#[test]
fn request_waits_for_preparation_or_recovers() {
    for failed in [false, true] {
        let f = Fixture::new(&["hold-account_read"]);
        if failed {
            f.mark("login");
        }
        let job = f.prepare();
        wait_for(|| f.calls("account_read") == 1);
        let mut turn = start(Arc::new(f.c.clone()), request("one"));
        wait_for(|| {
            f.c.connections.lock().unwrap().preparing[0]
                .as_ref()
                .is_some_and(|p| Arc::strong_count(p) >= 3)
        });
        assert_eq!(f.calls("server"), 1);
        f.mark("release");
        assert_eq!(
            job.join().unwrap(),
            if failed { Err(Failure::Login) } else { Ok(()) }
        );
        assert_eq!(collect(&mut turn).last(), Some(&Event::Finished));
        assert_eq!(f.calls("server"), if failed { 2 } else { 1 });
        assert_eq!(f.folders(), 1);
    }
}

#[test]
fn shutdown_fences_preparation_and_request() {
    let f = Fixture::new(&["hold-account_read"]);
    let first = f.prepare();
    wait_for(|| f.calls("account_read") == 1);
    let other = f.prepare();
    wait_for(|| {
        f.c.connections.lock().unwrap().preparing[0]
            .as_ref()
            .is_some_and(|p| Arc::strong_count(p) >= 3)
    });
    f.mark("release");
    first.join().unwrap().unwrap();
    other.join().unwrap().unwrap();
    assert_eq!(f.calls("server"), 1);
    let f = Fixture::new(&["hold-account_read", "hold-turn_start"]);
    let job = f.prepare();
    wait_for(|| f.calls("account_read") == 1);
    let mut r = request("other");
    r.research = true;
    let mut turn = start(Arc::new(f.c.clone()), r);
    wait_for(|| f.calls("turn_start") == 1);
    f.c.shutdown();
    f.mark("release");
    job.join().unwrap().unwrap();
    assert_eq!(collect(&mut turn).last(), Some(&Event::Finished));
    assert_eq!(f.folders(), 0);
    f.c.prepare(false, &|| false).unwrap();
    assert_eq!(f.folders(), 1);
}

#[test]
#[ignore = "接続と待機の時間を測る"]
fn connection_stages() {
    for i in 1..=5 {
        let c = provider("normal");
        for label in ["初回", "記憶後", "準備後", "再利用"] {
            if matches!(label, "記憶後" | "準備後") {
                c.shutdown();
            }
            if label == "準備後" {
                c.prepare(false, &|| false).unwrap();
            }
            let start = Instant::now();
            assert_eq!(run(&c, request("one")).last(), Some(&Event::Finished));
            eprintln!("{i}回目 {label} {:?}", start.elapsed());
        }
    }
}

#[test]
fn cancelled_waiter_leaves_preparation_running() {
    let f = Fixture::new(&["hold-account_read"]);
    let job = f.prepare();
    wait_for(|| f.calls("account_read") == 1);
    let mut turn = start(Arc::new(f.c.clone()), request("one"));
    wait_for(|| {
        f.c.connections.lock().unwrap().preparing[0]
            .as_ref()
            .is_some_and(|p| Arc::strong_count(p) >= 3)
    });
    let now = Instant::now();
    turn.cancel();
    assert_eq!(collect(&mut turn).last(), Some(&Event::Cancelled));
    assert!(now.elapsed() < Duration::from_secs(3));
    f.mark("release");
    job.join().unwrap().unwrap();
    assert_eq!(f.calls("server"), 1);
    assert_eq!(f.calls("turn_start"), 0);
    assert_eq!(f.folders(), 1);
}

#[test]
fn concurrent_request_and_preparation_leave_one_child() {
    let f = Fixture::new(&["hold-turn_start"]);
    let mut turn = start(Arc::new(f.c.clone()), request("one"));
    wait_for(|| f.calls("turn_start") == 1);
    f.c.prepare(false, &|| false).unwrap();
    f.mark("release");
    assert_eq!(collect(&mut turn).last(), Some(&Event::Finished));
    assert_eq!(f.folders(), 1);
    f.c.shutdown();
    f.assert_stopped();
}

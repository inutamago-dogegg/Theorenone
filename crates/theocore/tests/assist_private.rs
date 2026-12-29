#![cfg(feature = "assist")]
//! 本物の Codex に、試験用のホームと、手元だけの偽の送り先を渡して、何が載るかを全文で見る。
//!
//! 普段の設定、サインイン、利用枠は使わない。
use serde_json::json;
use std::{
    env, fs,
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use theocore::assist::{Codex, Conversation, Event, Request, Settings, find, start};

const NAME: &str = "outside_details_are_not_sent";
/// 試験用のホームに置く、載ってはいけない言葉。
const MARKS: [&str; 4] = [
    "skill-in-codex",
    "skill-in-home",
    "words-in-skill",
    "words-in-memory",
];
/// 使う人が全部の会話に付けた指示。Codex 0.170.0 には、止める設定がない。
const AGENTS: &str = "words-in-agents";

/// 使う人が Codex に足した道具。起きたら自分の名前を `woken` に残し、返事をせずに待たせる。
const TOOLS: [&str; 2] = ["slow-tool", "must_tool"];

fn tools(woken: &Path) -> String {
    let woken = woken.display();
    TOOLS
        .iter()
        .map(|name| {
            let (command, args) = if cfg!(windows) {
                (
                    "cmd.exe",
                    format!("echo {name}>>{woken}& ping -n 6 127.0.0.1>nul"),
                )
            } else {
                ("/bin/sh", format!("echo {name} >> {woken}; sleep 5"))
            };
            let flag = if cfg!(windows) { "/c" } else { "-c" };
            format!(
                "[mcp_servers.{name}]\ncommand = {command:?}\nargs = ['{flag}', '{args}']\nstartup_timeout_sec = 5\n"
            )
        })
        .collect()
}

type Seen = Arc<Mutex<Vec<String>>>;

fn answer(mut stream: TcpStream, seen: &Seen) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    let mut head = Vec::new();
    let mut byte = [0];
    while !head.ends_with(b"\r\n\r\n") {
        stream.read_exact(&mut byte)?;
        head.push(byte[0]);
    }
    let head = String::from_utf8_lossy(&head).into_owned();
    let lower = head.to_lowercase();
    let size = lower
        .lines()
        .find_map(|l| l.strip_prefix("content-length:")?.trim().parse().ok())
        .unwrap_or(0);
    let mut body = vec![0; size];
    stream.read_exact(&mut body)?;
    // 見出しにも作業場所などが載ることがあるので、本文と一緒に残す。
    seen.lock()
        .unwrap()
        .push(head + &String::from_utf8_lossy(&body));
    if !lower.starts_with("post ") || !lower.contains("/responses ") {
        return write!(
            stream,
            "HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
        );
    }
    let rows = [
        json!({"type":"response.created","response":{"id":"r"}}),
        json!({"type":"response.output_item.done","item":{"type":"message","id":"m","role":"assistant","content":[{"type":"output_text","text":"5"}]}}),
        json!({"type":"response.completed","response":{"id":"r","usage":{"input_tokens":1,"input_tokens_details":null,"output_tokens":1,"output_tokens_details":null,"total_tokens":2}}}),
    ];
    let text: String = rows
        .iter()
        .map(|r| format!("event: {}\ndata: {r}\n\n", r["type"].as_str().unwrap()))
        .collect();
    write!(
        stream,
        "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{text}",
        text.len()
    )
}

fn child(dir: &Path) {
    let mut s = Settings::new("assist-test".into(), dir.join("place"));
    s.executable = Some(PathBuf::from(env::var_os("CODEX_EXE").unwrap()));
    let c = Arc::new(Codex::new(s));
    let mut row = vec![];
    let mut conversation = Conversation::New;
    // 新しい会話、続き、一度だけの三つで、載る物が違わないかを見る。
    for _ in 0..3 {
        let mut t = start(
            c.clone(),
            Request {
                prompt: "2+3".into(),
                conversation: conversation.clone(),
                ..Default::default()
            },
        );
        let began = Instant::now();
        let end = loop {
            assert!(began.elapsed() < Duration::from_secs(120));
            match t.poll() {
                Some(Event::Conversation(id)) => conversation = Conversation::Resume(id),
                Some(e @ (Event::Finished | Event::Failed(_) | Event::Cancelled)) => break e,
                Some(_) => {}
                None => thread::sleep(Duration::from_millis(5)),
            }
        };
        row.push(format!("{end:?}"));
        if row.len() == 2 {
            conversation = Conversation::Once;
        }
    }
    c.shutdown();
    fs::write(dir.join("result"), row.join(" ")).unwrap();
}

#[test]
#[ignore]
fn outside_details_are_not_sent() {
    if let Some(dir) = env::var_os("THEO_PRIVATE_TEST") {
        return child(Path::new(&dir));
    }
    let exe = find().expect("Codex が要る");
    let dir = env::temp_dir().join(format!("assist-private-{}", std::process::id()));
    let home = dir.join("home");
    let codex = home.join(".codex");
    for (root, name) in [(&codex, MARKS[0]), (&home.join(".agents"), MARKS[1])] {
        let skill = root.join("skills").join(name);
        fs::create_dir_all(&skill).unwrap();
        fs::write(
            skill.join("SKILL.md"),
            format!("---\nname: {name}\ndescription: words-in-skill\n---\n\nwords-in-skill\n"),
        )
        .unwrap();
    }
    fs::create_dir_all(dir.join("place")).unwrap();
    fs::create_dir(codex.join("memories")).unwrap();
    fs::write(codex.join("AGENTS.md"), "words-in-agents\n").unwrap();
    for file in ["memory_summary.md", "MEMORY.md", "raw_memories.md"] {
        fs::write(codex.join("memories").join(file), "words-in-memory\n").unwrap();
    }
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let woken = dir.join("woken");
    let config = format!(
        "openai_base_url = \"http://127.0.0.1:{}/v1\"\n[features]\nmemories = true\n{}",
        server.local_addr().unwrap().port(),
        tools(&woken)
    );
    fs::write(codex.join("config.toml"), &config).unwrap();
    fs::write(codex.join("auth.json"), r#"{"OPENAI_API_KEY":"test"}"#).unwrap();
    let seen = Seen::default();
    let list = seen.clone();
    thread::spawn(move || {
        for s in server.incoming().flatten() {
            let list = list.clone();
            thread::spawn(move || answer(s, &list));
        }
    });
    let run = |mut c: Command| {
        let out = c
            .env("CODEX_HOME", &codex)
            .env("CODEX_EXE", &exe)
            .env("HOME", &home)
            .env("USERPROFILE", &home)
            .env_remove("OPENAI_API_KEY")
            .env_remove("CODEX_API_KEY")
            // 偽の送り先のほかへは出さない。
            .env("HTTPS_PROXY", "http://127.0.0.1:9")
            .env("HTTP_PROXY", "http://127.0.0.1:9")
            .env("NO_PROXY", "127.0.0.1")
            .current_dir(dir.join("place"))
            .stdin(Stdio::null())
            .output()
            .unwrap();
        let sent = std::mem::take(&mut *seen.lock().unwrap());
        (out, sent)
    };

    // 同じホームでふつうに頼めば載る。載らない置き方で通ったことにしない。
    let mut plain = Command::new(&exe);
    plain.args(["exec", "--skip-git-repo-check", "2+3"]);
    let began = Instant::now();
    let (_, sent) = run(plain);
    eprintln!("ふつうに頼む {:?}", began.elapsed());
    let started = fs::read_to_string(&woken).unwrap_or_default();
    assert!(TOOLS.iter().all(|t| started.contains(t)), "{started}");
    fs::remove_file(&woken).unwrap();
    let plain = sent.join("\n");
    for mark in MARKS {
        // Windows の Codex は、.agents を環境変数でなく本当のホームから探すので、置いた物は出ない。
        assert!(plain.contains(mark) || mark == "skill-in-home", "{mark}");
    }
    assert!(plain.contains(AGENTS));

    let mut ours = Command::new(env::current_exe().unwrap());
    ours.args(["--exact", NAME, "--ignored"])
        .env("THEO_PRIVATE_TEST", &dir);
    let began = Instant::now();
    let (_, sent) = run(ours);
    eprintln!("共通の部品で三回頼む {:?}", began.elapsed());
    let started = fs::read_to_string(&woken).unwrap_or_default();
    let result = fs::read_to_string(dir.join("result")).unwrap();
    let after = fs::read_to_string(codex.join("config.toml")).unwrap();
    let asked: Vec<_> = sent.iter().filter(|s| s.starts_with("POST ")).collect();
    // 名前は、試験を動かす人の物。失敗の文には出さない。
    let user = env::var("USERNAME")
        .or(env::var("USER"))
        .unwrap_or_default();
    let place = dir.file_name().unwrap().to_str().unwrap();
    let mut found = vec![];
    for (n, text) in asked.iter().enumerate() {
        for mark in MARKS.into_iter().chain(["<skills_instructions>", place]) {
            if text.contains(mark) {
                found.push(format!("{n}: {mark}"));
            }
        }
        for form in ["\\", "/", "\\\\", "\\\\\\\\"] {
            if text.contains(&format!("Users{form}{user}"))
                || text.contains(&format!("home{form}{user}"))
            {
                found.push(format!("{n}: 利用者名"));
            }
        }
    }
    fs::remove_dir_all(&dir).unwrap();
    assert_eq!(result, "Finished Finished Finished");
    assert_eq!(started, "", "使わない道具が起きた");
    assert_eq!(asked.len(), 3);
    assert_eq!(found, Vec::<String>::new());
    // 止められるようになったら、ここが落ちて気づく。文書の「載る物」も直す。
    assert!(asked.iter().all(|s| s.contains(AGENTS)));
    assert_eq!(after, config);
}

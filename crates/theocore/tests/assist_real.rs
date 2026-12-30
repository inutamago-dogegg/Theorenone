#![cfg(feature = "assist")]
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    path::Path,
    sync::Arc,
    thread,
    time::{Duration, Instant},
};
use theocore::assist::{Codex, Conversation, End, Event, Request, Settings, State, reopen, start};
fn hash(path: &Path) -> Option<Vec<u8>> {
    match fs::read(path) {
        Ok(bytes) => Some(Sha256::digest(bytes).to_vec()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(_) => panic!("設定を確認できません"),
    }
}
/// 自分が始めた Codex が、残っていないかを数える。
#[cfg(windows)]
fn children() -> usize {
    let list = format!(
        "@(Get-CimInstance Win32_Process -Filter \"ParentProcessId={}\" | Where-Object Name -eq 'codex.exe').Count",
        std::process::id()
    );
    let out = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &list])
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout).trim().parse().unwrap()
}
fn ask(c: &Arc<Codex>, r: Request, cancel: bool) -> (String, String) {
    let began = Instant::now();
    let mut t = start(c.clone(), r);
    let mut id = String::new();
    let mut answer = String::new();
    let mut usage = 0;
    let mut cancelled = None;
    let mut kinds = vec![];
    loop {
        assert!(began.elapsed() < Duration::from_secs(1250));
        let Some(e) = t.poll() else {
            thread::sleep(Duration::from_millis(5));
            continue;
        };
        let kind = match &e {
            Event::State(s) => match s {
                State::Accepted => {
                    if cancel {
                        cancelled.get_or_insert_with(Instant::now);
                        t.cancel()
                    }
                    "Accepted"
                }
                State::Waiting => {
                    if cancel {
                        cancelled.get_or_insert_with(Instant::now);
                        t.cancel()
                    }
                    "Waiting"
                }
                State::Connecting => "Connecting",
                State::Thinking => "Thinking",
                State::Searching => "Searching",
                State::Opening(_) => "Opening",
                State::Writing => "Writing",
            },
            Event::Delta(_) => "Delta",
            Event::Reply(s) => {
                answer.clone_from(s);
                "Reply"
            }
            Event::Conversation(s) => {
                id.clone_from(s);
                "Conversation"
            }
            Event::Usage(n) => {
                usage = *n;
                "Usage"
            }
            Event::Blocked { .. } => "Blocked",
            Event::NotKept => "NotKept",
            Event::Failed(_) => "Failed",
            Event::Cancelled => "Cancelled",
            Event::Finished => "Finished",
        };
        if kinds.last() != Some(&kind) {
            if kind == "Accepted" {
                eprintln!("受け付けまで {:?}", began.elapsed());
            }
            kinds.push(kind)
        }
        if matches!(e, Event::Finished | Event::Cancelled | Event::Failed(_)) {
            eprintln!("{:?} {:?} {}", began.elapsed(), kinds, usage);
            assert!(if cancel {
                e == Event::Cancelled
            } else {
                e == Event::Finished
            });
            if let Some(at) = cancelled {
                eprintln!("取りやめ {:?}", at.elapsed());
                assert!(at.elapsed() < Duration::from_secs(3));
            }
            return (id, answer);
        }
    }
}
#[test]
#[ignore]
fn real_codex() {
    let home = env::var_os("CODEX_HOME")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| env::home_dir().unwrap().join(".codex"));
    let path = home.join("config.toml");
    let before = hash(&path);
    let dir = env::temp_dir().join(format!("assist-real-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let outcome = std::panic::catch_unwind(|| {
        let mut s = Settings::new("assist-test".into(), dir.clone());
        s.model = Some("gpt-6.3-astra".into());
        s.effort = Some("low".into());
        let c = Arc::new(Codex::new(s).latest_only());
        let began = Instant::now();
        let check = c.check(&|| false);
        eprintln!("check {:?}", began.elapsed());
        assert!(check.is_ok());
        let request = |q: &str| Request {
            prompt: q.into(),
            ..Default::default()
        };
        let mut r = request("2+3 の答えを n に入れてください。");
        r.schema = Some(
            json!({"type":"object","properties":{"n":{"type":"integer"}},"required":["n"],"additionalProperties":false}),
        );
        let keep = dir.join("reply.jsonl");
        r.keep = Some(keep.clone());
        let (_, reply) = ask(&c, r, false);
        #[cfg(windows)]
        assert_eq!(children(), 1, "待機中の一つ");
        assert!(serde_json::from_str::<serde_json::Value>(&reply).is_ok_and(|v| v["n"] == 5));
        let kept = reopen(&keep).unwrap();
        assert!(kept.replies.last() == Some(&reply));
        assert!(kept.end == Some(End::Finished) && !kept.damaged);
        let mut r = request("ウェブで調べ、東京タワーの高さをメートルで一言で答えてください。");
        r.research = true;
        assert!(ask(&c, r, false).1.contains("333"));
        ask(&c, request("1から100まで順に書いてください。"), true);
        c.shutdown();
        #[cfg(windows)]
        {
            let end = Instant::now();
            while children() > 0 {
                assert!(end.elapsed() < Duration::from_secs(5), "子が残った");
            }
        }
        let mut r = request("6桁の数字を一つ選び、数字だけで答えてください。");
        r.conversation = Conversation::New;
        let (id, answer) = ask(&c, r, false);
        assert!(!id.is_empty() && answer.trim().len() == 6);
        let mut r = request("直前の答えを数字だけでもう一度書いてください。");
        r.conversation = Conversation::Resume(id);
        assert!(ask(&c, r, false).1.trim() == answer.trim());
        c.shutdown();
    });
    let after = hash(&path);
    let _ = fs::remove_dir_all(dir);
    assert!(before == after);
    if let Err(e) = outcome {
        std::panic::resume_unwind(e)
    }
}
/// 最初の接続、二回目の新しい接続、先につないだ後、使い回しの時間を一回ずつ測る。
#[test]
#[ignore]
fn real_codex_times() {
    let dir = env::temp_dir().join(format!("assist-times-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let mut s = Settings::new("assist-test".into(), dir.clone());
    s.effort = Some("low".into());
    let c = Arc::new(Codex::new(s).latest_only());
    for label in ["最初", "二回目の新しい接続", "先につないだ後", "使い回し"]
    {
        if label != "使い回し" {
            c.shutdown();
        }
        if label == "先につないだ後" {
            let start = Instant::now();
            c.prepare(false, &|| false).unwrap();
            eprintln!("先につなぐ {:?}", start.elapsed());
        }
        eprintln!("{label}");
        let r = Request {
            prompt: "2+3 の答えを数字だけで書いてください。".into(),
            ..Default::default()
        };
        assert_eq!(ask(&c, r, false).1.trim(), "5");
    }
    c.shutdown();
    fs::remove_dir_all(dir).unwrap();
}

#[test]
#[ignore]
fn real_codex_again() {
    let home = env::var_os("CODEX_HOME")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| env::home_dir().unwrap().join(".codex"));
    let path = home.join("config.toml");
    let before = hash(&path);
    let dir = env::temp_dir().join(format!("assist-again-{}", std::process::id()));
    fs::create_dir(&dir).unwrap();
    let mut s = Settings::new("assist-test".into(), dir.clone());
    s.effort = Some("low".into());
    let c = Arc::new(Codex::new(s).latest_only());
    let outcome = std::panic::catch_unwind(|| {
        let short = || Request {
            prompt: "2+3 の答えを数字だけで書いてください。".into(),
            ..Default::default()
        };
        assert_eq!(ask(&c, short(), false).1.trim(), "5");
        for round in 1..=3 {
            let mut t = start(
                c.clone(),
                Request {
                    prompt: "1から100まで順に書いてください。".into(),
                    ..Default::default()
                },
            );
            let began = Instant::now();
            let mut cancelled = false;
            loop {
                assert!(began.elapsed() < Duration::from_secs(200));
                match t.poll() {
                    Some(Event::State(State::Accepted)) => {
                        t.cancel();
                        cancelled = true;
                    }
                    Some(Event::Cancelled) if cancelled => break,
                    Some(Event::Finished | Event::Failed(_) | Event::Cancelled) => {
                        panic!("取り消し失敗")
                    }
                    None => thread::sleep(Duration::from_millis(5)),
                    _ => {}
                }
            }
            let again = Instant::now();
            let mut next = start(c.clone(), short());
            let mut accepted = None;
            let mut answer = None;
            loop {
                assert!(again.elapsed() < Duration::from_secs(200));
                match next.poll() {
                    Some(Event::State(State::Accepted)) => accepted = Some(again.elapsed()),
                    Some(Event::Reply(text)) => answer = Some((text, again.elapsed())),
                    Some(Event::Finished) => break,
                    Some(Event::Failed(_) | Event::Cancelled) => panic!("頼み直し失敗"),
                    None => thread::sleep(Duration::from_millis(5)),
                    _ => {}
                }
            }
            let (text, elapsed) = answer.unwrap();
            eprintln!(
                "{round}回目 受け付けまで {:?} 答えまで {elapsed:?}",
                accepted.unwrap()
            );
            assert_eq!(text.trim(), "5");
        }
    });
    c.shutdown();
    fs::remove_dir_all(dir).unwrap();
    assert!(before == hash(&path));
    #[cfg(windows)]
    assert_eq!(children(), 0);
    if let Err(e) = outcome {
        std::panic::resume_unwind(e);
    }
}

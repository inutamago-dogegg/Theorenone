use super::*;
use crate::assist::{End, reopen};

/// つなぎ直さないことを確かめる場面。混んだ機械の遅れで待ちが切れないよう、長く待つ。
/// 本来の待ちの長さは、片付かない場面の試験で確かめる。
pub(in crate::assist::codex) fn reuses(case: &str) -> bool {
    matches!(
        case,
        "settle-ok" | "settle-late" | "settle-search" | "settle-hold" | "settle-stale-tool"
    )
}

pub(super) fn rpc(case: &str, r: &Value, count: usize) -> bool {
    let turn = format!("turn-{count}");
    let notify =
        |method: &str, params: Value| println!("{}", json!({"method":method,"params":params}));
    let started = || println!("{}", json!({"id":3,"result":{"turn":{"id":turn}}}));
    let search = |method: &str| {
        notify(
            method,
            json!({"threadId":ID,"turnId":turn,
        "item":{"type":"webSearch","id":if case=="settle-no-item" {Value::Null}else{json!("search")}}}),
        )
    };
    match r["method"].as_str() {
        Some("initialize") => {
            record("server");
            return false;
        }
        Some("turn/start") => {
            let cancel = r["params"]["input"][0]["text"] == "stop";
            if !cancel && count > 1 {
                let old = format!("turn-{}", count - 1);
                if case == "settle-stale-tool" {
                    notify(
                        "item/started",
                        json!({"threadId":ID,"turnId":old,"item":{"type":"commandExecution"}}),
                    );
                }
                notify(
                    "item/agentMessage/delta",
                    json!({"threadId":ID,"turnId":old,"delta":"late"}),
                );
                notify(
                    "item/completed",
                    json!({"threadId":ID,"turnId":old,"item":{"type":"agentMessage","text":"late"}}),
                );
                notify(
                    "turn/completed",
                    json!({"threadId":ID,"turn":{"id":old,"status":"interrupted"}}),
                );
                notify(
                    "item/completed",
                    json!({"threadId":ID,"turnId":old,"item":{"type":"webSearch"}}),
                );
            }
            if !cancel || !matches!(case, "settle-late" | "settle-no-start") {
                started();
            }
            notify("turn/started", json!({"threadId":ID,"turn":{"id":turn}}));
            if cancel {
                if matches!(case, "settle-open" | "settle-search" | "settle-no-item") {
                    search("item/started");
                }
                return true;
            }
            notify(
                "item/agentMessage/delta",
                json!({"threadId":ID,"turnId":"other","delta":"wrong"}),
            );
            notify(
                "item/completed",
                json!({"threadId":ID,"turnId":turn,"item":{"type":"agentMessage","text":"ok"}}),
            );
            notify(
                "turn/completed",
                json!({"threadId":ID,"turn":{"id":turn,"status":"completed"}}),
            );
        }
        Some("turn/interrupt") => {
            assert_eq!(r["params"]["turnId"], turn);
            record("interrupt");
            match case {
                "settle-cut" => std::process::exit(1),
                "settle-silent" => return true,
                "settle-blocked" => notify("hook/started", json!({"turnId":"other"})),
                "settle-hold" => wait_for(|| Path::new("../release").exists()),
                _ => {}
            }
            let id = match case {
                "settle-wrong" => json!("other"),
                "settle-missing" => Value::Null,
                _ => json!(turn),
            };
            if case != "settle-ack" {
                notify(
                    "turn/completed",
                    json!({"threadId":if case=="settle-thread" {"other"}else{ID},
                    "turn":{"id":id,"status":"interrupted"}}),
                );
            }
            if case == "settle-late" {
                started();
                println!("{}", json!({"id":4,"error":{"code":-1}}));
            } else if case != "settle-no-ack" {
                println!("{}", json!({"id":4,"result":{}}));
            }
            if case == "settle-search" {
                search("item/completed");
            }
        }
        _ => return false,
    }
    true
}

fn fixture(case: &'static str) -> Fixture {
    let mut f = Fixture::new(&[]);
    f.c.case = case;
    f
}

fn cancel(f: &Fixture, research: bool) {
    let mut r = request("stop");
    r.research = research;
    if f.c.case == "settle-late" {
        r.conversation = Conversation::New;
        r.keep = Some(f.root.0.join("old.jsonl"));
    }
    let mut t = start(Arc::new(f.c.clone()), r);
    let target = if research && f.c.case != "settle-silent" {
        State::Searching
    } else {
        State::Accepted
    };
    let began = Instant::now();
    loop {
        assert!(began.elapsed() < Duration::from_secs(90));
        if let Some(e) = t.poll() {
            assert!(!e.terminal(), "{e:?}");
            if e == Event::State(target.clone()) {
                break;
            }
        } else {
            thread::sleep(Duration::from_millis(5));
        }
    }
    let at = Instant::now();
    t.cancel();
    assert_eq!(collect(&mut t).last(), Some(&Event::Cancelled));
    assert!(at.elapsed() < Duration::from_secs(1));
}

fn again(f: &Fixture, research: bool) {
    let mut r = request("again");
    r.research = research;
    if f.c.case == "settle-late" {
        r.conversation = Conversation::Resume(ID.into());
        r.keep = Some(f.root.0.join("new.jsonl"));
    }
    let events = run(&f.c, r);
    assert_eq!(events.last(), Some(&Event::Finished), "{events:?}");
    assert!(!events.iter().any(|e| matches!(e, Event::Delta(_))));
    assert_eq!(
        events
            .iter()
            .filter_map(|e| match e {
                Event::Reply(s) => Some(s.as_str()),
                _ => None,
            })
            .collect::<Vec<_>>(),
        ["ok"]
    );
}

#[test]
fn resume_filters_cancelled_turn() {
    let f = fixture("settle-late");
    cancel(&f, false);
    let old = f.root.0.join("old.jsonl");
    let before = fs::read(&old).unwrap();
    again(&f, false);
    assert_eq!(f.calls("server"), 1);
    assert_eq!(fs::read(&old).unwrap(), before);
    assert!(reopen(&old).unwrap().end == Some(End::Cancelled));
    let kept = reopen(&f.root.0.join("new.jsonl")).unwrap();
    assert_eq!(kept.replies, ["ok"]);
    assert!(kept.part.is_empty() && kept.end == Some(End::Finished));
    f.c.shutdown();
}

#[test]
fn discard_incomplete_turns() {
    for case in [
        "settle-silent",
        "settle-wrong",
        "settle-missing",
        "settle-thread",
        "settle-ack",
        "settle-cut",
        "settle-open",
        "settle-no-item",
        "settle-blocked",
        "settle-no-start",
        "settle-no-ack",
    ] {
        let f = fixture(case);
        let research = matches!(case, "settle-open" | "settle-no-item");
        cancel(&f, research);
        again(&f, research);
        assert_eq!(f.calls("server"), 2, "{case}");
        if case == "settle-ack" {
            let elapsed =
                f.c.trace()
                    .iter()
                    .find_map(|v| v["wait_ms"].as_u64())
                    .unwrap();
            // 再利用を待つ期限は500ms。混雑時に待機スレッドが再開するまでの遅れを見込む。
            assert!(elapsed < 1200, "片付け待ち {elapsed}ms");
        }
        f.c.shutdown();
        f.assert_stopped();
    }
}

#[test]
fn completed_search_reuses_server() {
    let f = fixture("settle-search");
    cancel(&f, true);
    again(&f, true);
    assert_eq!(f.calls("server"), 1);
    f.c.shutdown();
}

#[test]
fn repeated_interruptions() {
    let f = fixture("settle-ok");
    for _ in 0..8 {
        cancel(&f, false);
    }
    again(&f, false);
    assert_eq!(f.calls("interrupt"), 8);
    assert_eq!(f.calls("server"), 1);
    f.c.shutdown();
}

fn waiting(f: &Fixture) -> bool {
    f.c.trace().iter().any(|v| v["reuse_wait"] == true)
}

#[test]
fn prepare_waits_for_cleanup() {
    let f = fixture("settle-hold");
    cancel(&f, false);
    let job = f.prepare();
    wait_for(|| waiting(&f));
    f.mark("release");
    job.join().unwrap().unwrap();
    assert_eq!(f.calls("server"), 1);
    f.c.shutdown();
}

#[test]
fn different_research_skips_cleanup() {
    let f = fixture("settle-silent");
    cancel(&f, false);
    again(&f, true);
    assert!(!waiting(&f));
    assert_eq!(f.calls("server"), 2);
    f.c.shutdown();
}

#[test]
fn cancel_waiter_and_shutdown() {
    let f = fixture("settle-silent");
    cancel(&f, false);
    wait_for(|| f.calls("interrupt") == 1);
    let mut t = start(Arc::new(f.c.clone()), request("again"));
    wait_for(|| waiting(&f));
    t.cancel();
    assert_eq!(collect(&mut t).last(), Some(&Event::Cancelled));
    f.c.shutdown();
    assert_eq!(f.calls("server"), 1);
    assert!(f.c.idle.lock().unwrap().is_none());
    f.assert_stopped();
}

#[test]
fn shutdown_stops_both_cleanups_and_waiter() {
    let f = fixture("settle-silent");
    cancel(&f, true);
    cancel(&f, false);
    wait_for(|| f.calls("interrupt") == 2);
    let job = f.prepare();
    wait_for(|| waiting(&f));
    f.c.shutdown();
    // 待っていた準備は、今までどおり自分でつなぎ、待機には戻さない。
    assert_eq!(job.join().unwrap(), Ok(()));
    assert!(f.c.idle.lock().unwrap().is_none());
    f.assert_stopped();
}

#[test]
fn cancelled_turn_cannot_bypass_isolation() {
    let f = fixture("settle-stale-tool");
    cancel(&f, false);
    let events = run(&f.c, request("again"));
    assert_eq!(
        events.last(),
        Some(&Event::Failed(Failure::Isolation { sent: true }))
    );
    assert_eq!(f.calls("server"), 1);
    f.c.shutdown();
    f.assert_stopped();
}

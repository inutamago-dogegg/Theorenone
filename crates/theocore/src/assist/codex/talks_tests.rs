use super::*;

fn fixture() -> Fixture {
    Fixture::new(&["numbered"])
}
impl Fixture {
    /// 一度頼み、始めた会話の番号を返す。
    fn talk(&self, conversation: Conversation) -> Option<String> {
        let mut r = request("hello");
        r.conversation = conversation;
        let events = run(&self.c, r);
        assert_eq!(events.last(), Some(&Event::Finished), "{events:?}");
        events.into_iter().find_map(|e| match e {
            Event::Conversation(id) => Some(id),
            _ => None,
        })
    }
    fn note(&self, id: &str) -> PathBuf {
        self.root.0.join("talks/other-studio").join(id)
    }
    fn deleted(&self, id: &str) -> bool {
        self.root.0.join(format!("deleted_{id}")).exists()
    }
    /// 最後に使った時を、続きを頼める時間より前にする。
    fn rest(&self, id: &str) {
        fs::File::options()
            .write(true)
            .open(self.note(id))
            .unwrap()
            .set_modified(std::time::SystemTime::now() - Duration::from_secs(25 * 60 * 60))
            .unwrap();
    }
}

#[test]
fn unused_talk_is_deleted_and_others_are_left() {
    let f = fixture();
    let old = f.talk(Conversation::New).unwrap();
    let new = f.talk(Conversation::New).unwrap();
    for id in [&old, &new] {
        assert!(f.c.continues(id));
        f.talk(Conversation::Resume(id.clone()));
    }
    // 使う人が自分で始めた会話の続きも頼めるが、控えず、消さない。
    f.talk(Conversation::Resume(ID.into()));
    assert!(!f.note(ID).exists() && !f.c.continues(ID));
    f.talk(Conversation::Once);
    assert_eq!(f.calls("thread_delete"), 0);

    f.rest(&old);
    assert!(!f.c.continues(&old));
    f.talk(Conversation::Once);
    wait_for(|| f.deleted(&old));
    f.talk(Conversation::Once);
    assert!(!f.note(&old).exists());
    assert!(!f.deleted(&new) && f.c.continues(&new));
    assert_eq!(f.calls("thread_delete"), 1);
    assert_eq!(f.calls("server"), 1);
    f.c.shutdown();
    assert!(!f.deleted(&new));
}

#[test]
fn latest_only_deletes_on_next_talk_and_next_start() {
    let mut f = fixture();
    f.c = f.c.clone().latest_only();
    let old = f.talk(Conversation::New).unwrap();
    f.talk(Conversation::Resume(old.clone()));
    assert!(!f.deleted(&old));
    let new = f.talk(Conversation::New).unwrap();
    wait_for(|| f.deleted(&old));
    f.talk(Conversation::Resume(new.clone()));
    f.c.shutdown();
    assert!(!f.note(&old).exists() && !f.deleted(&new));
    // 消した会話の続きは、つなぐ前に断る。
    let calls = f.calls("server");
    let mut r = request("hello");
    r.conversation = Conversation::Resume(new.clone());
    assert_eq!(run(&f.c, r).last(), Some(&Event::Failed(Failure::Settings)));
    assert_eq!(f.calls("server"), calls);
    // 閉じた時の会話は、次につないだ時に消える。
    f.c.prepare(false, &|| false).unwrap();
    wait_for(|| f.deleted(&new));
    f.c.shutdown();
    assert!(!f.note(&new).exists());
}

/// 消すのに時間がかかっても、次の依頼は同じ接続ですぐ終わり、遅れた返事も控えに反映する。
#[test]
fn slow_deletion_holds_nothing_up() {
    let mut f = Fixture::new(&["numbered", "slow"]);
    f.c = f.c.clone().latest_only();
    let old = f.talk(Conversation::New).unwrap();
    f.talk(Conversation::New).unwrap();
    wait_for(|| f.calls("thread_delete") == 1);
    f.talk(Conversation::Once);
    assert!(!f.deleted(&old) && f.note(&old).exists());
    assert_eq!(f.calls("thread_delete"), 1);
    f.mark("release");
    wait_for(|| f.deleted(&old));
    f.c.shutdown();
    assert!(!f.note(&old).exists());
    assert_eq!(f.calls("server"), 1);
    // 返事が来ないまま閉じても、控えは残り、次につないだ時にまた頼む。
    let f = Fixture::new(&["numbered", "slow"]);
    let id = f.talk(Conversation::New).unwrap();
    f.rest(&id);
    f.talk(Conversation::Once);
    f.c.shutdown();
    assert!(f.note(&id).exists());
    fs::remove_file(f.root.0.join("slow")).unwrap();
    f.c.prepare(false, &|| false).unwrap();
    wait_for(|| f.deleted(&id));
}

#[test]
fn running_talk_is_not_deleted() {
    let mut f = Fixture::new(&["numbered", "hold-turn_start"]);
    f.c = f.c.clone().latest_only();
    let ask = |f: &Fixture| {
        let mut r = request("hello");
        r.conversation = Conversation::New;
        start(Arc::new(f.c.clone()), r)
    };
    let mut first = ask(&f);
    wait_for(|| f.calls("turn_start") == 1);
    let mut second = ask(&f);
    wait_for(|| f.calls("turn_start") == 2);
    f.rest(&talk(1));
    f.c.prepare(false, &|| false).unwrap();
    assert_eq!(f.calls("thread_delete"), 0);
    f.mark("release");
    for turn in [&mut first, &mut second] {
        assert_eq!(collect(turn).last(), Some(&Event::Finished));
    }
    f.talk(Conversation::Once);
    wait_for(|| f.deleted(&talk(1)));
    assert!(!f.deleted(&talk(2)));
}

#[test]
fn talk_left_by_a_crash_is_deleted_next_time() {
    let f = fixture();
    let id = f.talk(Conversation::New).unwrap();
    f.rest(&id);
    // shutdown を通らずに落ちた後の、次の起動。
    let next = Codex::new((*f.c.settings).clone());
    let next = Codex {
        case: "record",
        ..next
    };
    next.prepare(false, &|| false).unwrap();
    next.shutdown();
    assert!(f.deleted(&id) && !f.note(&id).exists());
}

#[test]
fn talk_that_cannot_be_deleted_waits_and_does_not_disturb() {
    let f = fixture();
    let id = f.talk(Conversation::New).unwrap();
    f.rest(&id);
    f.mark("locked");
    f.talk(Conversation::Once);
    f.talk(Conversation::Once);
    assert_eq!(f.calls("thread_delete"), 1);
    assert!(f.note(&id).exists());
    // 使う人が先に消していれば、控えだけを片付ける。
    fs::remove_file(f.root.0.join("locked")).unwrap();
    f.mark("missing");
    assert_eq!(f.calls("server"), 1);
    f.c.shutdown();
    f.c.prepare(false, &|| false).unwrap();
    f.c.shutdown();
    assert!(!f.note(&id).exists());
}

/// 同じ名前の二つの接続の一方が断られても、会話を開いた接続か、次の接続がすぐ消す。
#[test]
fn refused_deletion_is_left_to_the_next_connection() {
    let mut f = fixture();
    f.c = f.c.clone().latest_only();
    let other = Codex {
        case: "record",
        ..Codex::new((*f.c.settings).clone())
    };
    let old = f.talk(Conversation::New).unwrap();
    f.mark("locked");
    let last = f.talk(Conversation::New).unwrap();
    other.prepare(false, &|| false).unwrap();
    other.shutdown();
    f.c.shutdown();
    assert_eq!(f.calls("thread_delete"), 2);
    assert!(f.note(&old).exists() && !f.deleted(&old));
    fs::remove_file(f.root.0.join("locked")).unwrap();
    f.c.prepare(false, &|| false).unwrap();
    wait_for(|| f.deleted(&old) && f.deleted(&last));
    f.c.shutdown();
    assert!(!f.note(&old).exists() && !f.note(&last).exists());
}

/// 返事を待つ間に消し終えるので、返事のすぐ後に閉じても残らない。
#[test]
fn deletion_runs_while_waiting_for_the_reply() {
    let mut f = Fixture::new(&["numbered"]);
    f.c = f.c.clone().latest_only();
    let old = f.talk(Conversation::New).unwrap();
    f.mark("thinking");
    let mut r = request("hello");
    r.conversation = Conversation::New;
    let mut turn = start(Arc::new(f.c.clone()), r);
    wait_for(|| f.deleted(&old));
    f.mark("release");
    assert_eq!(collect(&mut turn).last(), Some(&Event::Finished));
    assert!(!f.note(&old).exists());
    assert_eq!(f.calls("thread_delete"), 1);
}

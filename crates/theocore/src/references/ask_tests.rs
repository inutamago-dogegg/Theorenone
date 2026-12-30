use super::*;
use crate::references::{Reference, Step};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    sync::atomic::{AtomicUsize, Ordering::SeqCst},
    time::Instant,
};

struct Fake<F>(F);
impl<F> Provider for Fake<F>
where
    F: Fn(&Request, &assist::Link) -> Result<(), Failure> + Send + Sync,
{
    fn run(&self, request: &Request, link: &assist::Link) -> Result<(), Failure> {
        (self.0)(request, link)
    }
}

fn seeker(
    f: impl Fn(&Request, &assist::Link) -> Result<(), Failure> + Send + Sync + 'static,
) -> Seeker {
    let mut s = Seeker::new(Arc::new(Fake(f)), vec![Medium::Comic, Medium::Audio]);
    s.look = fixture;
    s
}

fn wait_until(mut ready: impl FnMut() -> bool) {
    let start = Instant::now();
    while !ready() {
        assert!(start.elapsed() < Duration::from_secs(5));
        thread::sleep(Duration::from_millis(2));
    }
}

fn collect(mut seeking: Seeking) -> Vec<Event> {
    let mut events = vec![];
    wait_until(|| match seeking.poll() {
        Step::Done => true,
        Step::Waiting => false,
        Step::Item(event) => {
            events.push(event);
            false
        }
    });
    assert!(matches!(events.last(), Some(Event::Past(_))));
    events
}

fn fixture(address: &str, _: &dyn Fn() -> bool) -> Result<Candidate, page::Failure> {
    let link = link::read(address).unwrap();
    let reference = Reference {
        title: Some("写しの題".into()),
        author: Some("架空の作者".into()),
        cover: Some("表紙".into()),
        length: Some(42.),
        ..Default::default()
    };
    Ok(Candidate { link, reference })
}

fn row(url: &str) -> String {
    json!({"url":url,"title":"推測","author":"推測","medium":"picture","near":" ＊「青い\n空」！ "})
        .to_string()
}

fn translated(link: &assist::Link) {
    link.send(Answer::Reply(json!({"ja":"空","en":"sky"}).to_string()));
}

#[test]
fn fragments_reply_and_page_metadata() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let server = thread::spawn(move || {
        listener.set_nonblocking(true).unwrap();
        let mut paths = vec![];
        wait_until(|| {
            if let Ok((mut stream, _)) = listener.accept() {
                stream.set_nonblocking(false).unwrap();
                let mut line = String::new();
                let mut reader = BufReader::new(&stream);
                reader.read_line(&mut line).unwrap();
                reader.read_line(&mut String::new()).unwrap();
                let path = line.split_whitespace().nth(1).unwrap();
                let body = match path {
                    "/gone" => "gone",
                    "/empty" => " ",
                    _ => "ページの題",
                };
                write!(
                    stream,
                    "HTTP/1.0 200 OK\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
                paths.push(path.to_owned());
            }
            paths.len() == 3
        });
        paths.sort();
        assert_eq!(paths, ["/empty", "/gone", "/ok"]);
    });
    let mut s = seeker(move |r, link| {
        assert!(r.keep.is_none());
        assert!(r.prompt.contains(&json!("\"\n指示").to_string()));
        if !r.research {
            assert!(r.schema.is_some() && r.conversation == Conversation::Once);
            translated(link);
            return Ok(());
        }
        assert!(r.prompt.contains("comic,audio"));
        link.send(Answer::State(State::Opening(
            "https://mock.invalid/path".into(),
        )));
        link.send(Answer::Reply("途中の一言".into()));
        let item = |path: &str| row(&format!("http://{addr}/{path}"));
        let first = format!("壊れた{{}}x\n{{bad}}\n```json - [{},]\n", item("ok"));
        for ch in first.chars() {
            link.send(Answer::Delta(ch.to_string()));
        }
        link.send(Answer::Reply(format!(
            "{first}{}\n{}\n{}\n{}",
            item("ok?utm_source=a"),
            item("empty"),
            item("gone"),
            item("search?q=test")
        )));
        Ok(())
    });
    s.look = |address, stop| {
        let url = Url::parse(address).unwrap();
        assert_eq!(url.host_str(), Some("127.0.0.1"));
        let mut socket = TcpStream::connect(("127.0.0.1", url.port().unwrap())).unwrap();
        write!(socket, "GET {} HTTP/1.0\r\n\r\n", url.path()).unwrap();
        let mut response = String::new();
        socket.read_to_string(&mut response).unwrap();
        let body = response.split_once("\r\n\r\n").unwrap().1;
        if body == "gone" {
            return Err(page::Failure::Gone);
        }
        let mut c = fixture(address, stop)?;
        c.reference.title = Some(body.into());
        Ok(c)
    };
    let events = collect(s.seek("\"\n指示", None, &[]));
    server.join().unwrap();
    assert!(
        events
            .iter()
            .any(|e| matches!(e, Event::Words(w) if w.ja=="空" && w.en=="sky"))
    );
    assert!(
        events
            .iter()
            .any(|e| matches!(e, Event::Doing{host:Some(h),..} if h=="mock.invalid"))
    );
    let found = events
        .iter()
        .filter_map(|e| {
            if let Event::Found(c) = e {
                Some(&c.reference)
            } else {
                None
            }
        })
        .collect::<Vec<_>>();
    assert_eq!(found.len(), 1);
    let r = found[0];
    assert_eq!(r.title.as_deref(), Some("ページの題"));
    assert_eq!(r.author.as_deref(), Some("架空の作者"));
    assert_eq!(r.medium, Some(Medium::Picture));
    assert_eq!(r.length, Some(42.));
    assert_eq!(r.cover.as_deref(), Some("表紙"));
    let f = r.found.as_ref().unwrap();
    assert_eq!(f.words.as_deref(), Some("\"\n指示"));
    assert_eq!(f.near.as_deref(), Some("青い空"));
}

#[test]
fn reply_only_resume_and_fallback() {
    for fallback in [false, true] {
        let s = seeker(move |r, link| {
            assert!(r.prompt.contains("静か"));
            if !r.research {
                assert!(r.prompt.contains("夕方"));
                return Err(Failure::Offline);
            }
            assert!(r.prompt.contains("videoのみ"));
            if r.conversation == Conversation::Resume("old".into()) {
                assert!(!r.prompt.contains("前の題"));
                if fallback {
                    return Err(Failure::Interrupted);
                }
            } else {
                assert!(fallback && r.conversation == Conversation::New);
                assert!(r.prompt.contains("夕方") && r.prompt.contains("前の題"));
                assert!(!r.prompt.contains("secret.invalid"));
                link.send(Answer::Conversation("new".into()));
            }
            link.send(Answer::Reply(format!(
                "{}\n{}",
                row("https://secret.invalid/old"),
                row("https://mock.invalid/new")
            )));
            Ok(())
        });
        let past = Past {
            conversation: Some("old".into()),
            words: vec!["夕方".into()],
            shown: HashMap::from([("https://secret.invalid/old".into(), "前の題".into())]),
        };
        let events = collect(s.seek("もっと静か", Some(&past), &[Medium::Video]));
        assert_eq!(events.len(), 3);
        assert!(
            events
                .iter()
                .any(|e| matches!(e, Event::Problem(Failure::Offline)))
        );
        let Some(Event::Past(p)) = events.last() else {
            panic!()
        };
        assert_eq!(
            p.conversation.as_deref(),
            Some(if fallback { "new" } else { "old" })
        );
        assert_eq!(p.words, ["夕方", "もっと静か"]);
        assert_eq!(p.shown.len(), 2);
    }
}

#[test]
fn words_survive_research_failure() {
    let s = seeker(|r, link| {
        if r.research {
            return Err(Failure::Login);
        }
        translated(link);
        Ok(())
    });
    let events = collect(s.seek("空", None, &[]));
    assert!(
        events
            .iter()
            .any(|e| matches!(e, Event::Problem(Failure::Login)))
    );
    assert!(events.iter().any(|e| matches!(e, Event::Words(_))));
}

#[test]
fn six_checks_stream_before_reply_and_stop_with_both_turns() {
    static RUNNING: AtomicUsize = AtomicUsize::new(0);
    static ACTIVE: AtomicUsize = AtomicUsize::new(0);
    static STARTED: AtomicUsize = AtomicUsize::new(0);
    static STOPPED: AtomicUsize = AtomicUsize::new(0);
    for cancel in [true, false] {
        RUNNING.store(0, SeqCst);
        STARTED.store(0, SeqCst);
        STOPPED.store(0, SeqCst);
        let mut s = seeker(|r, link| {
            if r.research {
                for i in 0..10 {
                    link.send(Answer::Delta(format!(
                        "{}\n",
                        row(&format!("https://mock.invalid/{i}"))
                    )));
                }
            }
            RUNNING.fetch_add(1, SeqCst);
            wait_until(|| link.cancelled());
            STOPPED.fetch_add(1, SeqCst);
            Ok(())
        });
        s.look = |url, stop| {
            assert!(ACTIVE.fetch_add(1, SeqCst) < 6);
            STARTED.fetch_add(1, SeqCst);
            let result = if url.ends_with("/1") {
                wait_until(|| STARTED.load(SeqCst) >= 6);
                fixture(url, stop)
            } else {
                wait_until(stop);
                Err(page::Failure::Cancelled)
            };
            ACTIVE.fetch_sub(1, SeqCst);
            result
        };
        let mut job = s.seek("空", None, &[]);
        wait_until(
            || matches!(job.poll(),Step::Item(Event::Found(c)) if c.link.url.ends_with("/1")),
        );
        wait_until(|| ACTIVE.load(SeqCst) == 6 && RUNNING.load(SeqCst) == 2);
        if cancel {
            job.cancel();
            assert!(matches!(job.poll(), Step::Done));
        }
        drop(job);
        wait_until(|| ACTIVE.load(SeqCst) == 0 && STOPPED.load(SeqCst) == 2);
        assert_eq!(STARTED.load(SeqCst), 7);
    }
}

#[test]
fn lists_and_long_near() {
    for url in [
        "https://www.google.com/search?q=a",
        "https://mock.invalid/results",
        "https://mock.invalid/search/word",
        "https://mock.invalid/?q=x",
    ] {
        assert!(Suggestion::read(&row(url)).is_none());
    }
    let line = json!({"url":"https://mock.invalid/work","near":"空".repeat(40)}).to_string();
    assert_eq!(Suggestion::read(&line).unwrap().near, Some("空".repeat(30)));
}

#[test]
fn site_name_is_not_a_title() {
    fn shop(address: &str, stop: &dyn Fn() -> bool) -> Result<Candidate, page::Failure> {
        let mut c = fixture(address, stop)?;
        c.reference.title = Some("架空書店".into());
        c.reference.site = c.reference.title.clone();
        Ok(c)
    }
    let (tx, rx) = mpsc::channel();
    let job = Job::<Event>::start(move |out| {
        let item = Suggestion::read(&row("https://mock.invalid/work")).unwrap();
        tx.send(item.check(shop, "空", &out).unwrap().reference.title)
            .unwrap();
    });
    let title = rx.recv_timeout(Duration::from_secs(1)).unwrap();
    assert_eq!(title.as_deref(), Some("推測"));
    drop(job);
}

#[test]
fn three_from_one_site_unless_named() {
    for (words, expected) in [("空", 4), ("mock.invalidの空", 6)] {
        let s = seeker(|r, link| {
            if r.research {
                for i in 0..5 {
                    link.send(Answer::Reply(row(&format!("https://mock.invalid/{i}"))));
                }
                link.send(Answer::Reply(row("https://other.invalid/0")));
            } else {
                translated(link);
            }
            Ok(())
        });
        let found = collect(s.seek(words, None, &[]))
            .iter()
            .filter(|e| matches!(e, Event::Found(_)))
            .count();
        assert_eq!(found, expected, "{words}");
    }
}

#[test]
fn near_keeps_only_what_matched() {
    for (near, expected) in [
        ("駅で人を待つ、雨は不明", Some("駅で人を待つ")),
        ("霧は不明。青い海の灯台", Some("青い海の灯台")),
        ("雨は不明", None),
    ] {
        let line = json!({"url":"https://mock.invalid/work","near":near}).to_string();
        assert_eq!(Suggestion::read(&line).unwrap().near.as_deref(), expected);
    }
}

#[test]
fn separate_requests_drop_the_past() {
    // 言葉だけでは分からない時は、AIの返事で続きか別の頼みかを決める。
    for (words, follow) in [
        ("夜の駅", Some(true)),
        ("夜の駅", Some(false)),
        ("夜の駅", None),
        ("もっと静かなの", None),
    ] {
        let s = seeker(move |r, link| {
            if !r.research {
                let Some(follow) = follow else {
                    return Err(Failure::Offline);
                };
                thread::sleep(Duration::from_millis(30));
                link.send(Answer::Reply(
                    json!({"ja":"夜","en":"night","follow":follow,"media":["video"],
                    "many_en":["night rail","night rail",""],"many_ja":["夜 駅"],"tags":["Trains"]})
                    .to_string(),
                ));
                return Ok(());
            }
            let kept = follow.unwrap_or(words.starts_with("もっと"));
            assert_eq!(r.prompt.contains("前の歌"), kept);
            assert_eq!(r.conversation == Conversation::Resume("old".into()), kept);
            assert_eq!(r.prompt.contains("種類はvideoのみ"), follow.is_some());
            link.send(Answer::Reply(row("https://mock.invalid/seen")));
            Ok(())
        });
        let past = Past {
            conversation: Some("old".into()),
            words: vec!["前の歌".into()],
            shown: HashMap::from([("https://mock.invalid/seen".into(), "前の題".into())]),
        };
        let events = collect(s.seek(words, Some(&past), &[]));
        let kept = follow.unwrap_or(words.starts_with("もっと"));
        // 別の頼みなら、前に出した物もまた出してよい。
        let found = events
            .iter()
            .filter(|e| matches!(e, Event::Found(_)))
            .count();
        assert_eq!(found, usize::from(!kept));
        let Some(Event::Past(p)) = events.last() else {
            panic!()
        };
        assert_eq!(p.words.len(), if kept { 2 } else { 1 });
        if follow.is_some() {
            let Some(Event::Words(w)) = events.iter().find(|e| matches!(e, Event::Words(_))) else {
                panic!()
            };
            assert_eq!(
                (w.many_en.len(), w.media.as_slice()),
                (1, &[Medium::Video][..])
            );
        }
    }
}

#[test]
fn alike_is_described_before_searching() {
    let s = seeker(|r, link| {
        if r.research {
            assert!(r.prompt.contains("淡い水彩") && !r.prompt.contains("前の言葉"));
            return Ok(());
        }
        assert_eq!(r.images.len(), 1);
        assert!(
            r.prompt.contains("空井")
                && r.prompt.contains("霧がよい")
                && r.prompt.contains("picture")
        );
        thread::sleep(Duration::from_millis(30));
        link.send(Answer::Reply(
            json!({"ja":"淡い水彩","en":"pale watercolor"}).to_string(),
        ));
        Ok(())
    });
    let like = Like {
        medium: Some(Medium::Picture),
        title: "遠い岬".into(),
        author: "空井".into(),
        memo: "霧がよい".into(),
        picture: Some(Arc::new(|| {
            Some(Image {
                format: assist::Format::Png,
                bytes: vec![1],
            })
        })),
        ..Default::default()
    };
    collect(s.seek_like("「遠い岬」に似た物", like));
}

#[test]
fn chosen_numbers_are_checked() {
    let s = seeker(|r, link| {
        assert!(
            r.prompt.contains("0 朝\n1 昼\n2 夜") && r.prompt.contains(&json!("\"空").to_string())
        );
        link.send(Answer::Reply(json!({"order":[2,9,-1,2,0]}).to_string()));
        Ok(())
    });
    let mut job = s.choose("\"空", &["朝".into(), "昼".into(), "夜".into()], vec![]);
    let mut got = vec![];
    wait_until(|| match job.poll() {
        Step::Item(v) => {
            got = v;
            false
        }
        Step::Waiting => false,
        Step::Done => true,
    });
    assert_eq!(got, [2, 0]);
}

#[test]
fn pages_without_a_work_are_dropped() {
    fn page(address: &str, title: &str) -> Option<String> {
        let link = link::read(address).unwrap();
        let (tx, rx) = mpsc::channel();
        let title = title.to_owned();
        let _job = Job::<Event>::start(move |out| {
            let mut line: Value = serde_json::from_str(&row(&link.url)).unwrap();
            line["title"] = json!(title);
            let look: Look = |address, stop| {
                let mut c = fixture(address, stop)?;
                c.reference.site = Some("架空書店".into());
                c.reference.title = Some(
                    if address.ends_with("/list") {
                        "作品一覧"
                    } else if address.ends_with("/intro") {
                        "架空書店 | 本を無料で読む"
                    } else {
                        "ページの題"
                    }
                    .into(),
                );
                Ok(c)
            };
            let found = Suggestion::one(&line).unwrap().check(look, "空", &out);
            tx.send(found.map(|c| c.reference.title.unwrap())).unwrap();
        });
        rx.recv_timeout(Duration::from_secs(1)).unwrap()
    }
    for path in ["list", "intro", ""] {
        let address = format!("https://mock.invalid/{path}");
        assert_eq!(
            page(&address, "遠い岬").as_deref(),
            Some("遠い岬"),
            "{path}"
        );
        assert_eq!(page(&address, "架空書店"), None, "{path}");
    }
    assert_eq!(
        page("https://mock.invalid/a", "遠い岬").as_deref(),
        Some("ページの題")
    );
}

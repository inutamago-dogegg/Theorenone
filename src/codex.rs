use std::{
    env,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering::SeqCst},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
use theocore::assist::{self, Codex, Event, Failure, Provider, Request, Settings, State};

mod fake;
#[cfg(test)]
mod tests;
type Answer = Result<Vec<u8>, String>;
static SERVICE: OnceLock<mpsc::Sender<Action>> = OnceLock::new();
static RUNNING: Mutex<()> = Mutex::new(());
static STATE: Mutex<&str> = Mutex::new("idle");
static STOP: AtomicBool = AtomicBool::new(false);
static CLOSED: AtomicBool = AtomicBool::new(false);

enum Action {
    Prepare,
    Hide(Instant),
    Ask(String, mpsc::Sender<Answer>),
    Close(mpsc::Sender<()>),
}

fn cancelled() -> bool {
    STOP.load(SeqCst) || CLOSED.load(SeqCst)
}

fn failure(reason: Failure, connecting: bool) -> String {
    match reason {
        Failure::Missing => "missing",
        Failure::Interrupted if connecting => "launch",
        Failure::Settings => "settings",
        Failure::Outdated => "outdated",
        Failure::Login => "login",
        Failure::Limit(Some(at)) => return format!("limit:{at}"),
        Failure::Limit(None) => "limit",
        Failure::Offline => "network",
        Failure::Timeout => "timeout",
        Failure::Interrupted | Failure::InvalidReply => "interrupted",
        Failure::Isolation { .. } => "isolation",
        Failure::Storage => "storage",
        Failure::Busy => "busy",
    }
    .into()
}

fn ask(provider: Arc<dyn Provider>, prompt: String) -> Answer {
    let mut turn = assist::start(
        provider,
        Request {
            prompt,
            ..Default::default()
        },
    );
    let mut reply = None;
    let mut connecting = true;
    loop {
        if cancelled() {
            turn.cancel();
        }
        match turn.poll() {
            Some(Event::State(state)) => {
                connecting = state == State::Connecting;
                *STATE.lock().unwrap() = match state {
                    State::Connecting => "connecting",
                    State::Accepted => "accepted",
                    State::Writing => "writing",
                    State::Waiting => "waiting",
                    _ => "thinking",
                };
            }
            Some(Event::Reply(text)) => reply = Some(text.into_bytes()),
            Some(Event::Finished) => return reply.ok_or_else(|| "interrupted".into()),
            Some(Event::Cancelled) => return Err("cancel".into()),
            Some(Event::Failed(e)) => return Err(failure(e, connecting)),
            Some(_) => (),
            None => thread::sleep(Duration::from_millis(15)),
        }
    }
}

trait Backend: Provider {
    fn warm(&self) -> Result<(), Failure> {
        Ok(())
    }
    fn close(&self) {}
}
impl Backend for Codex {
    fn warm(&self) -> Result<(), Failure> {
        self.prepare(false, &cancelled)
    }
    fn close(&self) {
        self.shutdown()
    }
}

pub fn faked() -> bool {
    fake::enabled()
}
fn backend() -> Result<Arc<dyn Backend>, String> {
    if fake::enabled() {
        return Ok(Arc::new(fake::Fake));
    }
    let dir = std::path::absolute(env::temp_dir()).map_err(|_| "storage")?;
    // 編集の依頼は会話を残さない。参考の検索が残した会話を、ここから消しに行かない。
    let mut settings = Settings::new("theorenone".into(), dir);
    settings.talks = None;
    Ok(Arc::new(Codex::new(settings)))
}

// One owner serializes preparation, turns and both idle deadlines.
fn serve(
    rx: mpsc::Receiver<Action>,
    create: impl Fn() -> Result<Arc<dyn Backend>, String>,
    hidden: Duration,
    idle: Duration,
) {
    let mut provider: Option<Arc<dyn Backend>> = None;
    let mut away = None;
    let mut deadline = None;
    loop {
        let action = match deadline.map(|end: Instant| away.map_or(end, |at: Instant| end.min(at)))
        {
            Some(at) => match rx.recv_timeout(at.saturating_duration_since(Instant::now())) {
                Ok(action) => action,
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                Err(_) => {
                    if let Some(p) = provider.take() {
                        p.close();
                    }
                    deadline = None;
                    continue;
                }
            },
            None => match rx.recv() {
                Ok(a) => a,
                Err(_) => break,
            },
        };
        match action {
            Action::Close(done) => {
                if let Some(p) = provider {
                    p.close();
                }
                let _ = done.send(());
                break;
            }
            Action::Hide(at) => away = Some(at + hidden),
            Action::Prepare => {
                away = None;
                if provider.is_none() && !cancelled() {
                    // A failure here stays silent: the request itself tries again.
                    provider = create().ok().filter(|p| p.warm().is_ok());
                    deadline = Some(Instant::now() + idle);
                }
            }
            Action::Ask(prompt, tx) => {
                let result = if cancelled() {
                    Err("cancel".into())
                } else {
                    provider.take().map_or_else(&create, Ok).and_then(|p| {
                        let result = ask(p.clone(), prompt);
                        // Only a failure looks for Codex and its settings again.
                        if result.is_ok() || cancelled() {
                            provider = Some(p);
                        } else {
                            p.close();
                        }
                        result
                    })
                };
                deadline = Some(Instant::now() + idle);
                if STOP.swap(false, SeqCst) || CLOSED.load(SeqCst) {
                    let _ = tx.send(Err("cancel".into()));
                    // Stopping while connecting ends the connection. Have the next one ready.
                    if let Some(p) = &provider
                        && !cancelled()
                    {
                        let _ = p.warm();
                    }
                } else {
                    let _ = tx.send(result);
                }
            }
        }
    }
}

pub fn shutdown() {
    CLOSED.store(true, SeqCst);
    if let Some(service) = SERVICE.get() {
        let (tx, rx) = mpsc::channel();
        let _ = service.send(Action::Close(tx));
        let _ = rx.recv_timeout(Duration::from_secs(3));
    }
}

pub fn handle(action: &str, data: &[u8]) -> Answer {
    let send = |a| {
        let service = SERVICE.get_or_init(|| {
            let (tx, rx) = mpsc::channel();
            thread::spawn(move || {
                serve(
                    rx,
                    backend,
                    Duration::from_secs(120),
                    Duration::from_secs(600),
                )
            });
            tx
        });
        if CLOSED.load(SeqCst) {
            return Err("cancel");
        }
        service.send(a).map_err(|_| "launch")
    };
    match action {
        "test" if fake::enabled() => return Ok(b"fake".to_vec()),
        "state" => return Ok(STATE.lock().unwrap().as_bytes().to_vec()),
        "prepare" => send(Action::Prepare)?,
        "hide" => send(Action::Hide(Instant::now()))?,
        "cancel" => {
            if RUNNING.try_lock().is_err() {
                STOP.store(true, SeqCst);
            }
        }
        "ask" => {
            let _lock = RUNNING.try_lock().map_err(|_| "busy")?;
            STOP.store(false, SeqCst);
            let prompt = std::str::from_utf8(data).map_err(|_| "invalid")?;
            let (tx, rx) = mpsc::channel();
            *STATE.lock().unwrap() = "connecting";
            let result = send(Action::Ask(prompt.into(), tx))
                .map_err(String::from)
                .and_then(|_| rx.recv().unwrap_or_else(|_| Err("interrupted".into())));
            *STATE.lock().unwrap() = "idle";
            return result;
        }
        _ => return Err("invalid".into()),
    }
    Ok(vec![])
}

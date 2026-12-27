//! 作品ごとの依頼と、届いた返事の受け渡し。
pub mod codex;
pub use codex::{Codex, Settings, find};
mod kept;
#[cfg(test)]
mod tests;
mod words;
pub use kept::{End, Kept, KeptError, forget, reopen};
pub use words::{Words, cancelled_words, not_kept_words};

use serde_json::Value;
use std::{
    fmt,
    path::{Path, PathBuf},
    sync::{
        Arc, OnceLock,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, Sender},
    },
    thread,
    time::{Duration, Instant},
};

/// 絵の形式。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Png,
    Jpeg,
    Webp,
}

/// 添付する絵の形式と中身。
#[derive(Clone)]
pub struct Image {
    pub format: Format,
    pub bytes: Vec<u8>,
}

/// 会話を残すか、どこから続けるか。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Conversation {
    #[default]
    Once,
    New,
    Resume(String),
}

/// 一つの作品についての依頼。
#[derive(Clone, Default)]
pub struct Request {
    pub work: String,
    pub prompt: String,
    pub images: Vec<Image>,
    pub research: bool,
    pub schema: Option<Value>,
    pub conversation: Conversation,
    pub keep: Option<PathBuf>,
    /// 控えの最初の行に書く、ツールが決める文字列。AIへは送らない。
    /// 1024バイトまで。超えると、何も送らずに Settings で終わる。
    pub note: Option<String>,
}

impl fmt::Debug for Request {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Request")
            .field("images", &self.images.len())
            .field("research", &self.research)
            .finish_non_exhaustive()
    }
}

/// 今していること。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum State {
    Connecting,
    Accepted,
    Thinking,
    Searching,
    /// 開いているページのホスト名だけを渡す。
    Opening(String),
    Writing,
    Waiting,
}

/// 依頼を終えられなかった理由。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure {
    Missing,
    Outdated,
    Login,
    /// 再び使える時刻を Unix 秒で持つ。
    Limit(Option<u64>),
    Offline,
    Timeout,
    Interrupted,
    InvalidReply,
    /// 道具を外せない。`sent` は、作品の文を送った後に気づいて止めたか。
    Isolation {
        sent: bool,
    },
    /// 作業用のファイルを作れない。返事を残せないだけの時は Event::NotKept。
    Storage,
    Busy,
    Settings,
}

/// 一回の依頼で届く知らせ。
#[derive(Clone, PartialEq, Eq)]
pub enum Event {
    /// 道具を外せず停止した時の、確認済みの名前だけを渡す。
    Blocked {
        method: String,
        item: Option<String>,
        names: Vec<String>,
    },
    State(State),
    Delta(String),
    Reply(String),
    Usage(u64),
    Conversation(String),
    NotKept,
    Finished,
    Cancelled,
    Failed(Failure),
}

impl fmt::Debug for Event {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Failed(e) => f.debug_tuple("Failed").field(e).finish(),
            Self::Usage(n) => f.debug_tuple("Usage").field(n).finish(),
            Self::State(State::Opening(_)) => f.write_str("Opening"),
            Self::State(s) => s.fmt(f),
            Self::Delta(_) => f.write_str("Delta"),
            Self::Reply(_) => f.write_str("Reply"),
            Self::Conversation(_) => f.write_str("Conversation"),
            Self::Blocked { .. } => f.write_str("Blocked"),
            Self::Finished => f.write_str("Finished"),
            Self::Cancelled => f.write_str("Cancelled"),
            Self::NotKept => f.write_str("NotKept"),
        }
    }
}
impl Event {
    fn terminal(&self) -> bool {
        matches!(self, Self::Finished | Self::Cancelled | Self::Failed(_))
    }
}

/// 作業スレッドで依頼を実行する側。
pub trait Provider: Send + Sync {
    /// 途中の文字を送った後も、完成時には必ず全文を Reply で送る。
    /// 終了は戻り値で伝え、取りやめに気づいたら速やかに戻る。
    fn run(&self, request: &Request, link: &Link) -> Result<(), Failure>;
}

#[derive(Default)]
struct Progress {
    // 最初の決定だけを採用する。None は実行済み、Some は取りやめた時刻。
    decision: OnceLock<Option<Instant>>,
    kept: AtomicBool,
    created: AtomicBool,
}

impl Progress {
    fn cancelled(&self) -> bool {
        matches!(self.decision.get(), Some(Some(_)))
    }

    fn expired(&self) -> bool {
        self.decision
            .get()
            .copied()
            .flatten()
            .is_some_and(|at| at.elapsed() >= Duration::from_millis(2900))
    }
}

/// 実行中の知らせと取りやめを受け渡す。
pub struct Link {
    tx: Sender<Event>,
    progress: Arc<Progress>,
}

impl Link {
    /// 途中経過を送る。終了と保存失敗の通知は共通側が行う。
    pub fn send(&self, mut event: Event) {
        if let Event::State(State::Opening(host)) = &mut event {
            let authority = host
                .split_once("://")
                .map_or(host.as_str(), |(_, rest)| rest)
                .split(['/', '?', '#'])
                .next()
                .unwrap_or_default();
            let name = authority.rsplit('@').next().unwrap_or_default();
            *host = name.split_once(']').map_or_else(
                || name.split(':').next().unwrap_or_default().to_owned(),
                |(ip, _)| format!("{ip}]"),
            );
            if let Some((end, _)) = host.char_indices().nth(55) {
                host.truncate(end)
            }
        }
        if !event.terminal() && event != Event::NotKept && !self.cancelled() {
            let _ = self.tx.send(event);
        }
    }

    /// 取りやめが求められたかを返す。
    pub fn cancelled(&self) -> bool {
        self.progress.cancelled()
    }
}

/// 一つの作品に結び付いた実行。手放すと取りやめる。
pub struct Turn {
    work: String,
    keep: Option<PathBuf>,
    rx: Receiver<Event>,
    progress: Arc<Progress>,
    done: bool,
}

impl Turn {
    /// 依頼元の作品の番号を返す。
    pub fn work(&self) -> &str {
        &self.work
    }

    /// 届いた知らせを一つ、待たずに取り出す。
    pub fn poll(&mut self) -> Option<Event> {
        if self.done {
            return None;
        }
        let event = if self.progress.expired() {
            Event::Cancelled
        } else {
            match self.rx.try_recv() {
                Ok(e) => e,
                Err(mpsc::TryRecvError::Empty) => return None,
                Err(_) if self.progress.cancelled() => Event::Cancelled,
                Err(_) => Event::Failed(Failure::Interrupted),
            }
        };
        self.done = event.terminal();
        Some(event)
    }

    /// 実行中なら取りやめを求める。
    pub fn cancel(&self) {
        let _ = self.progress.decision.set(Some(Instant::now()));
    }

    /// 控えのファイル。まだ作っていない時と、作れなかった時は None。
    /// 知らせが一つでも届いた後は、作れたかどうかが決まっている。
    pub fn file(&self) -> Option<&Path> {
        self.keep
            .as_deref()
            .filter(|_| self.progress.created.load(Ordering::Acquire))
    }

    /// 返事の全部または一部がファイルに残ったかを返す。
    pub fn kept(&self) -> bool {
        self.progress.kept.load(Ordering::Acquire)
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        self.cancel();
    }
}

/// 作業スレッドで実行を始め、すぐに戻る。
pub fn start(provider: Arc<dyn Provider>, request: Request) -> Turn {
    launch(provider, request, kept::create)
}

fn launch(provider: Arc<dyn Provider>, request: Request, open: kept::Open) -> Turn {
    let (out, rx) = mpsc::channel();
    let progress = Arc::new(Progress::default());
    let turn = Turn {
        work: request.work.clone(),
        keep: request.keep.clone(),
        rx,
        progress: progress.clone(),
        done: false,
    };
    let _ = thread::Builder::new().spawn(move || {
        if request.note.as_ref().is_some_and(|n| n.len() > 1024) {
            let _ = out.send(Event::Failed(Failure::Settings));
            return;
        }
        let mut log = kept::Log::new(&request, open, &out, &progress);
        let json = request.schema.is_some();
        let (tx, input) = mpsc::channel();
        let link = Link {
            tx,
            progress: progress.clone(),
        };
        let worker = thread::Builder::new().spawn(move || {
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                if link.cancelled() {
                    return Ok(());
                }
                provider.run(&request, &link)
            }))
            .unwrap_or(Err(Failure::Interrupted));
            let end = if link.progress.decision.set(None).is_err() {
                Event::Cancelled
            } else {
                result.map_or_else(Event::Failed, |()| Event::Finished)
            };
            let _ = link.tx.send(end);
        });
        let end = if worker.is_err() {
            if progress.decision.set(None).is_err() {
                Event::Cancelled
            } else {
                Event::Failed(Failure::Interrupted)
            }
        } else {
            relay(input, &out, &progress, &mut log, json)
        };
        log.record(&end, Instant::now());
        drop(log);
        let _ = out.send(end);
    });
    turn
}

fn relay(
    input: Receiver<Event>,
    out: &Sender<Event>,
    progress: &Progress,
    log: &mut kept::Log<'_>,
    json: bool,
) -> Event {
    let mut replied = false;
    let mut invalid = false;
    loop {
        if progress.expired() {
            return Event::Cancelled;
        }
        log.tick(Instant::now());
        let event = match input.recv_timeout(Duration::from_millis(25)) {
            Ok(e) => e,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(_) if progress.cancelled() => return Event::Cancelled,
            Err(_) => return Event::Failed(Failure::Interrupted),
        };
        if event.terminal() {
            return if event == Event::Finished && (!replied || invalid) {
                Event::Failed(Failure::InvalidReply)
            } else {
                event
            };
        }
        if let Event::Reply(text) = &event {
            replied = true;
            // 途中の一言は形が違ってよい。最後の返事だけを見る。
            invalid = json && serde_json::from_str::<Value>(text).is_err();
        }
        log.record(&event, Instant::now());
        let _ = out.send(event);
    }
}

/// 試験用の実行役。開始からの経過時間順に知らせを並べる。
#[derive(Default)]
pub struct Script(pub Vec<(Duration, Event)>);

impl Provider for Script {
    fn run(&self, _: &Request, link: &Link) -> Result<(), Failure> {
        let start = Instant::now();
        for (at, event) in &self.0 {
            while let Some(left) = at.checked_sub(start.elapsed()) {
                if link.cancelled() {
                    return Ok(());
                }
                thread::sleep(left.min(Duration::from_millis(10)));
            }
            if link.cancelled() {
                break;
            }
            match event {
                Event::Failed(reason) => return Err(*reason),
                Event::Cancelled => {
                    let _ = link.progress.decision.set(Some(Instant::now()));
                    break;
                }
                Event::Finished => break,
                _ => link.send(event.clone()),
            }
        }
        Ok(())
    }
}

//! 作品から独立した参考資料。
use std::{
    fmt,
    str::FromStr,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
};

#[cfg(feature = "assist")]
pub mod ask;
pub mod browser;
#[cfg(feature = "find")]
pub mod find;
pub mod keep;
pub mod link;
#[cfg(feature = "assist")]
pub mod many;
mod net;
pub mod own;
pub mod page;
pub mod web;
pub mod wide;
pub mod words;
pub use keep::{Body, Kept, keep, keep_with};
pub use net::picture;
pub use own::{Hit, Own};
#[cfg(test)]
mod tests;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Medium {
    Song,
    Video,
    Picture,
    Comic,
    Page,
    Audio,
}
impl Medium {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Song => "song",
            Self::Video => "video",
            Self::Picture => "picture",
            Self::Comic => "comic",
            Self::Page => "page",
            Self::Audio => "audio",
        }
    }
}
impl fmt::Display for Medium {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}
impl FromStr for Medium {
    type Err = ();
    fn from_str(s: &str) -> Result<Self, ()> {
        [
            Self::Song,
            Self::Video,
            Self::Picture,
            Self::Comic,
            Self::Page,
            Self::Audio,
        ]
        .into_iter()
        .find(|m| m.as_str() == s)
        .ok_or(())
    }
}

#[derive(Clone, Default, PartialEq)]
pub struct Reference {
    pub url: Option<String>,
    pub medium: Option<Medium>,
    pub title: Option<String>,
    pub author: Option<String>,
    pub site: Option<String>,
    /// 一覧に出す小さな絵の番地。
    pub cover: Option<String>,
    /// 絵そのものの番地。分かる時だけ。残す時と大きく見る時に先に読み、読めなければ `cover` を使う。棚の情報には書かない。
    pub picture: Option<String>,
    pub length: Option<f64>,
    pub moments: Vec<Moment>,
    pub found: Option<Found>,
    pub memo: Option<String>,
    pub tags: Vec<String>,
}
#[derive(Clone, Default, PartialEq)]
pub struct Moment {
    pub at: f64,
    pub end: Option<f64>,
    pub words: Option<String>,
}
#[derive(Clone, Default, PartialEq)]
pub struct Found {
    pub words: Option<String>,
    pub near: Option<String>,
}
/// まだ残していない一件。見つけた所のサイトの情報と、残す時に渡す中身。
#[derive(Clone)]
pub struct Candidate {
    pub link: link::Link,
    pub reference: Reference,
}

// ログに資料の中身を出さない。
macro_rules! private_debug {
    ($($t:ty),+) => {
        $(impl fmt::Debug for $t {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.debug_struct(stringify!($t)).finish_non_exhaustive()
            }
        })+
    };
}
private_debug!(Reference, Moment, Found, Candidate, link::Link);

pub enum Step<T> {
    Item(T),
    Waiting,
    Done,
}
pub struct Job<T> {
    rx: mpsc::Receiver<T>,
    stop: Arc<AtomicBool>,
}
pub struct Out<T> {
    tx: mpsc::Sender<T>,
    stop: Arc<AtomicBool>,
}
impl<T> Out<T> {
    pub fn cancelled(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }
    pub fn send(&self, item: T) -> bool {
        !self.cancelled() && self.tx.send(item).is_ok()
    }
}
impl<T> Job<T> {
    pub fn start(work: impl FnOnce(Out<T>) + Send + 'static) -> Self
    where
        T: Send + 'static,
    {
        let (tx, rx) = mpsc::channel();
        let stop = Arc::new(AtomicBool::new(false));
        let out = Out {
            tx,
            stop: stop.clone(),
        };
        std::thread::spawn(move || work(out));
        Self { rx, stop }
    }
    pub fn cancel(&self) {
        self.stop.store(true, Ordering::Relaxed)
    }
    pub fn poll(&mut self) -> Step<T> {
        if self.stop.load(Ordering::Relaxed) {
            return Step::Done;
        }
        match self.rx.try_recv() {
            Ok(item) => Step::Item(item),
            Err(mpsc::TryRecvError::Empty) => Step::Waiting,
            Err(mpsc::TryRecvError::Disconnected) => Step::Done,
        }
    }
}
impl<T> Drop for Job<T> {
    fn drop(&mut self) {
        self.cancel()
    }
}

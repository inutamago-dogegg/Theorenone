use super::*;
use std::sync::mpsc;
use std::time::{Duration, Instant};
type Make = Box<dyn FnOnce() -> Result<Files> + Send>;
type Reply = mpsc::Sender<Result<()>>;

enum Job {
    Once(Box<dyn FnOnce(&mut Store) + Send>),
    Latest(Make, Reply),
}

fn copy_error(error: &Error) -> Error {
    use Error::*;
    let copy_io = |e: &io::Error| {
        e.raw_os_error().map_or_else(
            || io::Error::new(e.kind(), e.to_string()),
            io::Error::from_raw_os_error,
        )
    };
    match error {
        RequestMismatch => RequestMismatch,
        RequestTooLarge => RequestTooLarge,
        RequestExpired => RequestExpired,
        Stale { current, changed } => Stale {
            current: current.clone(),
            changed: changed.clone(),
        },
        Changed(n) => Changed(n.clone()),
        Invalid(n) => Invalid(n.clone()),
        Unknown(n) => Unknown(n.clone()),
        Link(p) => Link(p.clone()),
        Busy(p, e) => Busy(p.clone(), copy_io(e)),
        Missing(p, e) => Missing(p.clone(), copy_io(e)),
        Corrupt(n) => Corrupt(n.clone()),
        Newer(n) => Newer(n.clone()),
        Full(p, e) => Full(p.clone(), copy_io(e)),
        Denied(p, e) => Denied(p.clone(), copy_io(e)),
        Io(p, e) => Io(p.clone(), copy_io(e)),
        Stopped => Stopped,
    }
}

const LOCK_LIMIT: Duration = Duration::from_secs(10);
const FIRST_DELAY: Duration = Duration::from_millis(50);
const MAX_DELAY: Duration = Duration::from_millis(500);

#[derive(Default)]
struct Group {
    saves: Vec<(Make, Reply)>,
    replies: Vec<Reply>,
    failed: Vec<(Reply, Error)>,
}

impl Group {
    fn newest(&mut self) -> Option<Files> {
        let saves = &mut self.saves;
        while let Some((make, tx)) = saves.pop() {
            match make() {
                Ok(files) => {
                    self.replies.extend(saves.drain(..).map(|(_, tx)| tx));
                    self.replies.push(tx);
                    return Some(files);
                }
                Err(e) => self.failed.push((tx, e)),
            }
        }
        None
    }

    fn save(
        &mut self,
        store: &mut Store,
        rx: &mpsc::Receiver<Job>,
        pending: &mut Option<Job>,
    ) -> Result<()> {
        let Some(mut files) = self.newest() else {
            return Ok(());
        };
        let deadline = Instant::now() + LOCK_LIMIT;
        let mut delay = FIRST_DELAY;
        let mut receiving = pending.is_none();
        loop {
            let busy = match store.acquire_with_retries(0) {
                Ok(lock) => return store.save_locked(lock, files),
                Err(Error::Busy(path, e)) if e.kind() == io::ErrorKind::WouldBlock => {
                    Error::Busy(path, e)
                }
                Err(e) => return Err(e),
            };
            let retry = (Instant::now() + delay).min(deadline);
            delay = (delay * 2).min(MAX_DELAY);
            while let Some(left) = retry.checked_duration_since(Instant::now()) {
                if !receiving {
                    thread::sleep(left);
                    break;
                }
                match rx.recv_timeout(left) {
                    Ok(Job::Latest(make, tx)) => self.saves.push((make, tx)),
                    Ok(job @ Job::Once(_)) => {
                        *pending = Some(job);
                        receiving = false;
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => receiving = false,
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                }
            }
            if Instant::now() >= deadline {
                return Err(busy);
            }
            if let Some(newer) = self.newest() {
                files = newer;
            }
            if Instant::now() >= deadline {
                return Err(busy);
            }
        }
    }

    fn finish(mut self, result: Result<()>) {
        let last = self.replies.pop();
        for tx in self
            .replies
            .into_iter()
            .chain(self.saves.into_iter().map(|(_, tx)| tx))
        {
            let _ = tx.send(result.as_ref().map(|_| ()).map_err(copy_error));
        }
        if let Some(tx) = last {
            let _ = tx.send(result);
        }
        for (tx, e) in self.failed.into_iter().rev() {
            let _ = tx.send(Err(e));
        }
    }
}

fn run_jobs(store: &mut Store, rx: mpsc::Receiver<Job>) {
    let mut pending = None;
    let mut count = 0;
    while let Some(job) = pending.take().or_else(|| rx.recv().ok()) {
        count += 1;
        match job {
            Job::Once(run) => run(store),
            Job::Latest(make, tx) => {
                let mut group = Group::default();
                group.saves.push((make, tx));
                for next in rx.try_iter() {
                    match next {
                        Job::Latest(make, tx) => group.saves.push((make, tx)),
                        Job::Once(_) => {
                            pending = Some(next);
                            break;
                        }
                    }
                }
                let result = group.save(store, &rx, &mut pending);
                count += group.replies.len() + group.failed.len() + group.saves.len() - 1;
                group.finish(result);
            }
        }
        if store.notify && count < MAX_BATCH {
            pending = pending.or_else(|| rx.try_recv().ok());
            if pending.is_some() {
                continue;
            }
        }
        store.flush_hook();
        count = 0;
    }
}
/// 作品の保存を順に処理するスレッド。
pub struct Writer(mpsc::Sender<Job>, thread::JoinHandle<Result<()>>);
// 短い連続保存をまとめつつ、読み取りだけが続いても32件ごとに通知の機会を作る。
const MAX_BATCH: usize = 32;
/// 一度だけ受け取れる仕事の結果。
#[must_use]
pub struct Receipt<T = ()>(mpsc::Receiver<Result<T>>);
impl<T> Receipt<T> {
    /// 処理の終了を待つ。
    pub fn wait(self) -> Result<T> {
        self.0.recv().map_err(|_| Error::Stopped)?
    }
    /// 未完了なら None を返す。
    pub fn poll(&self) -> Result<Option<T>> {
        match self.0.try_recv() {
            Ok(r) => r.map(Some),
            Err(mpsc::TryRecvError::Empty) => Ok(None),
            Err(_) => Err(Error::Stopped),
        }
    }
}
impl Writer {
    /// 保存の受付を始める。
    pub fn start(mut store: Store) -> Result<Self> {
        let (tx, rx) = mpsc::channel::<Job>();
        store.queued = true;
        let handle = thread::Builder::new()
            .name("保存".into())
            .spawn(move || {
                run_jobs(&mut store, rx);
                #[cfg(feature = "history")]
                if let Some(history) = store.history.clone()
                    && let Err(e) = history.close(&store)
                {
                    store.warn(e);
                }
                store.take_warning().map_or(Ok(()), Err)
            })
            .at(Path::new(""))?;
        Ok(Self(tx, handle))
    }
    /// 受付を閉じて最後の通知まで待ち、未取得の警告があれば返す。
    pub fn close(self) -> Result<()> {
        drop(self.0);
        self.1.join().map_err(|_| Error::Stopped)?
    }
    /// 保存を予約する。
    pub fn save(&self, next: Files) -> Result<Receipt> {
        self.submit(move |s| s.save(next))
    }
    /// 打つたびの保存に使う。連続した未着手分は新しい順に作り、最初に作れた形だけを書く。
    /// 飛ばした分にも書き終えてから同じ結果を返す。作成に失敗した分はその失敗を返す。
    /// 作品のロック待ちでは、続けて届いた分もまとめて最初の試行から最長10秒間やり直す。
    pub fn save_latest(
        &self,
        make: impl FnOnce() -> Result<Files> + Send + 'static,
    ) -> Result<Receipt> {
        let (tx, rx) = mpsc::channel();
        self.0
            .send(Job::Latest(Box::new(make), tx))
            .map_err(|_| Error::Stopped)?;
        Ok(Receipt(rx))
    }
    /// 任意の仕事を保存と同じ列に入れる。
    pub fn submit<T: Send + 'static>(
        &self,
        job: impl FnOnce(&mut Store) -> Result<T> + Send + 'static,
    ) -> Result<Receipt<T>> {
        let (tx, rx) = mpsc::channel();
        self.0
            .send(Job::Once(Box::new(move |s| {
                let _ = tx.send(job(s));
            })))
            .map_err(|_| Error::Stopped)?;
        Ok(Receipt(rx))
    }
}

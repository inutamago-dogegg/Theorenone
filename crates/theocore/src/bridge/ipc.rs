use super::*;
use std::{
    io,
    path::PathBuf,
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};
#[cfg(unix)]
mod unix;
#[cfg(unix)]
use unix as os;
#[cfg(windows)]
mod win;
#[cfg(windows)]
use win as os;

pub(super) const LIMIT: usize = 4 * 1024 * 1024;
const WAIT: Duration = Duration::from_secs(5);
const POLL: Duration = Duration::from_millis(3);
/// 閉じるとき、送っている返事を待つ上限。
const CLOSE: Duration = Duration::from_secs(2);
fn key(path: &Path) -> Result<String> {
    let mut digest = Sha256::new();
    digest.update(os::user()?.as_bytes());
    digest.update([0]);
    digest.update(path.as_os_str().as_encoded_bytes());
    Ok(crate::state::hex(digest.finalize()))
}
fn canonical(path: &Path) -> Result<PathBuf> {
    let p = path.canonicalize().map_err(|e| {
        if e.kind() == io::ErrorKind::PermissionDenied {
            Error::Denied
        } else {
            Error::Missing
        }
    })?;
    if !p.is_dir() {
        return Err(Error::Missing);
    }
    Ok(p)
}
fn transfer(s: &mut os::Stream, mut bytes: &mut [u8], end: Instant, write: bool) -> Result<()> {
    while !bytes.is_empty() {
        if Instant::now() >= end {
            return Err(Error::Timeout);
        }
        let n = os::transfer(s, bytes, end, write)?;
        if n == 0 {
            return Err(Error::Disconnected);
        }
        bytes = &mut bytes[n..];
    }
    Ok(())
}
fn send(s: &mut os::Stream, v: &impl Serialize) -> Result<()> {
    let mut data = serde_json::to_vec(v).map_err(|_| Error::invalid("json"))?;
    if data.len() > LIMIT {
        return Err(Error::invalid("length"));
    }
    let end = Instant::now() + WAIT;
    transfer(s, &mut (data.len() as u32).to_le_bytes(), end, true)?;
    transfer(s, &mut data, end, true)
}
fn receive<V: serde::de::DeserializeOwned>(s: &mut os::Stream, wait: Duration) -> Result<V> {
    let end = Instant::now()
        .checked_add(wait)
        .ok_or(Error::invalid("timeout"))?;
    let mut size = [0; 4];
    transfer(s, &mut size, end, false)?;
    let n = u32::from_le_bytes(size) as usize;
    if n > LIMIT {
        return Err(Error::invalid("length"));
    }
    let mut data = vec![0; n];
    transfer(s, &mut data, end.min(Instant::now() + WAIT), false)?;
    serde_json::from_slice(&data).map_err(|_| Error::invalid("json"))
}
#[derive(Default)]
struct Activity {
    running: Option<String>,
    waiting: Vec<(String, Instant)>,
}
impl Activity {
    fn status(&self, r: &Request) -> Option<Value> {
        let Request::Status { request, .. } = r else {
            return None;
        };
        if self.running.as_ref() == Some(request) {
            return Some(json!({"status":"running"}));
        }
        let now = Instant::now();
        self.waiting
            .iter()
            .any(|(id, end)| id == request && now < *end)
            .then(|| json!({"status":"waiting"}))
    }
    fn remove(&mut self, id: &str, end: Instant) {
        if let Some(i) = self.waiting.iter().position(|(k, t)| k == id && *t == end) {
            self.waiting.swap_remove(i);
        }
    }
}
type Active = Arc<Mutex<Activity>>;
type Wake = Arc<dyn Fn() + Send + Sync>;

fn timeout<T: Tool>(r: &Request) -> Duration {
    let ops = T::operations();
    let duration = |c: &Call| {
        ops.iter()
            .find(|o| o.name == c.name)
            .and_then(|o| o.timeout)
            .unwrap_or(WAIT)
    };
    match r {
        Request::Read { call } => duration(call),
        Request::Change { calls, .. } => calls.iter().map(duration).max().unwrap_or(WAIT),
        Request::Status { .. } => WAIT,
    }
}
struct Job {
    start: Arc<Mutex<Option<mpsc::Sender<Result<Duration>>>>>,
    request: Request,
    reply: mpsc::Sender<Result<Value>>,
    until: Instant,
}
fn serve(
    s: &mut os::Stream,
    tx: mpsc::SyncSender<Job>,
    active: Active,
    wake: Wake,
) -> Result<Value> {
    let request = receive(s, WAIT)?;
    let mut activity = active.lock().unwrap();
    if let Some(status) = activity.status(&request) {
        return Ok(status);
    }
    let expired = match &request {
        Request::Change { request, .. } => Error::Pending {
            request: request.clone(),
        },
        _ => Error::Timeout,
    };
    let (tx_start, ready) = mpsc::channel();
    let start = Arc::new(Mutex::new(Some(tx_start)));
    let until = Instant::now() + WAIT;
    let (reply, rx) = mpsc::channel();
    tx.try_send(Job {
        request,
        reply,
        start: start.clone(),
        until,
    })
    .map_err(|_| Error::Busy)?;
    if let Error::Pending { request } = &expired {
        activity.waiting.push((request.clone(), until));
    }
    drop(activity);
    wake();
    // 期限と開始が重なったら、送信権を先に取った側の判定を使う。
    let wait = match ready.recv_timeout(until.saturating_duration_since(Instant::now())) {
        Ok(wait) => wait?,
        Err(_) => {
            if start.lock().unwrap().take().is_some() {
                if let Error::Pending { request } = &expired {
                    active.lock().unwrap().remove(request, until);
                }
                return Err(Error::Timeout);
            }
            ready.recv().map_err(|_| Error::Timeout)??
        }
    };
    rx.recv_timeout(wait).map_err(|e| match e {
        mpsc::RecvTimeoutError::Timeout => expired,
        mpsc::RecvTimeoutError::Disconnected => Error::Disconnected,
    })?
}
/// 作品を開く間だけ保持する窓口。編集状態を閉じてから破棄する。
pub struct Owner {
    rx: mpsc::Receiver<Job>,
    active: Active,
    stop: Arc<os::Stop>,
    listener: Option<thread::JoinHandle<()>>,
}
impl Owner {
    /// 所有者がいれば指定時間まで待つ。取得するまで作品を開かない。
    pub fn acquire(work: &Path, wait: Duration) -> Result<Self> {
        Self::acquire_with_wake(work, wait, || {})
    }
    /// 依頼を入れるたび通信スレッドから通知する。通知は画面を起こしてすぐ戻ること。
    pub fn acquire_with_wake(
        work: &Path,
        wait: Duration,
        wake: impl Fn() + Send + Sync + 'static,
    ) -> Result<Self> {
        let wake: Wake = Arc::new(wake);
        let name = key(&canonical(work)?)?;
        let start = Instant::now();
        let mut socket = loop {
            match os::Listener::bind(&name) {
                Err(Error::Busy) if start.elapsed() < wait => thread::sleep(POLL),
                other => break other?,
            }
        };
        let (tx, rx) = mpsc::sync_channel(32);
        let active = Active::default();
        let stop = Arc::new(os::Stop::new()?);
        let flag = stop.clone();
        let current = active.clone();
        let listener = thread::Builder::new()
            .spawn(move || {
                let mut workers = Vec::<thread::JoinHandle<()>>::new();
                let mut work = |mut stream: os::Stream| {
                    workers.retain(|w| !w.is_finished());
                    if workers.len() >= 32 {
                        return;
                    }
                    let wake = wake.clone();
                    let sender = tx.clone();
                    let running = current.clone();
                    if let Ok(w) = thread::Builder::new().spawn(move || {
                        let result = serve(&mut stream, sender, running, wake);
                        if let Err(e) = send(&mut stream, &result)
                            && matches!(e, Error::Invalid { .. })
                        {
                            let _ = send(&mut stream, &Result::<Value>::Err(e));
                        }
                        // Windows では最後のハンドルを閉じる前に相手の読み取りを待つ。
                        #[cfg(windows)]
                        let _ = transfer(&mut stream, &mut [0], Instant::now() + WAIT, false);
                    }) {
                        workers.push(w)
                    }
                };
                while let Some(stream) = socket.accept(&flag) {
                    work(stream);
                }
                // 閉じる直前につながった相手にも、始めていないことを返す。
                socket.last().into_iter().for_each(&mut work);
                drop(tx);
                let end = Instant::now() + CLOSE;
                while Instant::now() < end && workers.iter().any(|w| !w.is_finished()) {
                    thread::sleep(POLL);
                }
            })
            .map_err(|_| Error::Busy)?;
        Ok(Self {
            rx,
            active,
            stop,
            listener: Some(listener),
        })
    }
    fn run<T: Tool>(&self, tool: &mut T, r: &Request) -> Result<Value> {
        let result = execute(tool, r);
        let mut activity = self.active.lock().unwrap();
        activity.running = None;
        // 記録を読んでいる間に届いた変更も照会に含める。
        if matches!(&result, Ok(v) if v["status"] == "not_applied" || v["status"] == "unknown")
            && let Some(status) = activity.status(r)
        {
            return Ok(status);
        }
        result
    }
    /// 呼び出したスレッドで待ち行列の先頭を一件処理する。
    pub fn poll<T: Tool>(&self, tool: &mut T, wait: Duration) -> bool {
        let Ok(job) = self.rx.recv_timeout(wait) else {
            return false;
        };
        let wait = timeout::<T>(&job.request);
        let Some(tx) = job.start.lock().unwrap().take() else {
            return true;
        };
        let mut activity = self.active.lock().unwrap();
        if let Request::Change { request, .. } = &job.request {
            activity.remove(request, job.until);
        }
        if Instant::now() < job.until && tx.send(Ok(wait)).is_ok() {
            if let Request::Change { request, .. } = &job.request {
                activity.running = Some(request.clone());
            }
            drop(activity);
            let _ = job.reply.send(self.run(tool, &job.request));
        }
        true
    }
}
impl Drop for Owner {
    fn drop(&mut self) {
        self.stop.signal();
        if let Some(handle) = self.listener.take() {
            while !handle.is_finished() {
                match self.rx.recv_timeout(POLL) {
                    Ok(job) => {
                        if let Some(tx) = job.start.lock().unwrap().take() {
                            if let Request::Change { request, .. } = &job.request {
                                self.active.lock().unwrap().remove(request, job.until);
                            }
                            let _ = tx.send(Err(Error::Busy));
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
            let _ = handle.join();
        }
    }
}
/// 所有者へ転送し、不在時は APP_ONLY が偽のときだけ作品を開く。始めていないと返ったときだけ、つなぎ直す。
pub fn route<T: Tool>(work: &Path, r: &Request) -> Result<Value> {
    let path = canonical(work)?;
    let name = key(&path)?;
    let start = Instant::now();
    loop {
        match os::connect(&name) {
            Ok(mut stream) => {
                let wait = timeout::<T>(r)
                    .checked_add(WAIT * 2)
                    .ok_or(Error::invalid("timeout"))?;
                Instant::now()
                    .checked_add(wait)
                    .ok_or(Error::invalid("timeout"))?;
                send(&mut stream, r)?;
                // 結果の通信が途切れた場合、変更が未開始とは断定できない。
                let result = receive(&mut stream, wait).map_err(|e| match (r, e) {
                    (Request::Change { request, .. }, Error::Disconnected | Error::Timeout)
                        if T::APP_ONLY =>
                    {
                        Error::Pending {
                            request: request.clone(),
                        }
                    }
                    (Request::Change { .. }, Error::Timeout) => Error::Disconnected,
                    (_, e) => e,
                })?;
                #[cfg(windows)]
                let _ = transfer(&mut stream, &mut [1], Instant::now() + WAIT, true);
                if matches!(result, Err(Error::Busy)) && start.elapsed() < WAIT {
                    drop(stream);
                    thread::sleep(POLL);
                    continue;
                }
                return result;
            }
            Err(Error::AppRequired | Error::Busy) if !T::APP_ONLY => {}
            Err(Error::Busy) if start.elapsed() < WAIT => {
                thread::sleep(POLL);
                continue;
            }
            Err(e) => return Err(e),
        }
        match Owner::acquire(&path, Duration::ZERO) {
            Ok(owner) => {
                let mut tool = T::open(&path)?;
                // ほかの依頼は始めずに返す。引き受けると、自分の返事が相手の長い処理を待つ。
                if let Request::Change { request, .. } = r {
                    owner.active.lock().unwrap().running = Some(request.clone());
                }
                return owner.run(&mut tool, r);
            }
            Err(Error::Busy) if start.elapsed() < WAIT => thread::sleep(POLL),
            Err(e) => return Err(e),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn now() -> u128 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    }
    #[test]
    fn duplicate_waiters() {
        let r = Request::Status {
            request: "x".into(),
            time: None,
        };
        let end = Instant::now() + WAIT;
        let mut a = Activity {
            waiting: vec![("x".into(), end); 2],
            running: None,
        };
        a.remove("x", end);
        assert_eq!(a.status(&r).unwrap()["status"], "waiting");
        a.remove("x", end);
        assert!(a.status(&r).is_none());
    }
    #[test]
    fn isolation() {
        let path =
            std::env::temp_dir().join(format!("bridge-isolation-{}-{}", std::process::id(), now()));
        std::fs::create_dir(&path).unwrap();
        let owner = Owner::acquire(&path, Duration::ZERO).unwrap();
        let name = key(&canonical(&path).unwrap()).unwrap();
        let connect = || {
            let start = Instant::now();
            loop {
                if let Ok(s) = os::connect(&name) {
                    break s;
                }
                assert!(start.elapsed() < WAIT);
                thread::sleep(POLL)
            }
        };
        let mut stalled = connect();
        transfer(&mut stalled, &mut [2], Instant::now() + WAIT, true).unwrap();
        let mut cut = connect();
        transfer(&mut cut, &mut [5, 0, 0, 0, 1], Instant::now() + WAIT, true).unwrap();
        drop(cut);
        for mut bytes in [vec![1, 0, 0, 0, b'{'], vec![255; 4]] {
            let mut stream = connect();
            transfer(&mut stream, &mut bytes, Instant::now() + WAIT, true).unwrap();
            let e: Result<Value> = receive(&mut stream, WAIT).unwrap();
            assert!(matches!(e, Err(Error::Invalid { .. })));
        }
        assert!(matches!(
            Owner::acquire(&path, Duration::ZERO),
            Err(Error::Busy)
        ));
        drop(stalled);
        drop(owner);
        std::fs::remove_dir(&path).unwrap();
    }

    #[test]
    fn closing_owner_answers_everyone() {
        let path =
            std::env::temp_dir().join(format!("bridge-closing-{}-{}", std::process::id(), now()));
        std::fs::create_dir(&path).unwrap();
        let name = key(&canonical(&path).unwrap()).unwrap();
        let request = Request::Status {
            request: "一".into(),
            time: None,
        };
        // 受け取り済みで未開始、受け取りの途中、つながっただけ。
        for case in 0..3 {
            let owner = Owner::acquire(&path, Duration::ZERO).unwrap();
            let start = Instant::now();
            let mut stream = loop {
                if let Ok(s) = os::connect(&name) {
                    break s;
                }
                assert!(start.elapsed() < WAIT);
                thread::sleep(POLL)
            };
            let mut data = serde_json::to_vec(&request).unwrap();
            let mut size = (data.len() as u32).to_le_bytes();
            let end = Instant::now() + WAIT;
            if case < 2 {
                transfer(&mut stream, &mut size, end, true).unwrap();
            }
            if case == 0 {
                transfer(&mut stream, &mut data, end, true).unwrap();
                thread::sleep(Duration::from_millis(100));
            }
            let closing = thread::spawn(move || drop(owner));
            if case > 0 {
                thread::sleep(Duration::from_millis(50));
                if case == 2 {
                    transfer(&mut stream, &mut size, end, true).unwrap();
                }
                transfer(&mut stream, &mut data, end, true).unwrap();
            }
            let reply: Result<Value> = receive(&mut stream, WAIT).unwrap();
            assert!(matches!(reply, Err(Error::Busy)), "{case} {reply:?}");
            #[cfg(windows)]
            let _ = transfer(&mut stream, &mut [1], Instant::now() + WAIT, true);
            drop(stream);
            closing.join().unwrap();
        }
        std::fs::remove_dir(&path).unwrap();
    }
}

//! Codex の起動と会話。
mod compat;
mod protocol;
mod settle;
mod talks;
#[cfg(test)]
mod tests;
mod tree;
use super::{Conversation, Event, Failure, Format, Image, Link, Provider, Request, State};
use protocol::*;
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};
use tree::Tree;
type Result<T> = std::result::Result<T, Failure>;
const STEP: Duration = Duration::from_millis(25);

/// 呼び出す側の名前、作業場所と、通常時・調査時の設定。
#[derive(Clone)]
pub struct Settings {
    pub client: String,
    pub directory: PathBuf,
    pub executable: Option<PathBuf>,
    pub instructions: [String; 2],
    pub model: Option<String>,
    pub effort: Option<String>,
    pub limits: [Duration; 2],
    /// 続きを頼むために残した会話の番号を控える場所。None なら控えず、会話は消えずに残る。
    pub talks: Option<PathBuf>,
}
impl Settings {
    /// 実行場所を探し、通常は3分、調査は20分を上限にする。
    pub fn new(client: String, directory: PathBuf) -> Self {
        Self {
            client,
            directory,
            executable: find(),
            instructions: Default::default(),
            model: None,
            effort: None,
            limits: [Duration::from_secs(180), Duration::from_secs(1200)],
            talks: talks::place(),
        }
    }
    fn validate(&self, r: &Request) -> Result<&Path> {
        if !self.directory.is_absolute()
            || compat::server_name(&json!({"name":self.client})).is_none()
            || [&self.model, &self.effort].into_iter().flatten().any(|v| {
                v.is_empty()
                    || v.starts_with('-')
                    || v.chars()
                        .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '"' | '\''))
            })
            || matches!(&r.conversation,Conversation::Resume(id) if !uuid(id))
        {
            return Err(Failure::Settings);
        }
        let bin = self.executable.as_deref().ok_or(Failure::Missing)?;
        if !bin.is_absolute() {
            return Err(Failure::Settings);
        }
        if !bin.is_file() {
            return Err(Failure::Missing);
        }
        Ok(bin)
    }
}
/// 環境変数と標準のインストール先から絶対パスを探す。
pub fn find() -> Option<PathBuf> {
    if let Some(path) = env::var_os("CODEX_EXE") {
        let path = PathBuf::from(path);
        if path.is_absolute() && path.is_file() {
            return Some(path);
        }
    }
    let mut dirs: Vec<_> = env::split_paths(&env::var_os("PATH").unwrap_or_default()).collect();
    if let Some(home) = env::home_dir() {
        for dir in [
            ".local/bin",
            ".npm-global/bin",
            "AppData/Local/Programs/OpenAI/Codex/bin",
            "AppData/Roaming/npm",
            "AppData/Local/Microsoft/WindowsApps",
        ] {
            dirs.push(home.join(dir))
        }
    }
    #[cfg(unix)]
    dirs.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/Applications/Codex.app/Contents/Resources",
        ]
        .map(PathBuf::from),
    );
    for dir in dirs.into_iter().filter(|d| d.is_absolute()) {
        let path = dir.join(if cfg!(windows) { "codex.exe" } else { "codex" });
        if path.is_file() {
            return Some(path);
        }
        #[cfg(windows)]
        for arch in ["x86_64", "aarch64"] {
            for prefix in [
                "",
                "node_modules/@openai/codex-win32-x64/",
                "node_modules/@openai/codex-win32-arm64/",
            ] {
                let bin=dir.join(format!("node_modules/@openai/codex/{prefix}vendor/{arch}-pc-windows-msvc/codex/codex.exe"));
                if bin.is_file() {
                    return Some(bin);
                }
            }
        }
    }
    None
}

fn uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| {
            if [8, 13, 18, 23].contains(&i) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

struct Wait<'a> {
    cancelled: &'a dyn Fn() -> bool,
    start: Instant,
    limit: Duration,
}
impl Wait<'_> {
    fn tick(&self) -> Result<Duration> {
        if (self.cancelled)() {
            return Err(Failure::Interrupted);
        }
        self.limit
            .checked_sub(self.start.elapsed())
            .map(|d| d.min(STEP))
            .ok_or(Failure::Timeout)
    }
}
struct Folder(PathBuf);
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
impl Folder {
    fn create(s: &Settings) -> Result<Self> {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let p = s.directory.join(format!(
            "{}-{}-{}-{}",
            s.client,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos(),
            NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        fs::create_dir(&p).map_err(|_| Failure::Storage)?;
        Ok(Self(p))
    }
}
struct Process {
    tree: Tree,
    rx: mpsc::Receiver<std::result::Result<String, Failure>>,
    input: Option<mpsc::Sender<String>>,
    error: Failure,
    gone: Option<Instant>,
}
impl Process {
    fn spawn(bin: &Path, args: &[String], cwd: &Path) -> Result<Self> {
        let mut tree = Tree::spawn(bin.as_os_str(), args, cwd).map_err(|e| {
            if e.kind() == std::io::ErrorKind::NotFound {
                Failure::Missing
            } else {
                Failure::Interrupted
            }
        })?;
        let mut stdin = tree.child.stdin.take().unwrap();
        let (input, writer) = mpsc::channel::<String>();
        thread::spawn(move || {
            for line in writer {
                if stdin
                    .write_all(line.as_bytes())
                    .and_then(|_| stdin.flush())
                    .is_err()
                {
                    break;
                }
            }
        });
        let (tx, rx) = mpsc::channel();
        let stdout = tree.child.stdout.take().unwrap();
        let stderr = tree.child.stderr.take().unwrap();
        let errors = tx.clone();
        thread::spawn(move || {
            for line in BufReader::new(stderr)
                .lines()
                .map_while(std::result::Result::ok)
            {
                let error = classify(&serde_json::from_str(&line).unwrap_or(Value::String(line)));
                if error != Failure::Interrupted && errors.send(Err(error)).is_err() {
                    break;
                }
            }
        });
        thread::spawn(move || {
            for line in BufReader::new(stdout)
                .lines()
                .map_while(std::result::Result::ok)
            {
                if tx.send(Ok(line)).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            tree,
            rx,
            input: Some(input),
            error: Failure::Interrupted,
            gone: None,
        })
    }
    fn write(&self, line: String) -> Result<()> {
        self.input
            .as_ref()
            .ok_or(self.error)?
            .send(line)
            .map_err(|_| self.error)
    }
    fn send(&self, msg: Value) -> Result<()> {
        self.write(format!("{msg}\n"))
    }
    fn line(&mut self, w: &Wait) -> Result<Option<String>> {
        loop {
            match self.rx.recv_timeout(w.tick()?) {
                Ok(Ok(line)) => return Ok(Some(line)),
                Ok(Err(e)) => self.error = e,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    // 本体が終わっても、子が出力を開いたままだと切断にならない。
                    if matches!(self.tree.child.try_wait(), Ok(Some(_))) {
                        let gone = *self.gone.get_or_insert_with(Instant::now);
                        if gone.elapsed() > Duration::from_millis(500) {
                            return Ok(None);
                        }
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(None),
            }
        }
    }
}
type Preparation = std::sync::OnceLock<Result<()>>;
#[derive(Default)]
struct Connections {
    generation: u64,
    settling: Vec<(bool, thread::JoinHandle<()>)>,
    preparing: [Option<Arc<Preparation>>; 2],
}

#[derive(Clone, Copy)]
enum Action<'a> {
    Check,
    Prepare,
    Request(&'a Link),
}

/// 同時実行中の依頼とは別に、待機中の一つだけを共有する。
#[derive(Clone)]
pub struct Codex {
    idle: Arc<Mutex<Option<Server>>>,
    connections: Arc<Mutex<Connections>>,
    cache: Arc<Mutex<Option<compat::Cached>>>,
    settings: Arc<Settings>,
    priority: bool,
    talks: Arc<Mutex<talks::Talks>>,
    latest_only: bool,
    #[cfg(test)]
    case: &'static str,
    #[cfg(test)]
    trace: Arc<Mutex<Vec<Value>>>,
}
impl Codex {
    /// 設定を固定して実行役を作る。
    pub fn new(settings: Settings) -> Self {
        Self {
            idle: Default::default(),
            connections: Default::default(),
            cache: Default::default(),
            settings: Arc::new(settings),
            priority: false,
            talks: Default::default(),
            latest_only: false,
            #[cfg(test)]
            case: tests::CASE.get(),
            #[cfg(test)]
            trace: Default::default(),
        }
    }
    /// 利用枠を多く使う代わりに速く答えさせる。使う人の設定は変えない。
    /// 指定できない版には送らず、モデルや契約に無い速さは Codex が普通の速さで動かす。
    pub fn priority(mut self) -> Self {
        self.priority = true;
        self
    }
    /// 待機中と取り消し後の片付け中のプロセスを終了する。
    /// 消していない会話は、次の起動でつないだ時に消す。
    pub fn shutdown(&self) {
        let (idle, jobs) = {
            let mut state = self.connections.lock().unwrap();
            state.generation = state.generation.wrapping_add(1);
            state.preparing = Default::default();
            (
                self.idle.lock().unwrap().take(),
                std::mem::take(&mut state.settling),
            )
        };
        self.talks_closed();
        if let Some(mut server) = idle {
            server.finish_deleting();
        }
        for (_, job) in jobs {
            let _ = job.join();
        }
    }
    /// 作品を送らず、起動、認証と道具の無効化を同期的に確認する。
    pub fn check(&self, cancelled: &dyn Fn() -> bool) -> std::result::Result<(), Failure> {
        self.execute(&Request::default(), Action::Check, cancelled)
    }
    /// 会話を始めずに接続と認証を済ませ、次の依頼に備える。
    pub fn prepare(
        &self,
        research: bool,
        cancelled: &dyn Fn() -> bool,
    ) -> std::result::Result<(), Failure> {
        self.execute(
            &Request {
                research,
                ..Default::default()
            },
            Action::Prepare,
            cancelled,
        )
    }
    fn execute(&self, r: &Request, action: Action, cancelled: &dyn Fn() -> bool) -> Result<()> {
        let index = r.research as usize;
        let generation = self.connections.lock().unwrap().generation;
        let w = Wait {
            cancelled,
            start: Instant::now(),
            limit: self.settings.limits[index],
        };
        let bin = self.settings.validate(r)?;
        if self.latest_only
            && let Conversation::Resume(id) = &r.conversation
            && !self.continues(id)
        {
            return Err(Failure::Settings);
        }
        w.tick()?;
        if let Action::Request(l) = action {
            l.send(Event::State(State::Connecting))
        }
        let mut preparation = None;
        let mut waiting = None;
        let idle = loop {
            w.tick()?;
            let pending = {
                let mut state = self.connections.lock().unwrap();
                if state.generation != generation || matches!(action, Action::Check) {
                    break None;
                }
                if let Some(pending) = &state.preparing[index] {
                    pending.clone()
                } else {
                    state.settling.retain(|(_, job)| !job.is_finished());
                    if state
                        .settling
                        .iter()
                        .any(|(research, _)| *research == r.research)
                        && self
                            .idle
                            .lock()
                            .unwrap()
                            .as_ref()
                            .is_none_or(|v| v.research != r.research)
                    {
                        let since = waiting.get_or_insert_with(Instant::now);
                        if let Some(left) = self
                            .patience(settle::REUSE_WAIT)
                            .checked_sub(since.elapsed())
                        {
                            drop(state);
                            #[cfg(test)]
                            self.trace.lock().unwrap().push(json!({"reuse_wait":true}));
                            thread::sleep(left.min(w.tick()?));
                            continue;
                        }
                    }
                    if matches!(action, Action::Prepare) {
                        preparation = Some(
                            state.preparing[index]
                                .insert(Arc::new(Preparation::new()))
                                .clone(),
                        );
                    }
                    break self.idle.lock().unwrap().take();
                }
            };
            while pending.get().is_none()
                && self.connections.lock().unwrap().generation == generation
            {
                thread::sleep(w.tick()?);
            }
            w.tick()?;
            if matches!(action, Action::Prepare)
                && let Some(result) = pending.get()
            {
                return *result;
            }
        };
        #[cfg(test)]
        if let Some(since) = waiting {
            self.trace
                .lock()
                .unwrap()
                .push(json!({"wait_ms":since.elapsed().as_millis()}));
        }
        let result = self.connect(bin, r, action, &w, generation, idle);
        if let Some(pending) = preparation {
            let mut state = self.connections.lock().unwrap();
            let _ = pending.set(result);
            if state.generation == generation {
                state.preparing[index] = None;
            }
        }
        result
    }

    fn connect(
        &self,
        bin: &Path,
        r: &Request,
        action: Action,
        w: &Wait,
        generation: u64,
        mut idle: Option<Server>,
    ) -> Result<()> {
        let s = &self.settings;
        let link = match action {
            Action::Request(l) => Some(l),
            _ => None,
        };
        let prepare = matches!(action, Action::Prepare);
        let mut fallback = false;
        loop {
            if let Some(v) = &mut idle
                && (v.research != r.research
                    || !matches!(v.process.tree.child.try_wait(), Ok(None)))
            {
                idle = None
            }
            let mut server = match idle.take() {
                Some(v) => v,
                None => {
                    let folder = Folder::create(s)?;
                    #[cfg(test)]
                    fs::write(folder.0.join("test-transport"), self.case).unwrap();
                    let plan = compat::negotiate(bin, &folder.0, self, r, w, fallback)
                        .inspect_err(|e| {
                            if matches!(e, Failure::Isolation { .. })
                                && let Some(l) = link
                            {
                                l.send(unknown())
                            }
                        })?;
                    w.tick()?;
                    if link.is_none() && !plan.server {
                        return Ok(());
                    }
                    let process = Process::spawn(bin, &plan.args, &folder.0)?;
                    #[cfg(test)]
                    self.trace
                        .lock()
                        .unwrap()
                        .push(json!({"mode":if plan.server{"app-server"}else{"exec"}}));
                    Server {
                        process,
                        folder,
                        plan,
                        research: r.research,
                        initialized: false,
                        cancelled_turns: Default::default(),
                        deletions: 0,
                        deleting: Default::default(),
                        refused: Default::default(),
                    }
                }
            };
            let ready = prepare && server.initialized;
            let mut session = Session::new(&mut server, w, link);
            let result = if ready {
                Ok(())
            } else {
                session.run(self, r, prepare)
            };
            if let Some(id) = session.talk.take() {
                self.talk_ended(&id)
            }
            if let Some(cleanup) = session.cleanup.take() {
                self.settle(server, generation, cleanup);
                return result;
            }
            if session.fallback && !fallback && !(w.cancelled)() {
                *self.cache.lock().unwrap() = None;
                fallback = true;
                continue;
            }
            if let Some(l) = link
                && let Err(Failure::Isolation { .. }) = result
            {
                l.send(session.blocked.take().unwrap_or_else(unknown));
            }
            if result.is_ok() && !matches!(action, Action::Check) && server.plan.server {
                if prepare {
                    w.tick()?;
                }
                self.sweep(&mut server);
                if !(w.cancelled)() {
                    let state = self.connections.lock().unwrap();
                    if state.generation == generation {
                        let previous = self.idle.lock().unwrap().replace(server);
                        drop(state);
                        drop(previous);
                    }
                }
            }
            return result;
        }
    }
}
impl Provider for Codex {
    fn run(&self, r: &Request, link: &Link) -> Result<()> {
        self.execute(r, Action::Request(link), &|| link.cancelled())
    }
}
struct Server {
    process: Process,
    folder: Folder,
    plan: compat::Plan,
    research: bool,
    initialized: bool,
    cancelled_turns: std::collections::HashSet<String>,
    deletions: u64,
    deleting: std::collections::HashMap<u64, PathBuf>,
    refused: std::collections::HashSet<PathBuf>,
}

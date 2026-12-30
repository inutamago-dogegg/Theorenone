use super::*;
use ask::{Past, Seeker};
use std::collections::HashMap;
use theocore::{
    assist::{self, Codex, Failure, Provider, Settings, State},
    references::find::{self, Find, Problem},
};

// Keep both handles so closing the window can interrupt preparation as well as a turn.
struct Pair([Codex; 2]);
impl Provider for Pair {
    fn run(&self, r: &assist::Request, l: &assist::Link) -> Result<(), Failure> {
        self.0[usize::from(r.research)].run(r, l)
    }
}
struct Disconnected;
impl Provider for Disconnected {
    fn run(&self, _: &assist::Request, _: &assist::Link) -> Result<(), Failure> {
        Err(Failure::Offline)
    }
}
struct Connection {
    seeker: Seeker,
    pair: Option<Arc<Pair>>,
}
impl Connection {
    fn new() -> Self {
        if offline() {
            return Self {
                seeker: Seeker::new(Arc::new(Disconnected), vec![]),
                pair: None,
            };
        }
        let mut settings = Settings::new(
            "theorenone".into(),
            std::path::absolute(env::temp_dir()).unwrap_or_default(),
        );
        settings.model = Some("gpt-6.2-sol".into());
        settings.effort = Some("low".into());
        let pair = Arc::new(Pair([
            // 会話を残すのは探す側だけ。開いている会話はほかの接続からは消せないので、消すのも探す側に任せる。
            Codex::new(Settings {
                talks: None,
                ..settings.clone()
            }),
            // 続けて絞るのは最後の会話だけ。前の会話は、次を始めた時と、開き直してつないだ時に消す。
            Codex::new(settings).priority().latest_only(),
        ]));
        for i in 0..2 {
            let clients = pair.clone();
            thread::spawn(move || {
                let _ = clients.0[i].prepare(i == 1, &|| false);
            });
        }
        Self {
            seeker: Seeker::new(pair.clone(), vec![]),
            pair: Some(pair),
        }
    }
}
impl Drop for Connection {
    fn drop(&mut self) {
        if let Some(pair) = &self.pair {
            for client in &pair.0 {
                client.shutdown()
            }
        }
    }
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
struct Record {
    find: u64,
    text: String,
    rows: Vec<Value>,
    #[serde(default)]
    conversation: Option<String>,
    #[serde(default)]
    words: Vec<String>,
    #[serde(default)]
    shown: HashMap<String, String>,
    /// AIが選んだ、頼みに合う物。
    #[serde(default)]
    fit: Vec<Value>,
}
impl Record {
    fn past(&self) -> Past {
        Past {
            conversation: self.conversation.clone(),
            words: self.words.clone(),
            shown: self.shown.clone(),
        }
    }
    fn visible(&self, host: &str) -> Value {
        // 合う物を先に出す。
        let mut rows = self.fit.clone();
        // 同じく合う曲なら、中で鳴らして時刻まで残せる所の物が先。画面の並べ方と同じ。
        rows.sort_by_key(|v| {
            let site = link::read(string(&v["url"])).map(|l| l.site);
            v["medium"] == "song"
                && !site.is_ok_and(|s| {
                    ["youtube", "vimeo", "soundcloud", "spotify", "nicovideo"].contains(&s.as_str())
                })
        });
        rows.extend(
            self.rows
                .iter()
                .filter(|r| !self.fit.iter().any(|f| f["url"] == r["url"]))
                .cloned(),
        );
        for r in &mut rows {
            if let Ok(l) = link::read(string(&r["url"]))
                && l.site == "youtube"
                && !string(&r["embed"]).is_empty()
            {
                r["embed"] = json!(embed(&l, host))
            }
        }
        json!({"find":self.find,"text":self.text,"rows":rows})
    }
}
fn load(path: &Path) -> Vec<Record> {
    let Ok(bytes) = fs::read(path) else {
        return vec![];
    };
    match serde_json::from_slice::<Vec<Record>>(&bytes) {
        Ok(mut list) if list.iter().all(|r| r.rows.iter().all(Value::is_object)) => {
            list.truncate(50);
            list
        }
        _ => {
            let _ = fs::rename(
                path,
                path.with_extension(format!("broken-{}", uuid::Uuid::new_v4())),
            );
            vec![]
        }
    }
}
fn save(path: &Path, records: &[Record]) {
    let Some(dir) = path.parent() else { return };
    if fs::create_dir_all(dir).is_err() {
        return;
    }
    let old = fs::read(path).ok();
    if old
        .as_ref()
        .is_some_and(|b| serde_json::from_slice::<Vec<Record>>(b).is_err())
    {
        return;
    }
    if let Ok(bytes) = serde_json::to_vec(records) {
        let _ = theocore::history::replace_file(path, old.as_deref(), &bytes);
    }
}
/// 「似た物」を押した行から、探す元の一件を作る。
fn like(row: &Value) -> ask::Like {
    let field = |key: &str| string(&row[key]).to_owned();
    let id = field("id");
    let memo = (!id.is_empty())
        .then(|| shelf().ok()?.inspect(&id).ok())
        .flatten()
        .map(|(v, _)| string(&v["memo"]).to_owned());
    let (cover, url) = (field("cover"), field("url"));
    // 手元だけにある絵は送らない。
    let picture = (row["medium"] == "picture" && !url.is_empty() && !offline()).then(|| {
        Arc::new(move || {
            if cover.starts_with("https://") {
                let (_, bytes) =
                    references::picture(&cover, Some(&url), 8 * 1024 * 1024, &|| false).ok()?;
                return find::sample(&bytes);
            }
            let mut bytes = Vec::new();
            shelf()
                .ok()?
                .source(&id)
                .ok()?
                .take(45 * 1024 * 1024)
                .read_to_end(&mut bytes)
                .ok()?;
            find::sample(&bytes)
        }) as Arc<dyn Fn() -> Option<assist::Image> + Send + Sync>
    });
    ask::Like {
        medium: string(&row["medium"]).parse().ok(),
        title: field("title"),
        author: field("author"),
        site: field("site"),
        memo: [memo.unwrap_or_default(), field("near")]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("。"),
        picture,
    }
}
/// 一回の頼みと、画面へ渡す形にした結果。
struct Search {
    record: Record,
    host: String,
    last: Instant,
    find: Find,
    changed: Vec<Value>,
}
impl Search {
    fn new(id: u64, host: &str, find: Find, now: Instant) -> Self {
        Self {
            record: Record {
                find: id,
                text: find.text.clone(),
                rows: vec![],
                conversation: None,
                words: find.past.words.clone(),
                shown: find.past.shown.clone(),
                fit: vec![],
            },
            host: host.into(),
            last: now,
            find,
            changed: vec![],
        }
    }
    fn view(&self, c: &Candidate) -> Value {
        let mut v = candidate(c, &self.host);
        v["words"] = json!(self.record.text);
        if let Some(saved) = CACHE
            .lock()
            .unwrap()
            .rows
            .iter()
            .find(|r| r["url"] == v["url"])
        {
            for k in ["id", "kept", "cover", "tool"] {
                v[k] = saved[k].clone()
            }
        }
        v
    }
    /// 新しく届いた分だけを、画面へ渡す形にする。
    fn take(&mut self) {
        for at in std::mem::take(&mut self.find.changed) {
            let near = candidate(&self.find.rows[at], &self.host)["near"].take();
            if let Some(row) = self.record.rows.get_mut(at) {
                row["near"] = near.clone();
                self.changed.push(json!({"at":at,"near":near}));
            }
        }
        for i in self.record.rows.len()..self.find.rows.len() {
            self.record.rows.push(self.view(&self.find.rows[i]))
        }
        for i in self.record.fit.len()..self.find.fit.len() {
            self.record.fit.push(self.view(&self.find.fit[i]))
        }
        let past = &self.find.past;
        self.record.conversation.clone_from(&past.conversation);
        self.record.words.clone_from(&past.words);
        self.record.shown.clone_from(&past.shown);
    }
    fn stop(&mut self) {
        self.find.stop();
        self.take()
    }
    fn done(&self) -> bool {
        self.find.done()
    }
    fn poll(&mut self, seeker: Option<&Seeker>, now: Instant) {
        if now.duration_since(self.last) >= Duration::from_secs(30) {
            self.stop();
            return;
        }
        self.find.poll(seeker);
        self.take()
    }
    fn doing(&self) -> Value {
        let (state, host) = &self.find.doing;
        let state = match state {
            State::Connecting => "connecting",
            State::Accepted => "accepted",
            State::Thinking => "thinking",
            State::Searching => "search",
            State::Opening(_) => "opening",
            State::Writing => "writing",
            State::Waiting => "waiting",
        };
        json!({"state":state,"host":host})
    }
    fn problem(&self) -> Option<String> {
        self.find.problem.as_ref().map(|p| match p {
            Problem::Busy => "busy".into(),
            Problem::Ai(Failure::Missing) => "missing".into(),
            Problem::Ai(Failure::Login) => "login".into(),
            // AI編集と同じ形で、戻る時刻も渡す。
            Problem::Ai(Failure::Limit(Some(at))) => format!("limit:{at}"),
            Problem::Ai(Failure::Limit(None)) => "limit".into(),
            Problem::Ai(Failure::Offline | Failure::Timeout) => "offline".into(),
            Problem::Ai(_) => BAD.into(),
        })
    }
    /// `fit` は、受け取った合う物の数。
    fn more(&mut self, seen: usize, fit: usize, now: Instant) -> Answer {
        self.last = now;
        let rows = self.record.rows.get(seen..).ok_or(BAD)?;
        let changed: Vec<_> = self
            .changed
            .iter()
            .filter(|v| v["at"].as_u64().unwrap() < seen as u64)
            .collect();
        let mut part = json!({"rows":rows,"changed":changed,"words":self.find.spoken,"seconds":self.find.elapsed().as_secs(),"doing":self.doing(),"done":self.done(),"problem":self.problem()});
        if let Some(fit) = self.record.fit.get(fit..).filter(|f| !f.is_empty()) {
            part["fit"] = json!(fit)
        }
        Ok(part)
    }
}

struct Service {
    history: Vec<Record>,
    active: Option<Search>,
    connection: Option<Connection>,
    used: Instant,
    dirty: bool,
    closed: bool,
}
impl Service {
    fn snapshot(&self) -> Vec<Record> {
        self.active
            .iter()
            .map(|s| &s.record)
            .chain(self.history.iter())
            .take(50)
            .cloned()
            .collect()
    }
    fn tick(&mut self, now: Instant) {
        if let Some(s) = &mut self.active
            && !s.done()
        {
            s.poll(self.connection.as_ref().map(|c| &c.seeker), now);
            self.used = now;
            if s.done() {
                self.dirty = true
            }
        }
    }
    fn find(&mut self, q: &Value, host: &str, now: Instant) -> Answer {
        let text = string(&q["text"]).trim();
        if text.is_empty() {
            return Err(BAD);
        }
        self.tick(now);
        if let Some(mut old) = self.active.take() {
            old.stop();
            self.history.insert(0, old.record);
            self.history.truncate(49);
        }
        let past = self
            .history
            .iter()
            .find(|r| q["after"] == r.find)
            .map(Record::past)
            .unwrap_or_default();
        let id = self.history.first().map_or(1, |r| r.find.saturating_add(1));
        let row = q.get("like").filter(|v| v.is_object());
        let past = if row.is_some() { Past::default() } else { past };
        let seeker = &self.connection.get_or_insert_with(Connection::new).seeker;
        let net = !offline();
        let find = match row {
            Some(row) => Find::like(seeker, text, string(&row["url"]), like(row), net),
            None => Find::start(seeker, text, past, net),
        };
        self.active = Some(Search::new(id, host, find, now));
        self.used = now;
        self.dirty = true;
        Ok(json!({"find":id}))
    }
}
static SERVICE: OnceLock<Mutex<Service>> = OnceLock::new();
static WORKER: Mutex<Option<thread::JoinHandle<()>>> = Mutex::new(None);
fn path() -> Option<PathBuf> {
    root().ok().map(|p| p.join("reference-searches.json"))
}
fn service() -> &'static Mutex<Service> {
    SERVICE.get_or_init(|| {
        Mutex::new(Service {
            history: path().map(|p| load(&p)).unwrap_or_default(),
            active: None,
            connection: None,
            used: Instant::now(),
            dirty: false,
            closed: false,
        })
    })
}
pub(super) fn start() {
    let mut worker = WORKER.lock().unwrap();
    *worker = Some(thread::spawn(|| {
        let mut warm = true;
        loop {
            let mut state = service().lock().unwrap();
            if warm && !state.closed {
                state.connection.get_or_insert_with(Connection::new);
                warm = false
            }
            let now = Instant::now();
            state.tick(now);
            let closed = state.closed;
            let release = if closed || now.duration_since(state.used) >= Duration::from_secs(600) {
                state.connection.take()
            } else {
                None
            };
            let save_now = std::mem::take(&mut state.dirty).then(|| state.snapshot());
            let busy = state.active.as_ref().is_some_and(|s| !s.done());
            drop(state);
            drop(release);
            if let Some(records) = save_now
                && let Some(path) = path()
            {
                save(&path, &records)
            }
            if closed {
                break;
            }
            thread::park_timeout(Duration::from_millis(if busy { 20 } else { 500 }));
        }
    }));
}
pub(super) fn handle(action: &str, q: &Value, host: &str) -> Answer {
    let mut state = service().lock().unwrap();
    if state.closed {
        return Err(BAD);
    }
    let now = Instant::now();
    state.tick(now);
    match action {
        "find" => {
            let result = state.find(q, host, now);
            drop(state);
            if let Some(w) = WORKER.lock().unwrap().as_ref() {
                w.thread().unpark()
            }
            result
        }
        "past" => Ok(Value::Array(
            state.snapshot().iter().map(|r| r.visible(host)).collect(),
        )),
        _ => {
            let s = state
                .active
                .as_mut()
                .filter(|s| q["find"] == s.record.find)
                .ok_or(BAD)?;
            if action == "stop" {
                s.stop();
                state.dirty = true;
                Ok(json!({}))
            } else {
                let seen = q["seen"].as_u64().unwrap_or(0) as usize;
                s.more(seen, q["fit"].as_u64().unwrap_or(0) as usize, now)
            }
        }
    }
}
pub(super) fn shutdown() {
    if let Some(w) = WORKER.lock().unwrap().take() {
        let mut state = service().lock().unwrap();
        state.closed = true;
        if let Some(s) = &mut state.active {
            s.stop();
            state.dirty = true
        }
        drop(state);
        w.thread().unpark();
        let _ = w.join();
    }
}

#[cfg(test)]
mod checks {
    use super::*;
    fn hit(i: usize, near: &str) -> Candidate {
        Candidate {
            link: link::read(&format!("https://example.invalid/{i}")).unwrap(),
            reference: Reference {
                title: Some("架空の窓".into()),
                found: Some(Found {
                    words: None,
                    near: Some(near.into()),
                }),
                ..Default::default()
            },
        }
    }
    fn quiet(text: &str, past: Past) -> Search {
        let seeker = Seeker::new(Arc::new(Disconnected), vec![]);
        let find = Find::start(&seeker, text, past, false);
        Search::new(4, "localhost", find, Instant::now())
    }
    #[test]
    fn rows_are_told_once_and_searches_expire() {
        let mut s = quiet("波", Past::default());
        s.find.rows = (0..3).map(|i| hit(i, "")).collect();
        s.find.fit = vec![hit(7, ""), hit(1, "")];
        s.take();
        let now = Instant::now();
        let urls = |v: &Value| -> Vec<String> {
            let rows = v.as_array().unwrap().iter();
            rows.map(|r| string(&r["url"]).rsplit('/').next().unwrap().into())
                .collect()
        };
        let part = s.more(0, 0, now).unwrap();
        assert_eq!(urls(&part["rows"]), ["0", "1", "2"]);
        assert_eq!(urls(&part["fit"]), ["7", "1"]);
        assert_eq!(part["rows"][0]["words"], "波");
        assert!(s.more(3, 2, now).unwrap().get("fit").is_none());
        s.find.rows[2] = hit(2, "小さな波");
        s.find.changed = vec![2];
        s.take();
        let part = s.more(3, 2, now).unwrap();
        assert_eq!(part["changed"], json!([{"at":2,"near":"小さな波"}]));
        // 開き直した時は、合う物が先。中で鳴らせない曲は、合う物の中の最後。
        s.record.fit[0]["medium"] = json!("song");
        let kept: Record = serde_json::from_value(json!(s.record)).unwrap();
        assert_eq!(
            urls(&kept.visible("localhost")["rows"]),
            ["1", "7", "0", "2"]
        );
        // 画面が受け取りに来なくなったら、探すのをやめる。
        let mut s = quiet("波", Past::default());
        s.poll(None, now + Duration::from_secs(31));
        assert!(s.done());
        for (problem, said) in [
            (Problem::Busy, "busy"),
            (Problem::Ai(Failure::Limit(Some(5))), "limit:5"),
            (Problem::Ai(Failure::Login), "login"),
        ] {
            s.find.problem = Some(problem);
            assert_eq!(s.more(0, 0, now).unwrap()["problem"], said);
        }
    }
    #[test]
    fn follow_while_running_and_offline() {
        let now = Instant::now();
        let mut state = Service {
            history: vec![],
            active: None,
            connection: None,
            used: now,
            dirty: false,
            closed: false,
        };
        assert_eq!(
            state.find(&json!({"text":"雨"}), "localhost", now).unwrap()["find"],
            1
        );
        state
            .find(&json!({"text":"もっと夜","after":1}), "localhost", now)
            .unwrap();
        let s = state.active.as_mut().unwrap();
        assert_eq!(s.record.words, ["雨", "もっと夜"]);
        while !s.done() && now.elapsed() < Duration::from_secs(1) {
            s.poll(None, Instant::now());
            thread::sleep(Duration::from_millis(5))
        }
        assert_eq!(s.problem().as_deref(), Some("offline"));
        assert!(s.done());
    }
    #[test]
    fn damaged_history_is_preserved() {
        let dir = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        let path = dir.join("past.json");
        fs::write(&path, b"{").unwrap();
        assert!(load(&path).is_empty());
        let backup = fs::read_dir(&dir).unwrap().next().unwrap().unwrap().path();
        assert_eq!(fs::read(&backup).unwrap(), b"{");
        let s = quiet("波", Past::default());
        save(&path, &[s.record]);
        assert_eq!(load(&path)[0].find, 4);
        fs::remove_dir_all(dir).unwrap();
    }
}

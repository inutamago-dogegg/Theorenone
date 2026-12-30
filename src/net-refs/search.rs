use super::*;
use ask::{Event, Past, Seeker};
use std::collections::HashMap;
use theocore::assist::{self, Codex, Failure, Provider, Settings, State};

/// AIを使わない検索で並べる、一回の頼みの件数の上限。
const PUBLIC: usize = 60;
/// そのうち、AIが直した言葉を待つ間に出す分。残りは、直した言葉で見つけた物を先に入れる。
const FIRST: usize = 30;
/// 直した言葉が届かない時に、待つのをやめるまで。
const PATIENCE: Duration = Duration::from_secs(20);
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
            Codex::new(settings.clone()),
            Codex::new(settings).priority(),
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
        let mut rows = self.rows.clone();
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
/// AIが直した言葉を、公開の検索に入れる語に分ける。
/// 日本語は空白で区切られていないことが多いので、手元の表で分ける。
/// 「stop-motion」は一つの語として探す。「stop」だけで探すと、関係のない物が並ぶ。
fn corrected(ja: &str, en: &str, media: Vec<Medium>) -> Terms {
    let mut terms = Terms::split(ja, "", media);
    if terms.ja.len() == 1 {
        let words = Terms::read(ja).ja;
        if !words.is_empty() {
            terms.ja = words
        }
    }
    for word in en.split_whitespace() {
        let parts = Terms::split("", word, vec![]).en.concat();
        if !parts.is_empty() {
            terms.en.push(vec![parts.join(" ")])
        }
    }
    terms
}
struct Search {
    record: Record,
    host: String,
    start: Instant,
    last: Instant,
    ai: Option<ask::Seeking>,
    /// 入れたままの言葉での検索と、AIが直した言葉での検索。
    web: [Vec<references::Job<Candidate>>; 2],
    public: usize,
    /// 入れたままの言葉で見つけ、直した言葉の結果を待っている物。
    held: Vec<Candidate>,
    positions: HashMap<String, usize>,
    changed: Vec<Value>,
    /// AIが直した言葉。自分の資料を探し直すのに使う。
    spoken: Vec<String>,
    doing: Value,
    problem: Option<String>,
}
impl Search {
    fn new(find: u64, text: String, host: &str, mut past: Past, now: Instant) -> Self {
        past.words.push(text.clone());
        Self {
            record: Record {
                find,
                text,
                rows: vec![],
                conversation: past.conversation,
                words: past.words,
                shown: past.shown,
            },
            host: host.into(),
            start: now,
            last: now,
            ai: None,
            web: Default::default(),
            public: 0,
            held: vec![],
            positions: HashMap::new(),
            changed: vec![],
            spoken: vec![],
            doing: json!({"state":"search","host":null}),
            problem: None,
        }
    }
    fn web(&mut self, ja: Option<String>, en: Option<String>) {
        if offline() || self.public >= PUBLIC {
            return;
        }
        // 「もっと静かなの」のような続きは、前の頼みとつなげて読む。
        let own = Terms::read(&self.record.words.join("。"));
        let terms = match (&ja, &en) {
            (Some(ja), Some(en)) => corrected(ja, en, own.media.clone()),
            _ => own.clone(),
        };
        let jobs = &mut self.web[usize::from(ja.is_some())];
        jobs.push(wide::wide(terms, 12));
        jobs.push(web::web(
            web::Words {
                original: self.record.text.clone(),
                ja,
                en,
                media: own.media,
            },
            8,
        ));
    }
    fn add(&mut self, c: Candidate, ai: bool) {
        let key = &c.link.ref_key;
        let mut v = candidate(&c, &self.host);
        v["words"] = json!(self.record.text);
        if let Some(&at) = self.positions.get(key) {
            if ai && !string(&v["near"]).is_empty() && self.record.rows[at]["near"] != v["near"] {
                self.record.rows[at]["near"] = v["near"].clone();
                self.changed.push(json!({"at":at,"near":v["near"]}));
            }
            return;
        }
        if self.record.shown.contains_key(key) || (!ai && self.public >= PUBLIC) {
            return;
        }
        if !ai {
            self.public += 1
        }
        self.positions.insert(key.clone(), self.record.rows.len());
        self.record
            .shown
            .insert(key.clone(), string(&v["title"]).into());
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
        self.record.rows.push(v);
    }
    fn event(&mut self, e: Event) {
        match e {
            Event::Words { ja, en } => {
                self.spoken = vec![ja.clone(), en.clone()];
                self.web(Some(ja), Some(en))
            }
            Event::Found(c) => self.add(c, true),
            Event::Past(p) => {
                self.record.conversation = p.conversation;
                self.record.words = p.words;
                self.record.shown.extend(p.shown);
            }
            Event::Doing { state, host } => {
                let state = match state {
                    State::Connecting => "connecting",
                    State::Accepted => "accepted",
                    State::Thinking => "thinking",
                    State::Searching => "search",
                    State::Opening(_) => "opening",
                    State::Writing => "writing",
                    State::Waiting => "waiting",
                };
                self.doing = json!({"state":state,"host":host});
            }
            Event::Problem(e) => {
                self.problem = Some(match e {
                    Failure::Missing => "missing".into(),
                    Failure::Login => "login".into(),
                    // AI編集と同じ形で、戻る時刻も渡す。
                    Failure::Limit(Some(at)) => format!("limit:{at}"),
                    Failure::Limit(None) => "limit".into(),
                    Failure::Offline | Failure::Timeout => "offline".into(),
                    _ => BAD.into(),
                })
            }
        }
    }
    fn done(&self) -> bool {
        self.ai.is_none() && self.web.iter().all(Vec::is_empty) && self.held.is_empty()
    }
    fn stop(&mut self) {
        self.ai = None;
        self.web = Default::default();
        self.held.clear();
    }
    /// 直した言葉の結果が、まだ届くかもしれないか。
    fn expecting(&self, now: Instant) -> bool {
        !self.web[1].is_empty()
            || self.ai.is_some()
                && self.spoken.is_empty()
                && now.duration_since(self.start) < PATIENCE
    }
    fn poll(&mut self, now: Instant) {
        if now.duration_since(self.last) >= Duration::from_secs(30) {
            self.stop();
            return;
        }
        loop {
            let mut received = false;
            if let Some(ai) = &mut self.ai {
                match ai.poll() {
                    Step::Item(e) => {
                        self.event(e);
                        received = true
                    }
                    Step::Done => self.ai = None,
                    Step::Waiting => (),
                }
            }
            for late in [true, false] {
                let mut jobs = std::mem::take(&mut self.web[usize::from(late)]);
                jobs.retain_mut(|job| match job.poll() {
                    Step::Done => false,
                    Step::Waiting => true,
                    Step::Item(c) => {
                        if !late && self.public >= FIRST && self.expecting(now) {
                            self.held.push(c)
                        } else {
                            self.add(c, false)
                        }
                        received = true;
                        true
                    }
                });
                if self.public < PUBLIC {
                    self.web[usize::from(late)] = jobs
                }
            }
            if !self.expecting(now) {
                for c in std::mem::take(&mut self.held) {
                    self.add(c, false)
                }
            }
            if !received {
                break;
            }
        }
    }
    fn more(&mut self, seen: usize, now: Instant) -> Answer {
        self.last = now;
        let rows = self.record.rows.get(seen..).ok_or(BAD)?;
        let changed: Vec<_> = self
            .changed
            .iter()
            .filter(|v| v["at"].as_u64().unwrap() < seen as u64)
            .collect();
        Ok(
            json!({"rows":rows,"changed":changed,"words":self.spoken,"seconds":now.duration_since(self.start).as_secs(),"doing":self.doing,"done":self.done(),"problem":self.problem}),
        )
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
            s.poll(now);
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
        let mut s = Search::new(id, text.into(), host, past.clone(), now);
        s.web(None, None);
        let connection = self.connection.get_or_insert_with(Connection::new);
        s.ai = Some(connection.seeker.seek(text, Some(&past), &[]));
        self.active = Some(s);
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
                s.more(q["seen"].as_u64().unwrap_or(0) as usize, now)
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
    #[test]
    fn merged_rows_continue_and_expire() {
        let now = Instant::now();
        let mut s = Search::new(1, "波".into(), "localhost", Past::default(), now);
        for i in 0..PUBLIC + 4 {
            s.add(hit(i, ""), false)
        }
        assert_eq!(s.record.rows.len(), PUBLIC);
        s.event(Event::Found(hit(2, "小さな波")));
        s.event(Event::Found(hit(PUBLIC, "浜")));
        s.event(Event::Problem(Failure::Login));
        assert_eq!(s.more(PUBLIC, now).unwrap()["words"], json!([]));
        s.event(Event::Words {
            ja: "さざ波".into(),
            en: "ripple".into(),
        });
        let part = s.more(PUBLIC, now).unwrap();
        assert_eq!(part["rows"].as_array().unwrap().len(), 1);
        assert_eq!(part["changed"], json!([{"at":2,"near":"小さな波"}]));
        assert_eq!(part["problem"], "login");
        assert_eq!(part["words"], json!(["さざ波", "ripple"]));
        let past = s.record.past();
        assert_eq!(past.words, ["波"]);
        assert_eq!(past.shown.len(), PUBLIC + 1);
        let (tx, rx) = mpsc::channel();
        s.ai = Some(references::Job::start(move |out| {
            let _ = rx.recv_timeout(Duration::from_millis(300));
            assert!(out.cancelled())
        }));
        s.poll(now + Duration::from_secs(30));
        assert!(s.done());
        let _ = tx.send(());
    }
    #[test]
    fn corrected_words_keep_their_place() {
        let start = Instant::now();
        let many = |from: usize, to: usize| {
            references::Job::start(move |out| {
                for i in from..to {
                    out.send(hit(i, ""));
                }
            })
        };
        let settle = |s: &mut Search, now: Instant| {
            for _ in 0..40 {
                s.last = now;
                s.poll(now);
                thread::sleep(Duration::from_millis(5));
            }
        };
        let waiting = || {
            references::Job::start(|out| {
                while !out.cancelled() {
                    thread::sleep(Duration::from_millis(5))
                }
            })
        };
        // 直した言葉を待つ間は一部だけを出し、届いた物を先に入れてから残りで埋める。
        let mut s = Search::new(1, "波".into(), "localhost", Past::default(), start);
        s.ai = Some(waiting());
        s.web[0].push(many(0, 50));
        settle(&mut s, start);
        assert_eq!((s.record.rows.len(), s.held.len()), (FIRST, 50 - FIRST));
        s.spoken = vec!["さざ波".into(), "ripple".into()];
        s.web[1].push(many(100, 120));
        settle(&mut s, start);
        let at = |i: usize| s.record.rows[i]["url"].as_str().unwrap().to_owned();
        assert_eq!(s.record.rows.len(), PUBLIC);
        assert!(at(FIRST).ends_with("/100") && at(FIRST + 20).ends_with("/30"));
        s.ai = None;
        assert!(s.done());
        // 直した言葉が来ない時も、AIが止まった時も、残りを出す。
        for gone in [false, true] {
            let mut s = Search::new(1, "波".into(), "localhost", Past::default(), start);
            s.ai = Some(waiting());
            s.web[0].push(many(0, 50));
            settle(&mut s, start);
            assert_eq!(s.record.rows.len(), FIRST);
            if gone {
                s.ai = None
            }
            settle(&mut s, if gone { start } else { start + PATIENCE });
            assert_eq!(s.record.rows.len(), 50);
        }
    }
    #[test]
    fn corrected_words_are_taken_apart() {
        let t = corrected(
            "粘土の動物のコマ撮り",
            "Clay animals, the stop-motion",
            vec![Medium::Video],
        );
        assert_eq!(t.ja, ["粘土", "動物", "コマ撮り"]);
        assert_eq!(t.en, [["clay"], ["animals"], ["stop motion"]]);
        assert_eq!(t.media, [Medium::Video]);
        assert_eq!(corrected("機械 花", "", vec![]).ja, ["機械", "花"]);
        assert_eq!(corrected("ぬ", "", vec![]).ja, ["ぬ"]);
    }
    struct Spent;
    impl Provider for Spent {
        fn run(&self, _: &assist::Request, _: &assist::Link) -> Result<(), Failure> {
            Err(Failure::Limit(Some(1_800_000_000)))
        }
    }
    #[test]
    fn public_rows_stay_when_the_allowance_is_spent() {
        let mut s = Search::new(1, "波".into(), "localhost", Past::default(), Instant::now());
        s.ai = Some(Seeker::new(Arc::new(Spent), vec![]).seek("波", None, &[]));
        let (tx, rx) = mpsc::channel::<()>();
        s.web[0].push(references::Job::start(move |out| {
            out.send(hit(0, ""));
            // 知らせが先に届いても、残りの結果を待つ。
            let _ = rx.recv_timeout(Duration::from_secs(10));
            out.send(hit(1, ""));
        }));
        let begun = Instant::now();
        while s.ai.is_some() && begun.elapsed() < Duration::from_secs(10) {
            s.poll(Instant::now());
            thread::sleep(Duration::from_millis(5));
        }
        let part = s.more(0, Instant::now()).unwrap();
        assert_eq!(part["problem"], "limit:1800000000");
        assert_eq!(part["done"], false);
        let _ = tx.send(());
        while !s.done() && begun.elapsed() < Duration::from_secs(20) {
            s.poll(Instant::now());
            thread::sleep(Duration::from_millis(5));
        }
        let part = s.more(0, Instant::now()).unwrap();
        assert_eq!(part["rows"].as_array().unwrap().len(), 2);
        assert_eq!(part["problem"], "limit:1800000000");
        assert_eq!(part["done"], true);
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
            .find(&json!({"text":"夜","after":1}), "localhost", now)
            .unwrap();
        let s = state.active.as_mut().unwrap();
        assert_eq!(s.record.words, ["雨", "夜"]);
        while !s.done() && now.elapsed() < Duration::from_secs(1) {
            s.poll(Instant::now());
            thread::sleep(Duration::from_millis(5))
        }
        assert_eq!(s.problem.as_deref(), Some("offline"));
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
        let s = Search::new(4, "波".into(), "localhost", Past::default(), Instant::now());
        save(&path, &[s.record]);
        assert_eq!(load(&path)[0].find, 4);
        fs::remove_dir_all(dir).unwrap();
    }
}

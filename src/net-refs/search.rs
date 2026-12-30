use super::*;
use ask::{Event, Past, Seeker};
use std::collections::{HashMap, HashSet};
use theocore::assist::{self, Codex, Failure, Provider, Settings, State};

/// AIを使わない検索で並べる、一回の頼みの件数の上限。
const PUBLIC: usize = 60;
/// そのうち、AIが直した言葉を待つ間に出す分。残りは、直した言葉で見つけた物を先に入れる。
const FIRST: usize = 30;
/// AIに見せて選んでもらう候補の数。絵は5×5の一覧で三枚分。
const POOL: usize = 75;
/// 選び終わるのを待つのをやめるまで。
const CHOOSING: Duration = Duration::from_secs(60);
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
                return choose::sample(&bytes);
            }
            let mut bytes = Vec::new();
            shelf()
                .ok()?
                .source(&id)
                .ok()?
                .take(45 * 1024 * 1024)
                .read_to_end(&mut bytes)
                .ok()?;
            choose::sample(&bytes)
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
    /// 言い換えが届くまで、続きか別の頼みか分からない時の、前の頼み。
    before: Option<Past>,
    /// 似た物を探す時の、元の一件の番地と作者と種類。
    like: Option<(String, String, Option<Medium>)>,
    made: Option<ask::Words>,
    /// 選ぶためだけに集めている物。選ばれるまで並べない。
    many: Option<references::Job<Candidate>>,
    pool: Vec<Candidate>,
    /// 混んでいて断られた言葉の尋ね直しと、それで届いた物。
    again: Option<references::Job<Option<Candidate>>>,
    late: Vec<Candidate>,
    pictures: bool,
    /// 尋ね直しても、読めない言葉が残ったか。
    missed: bool,
    choosing: Option<(references::Job<Vec<usize>>, Vec<Value>, Instant)>,
    /// AIが調べて見つけた物の番地と、選ぶ時にもう見せた物の番地。
    researched: HashSet<String>,
    judged: HashSet<String>,
    positions: HashMap<String, usize>,
    changed: Vec<Value>,
    /// AIが直した言葉。自分の資料を探し直すのに使う。
    spoken: Vec<String>,
    doing: Value,
    problem: Option<String>,
}
impl Search {
    fn new(find: u64, text: String, host: &str, mut past: Past, now: Instant) -> Self {
        // 続きと分かる言葉の時だけ前の頼みとつなげる。ほかはAIが決めるまで、新しい頼みとして探す。
        let before = (!past.words.is_empty()).then(|| past.clone());
        if !words::follows(&text) {
            past = Past::default()
        }
        past.words.push(text.clone());
        Self {
            record: Record {
                find,
                text,
                rows: vec![],
                conversation: past.conversation,
                words: past.words,
                shown: past.shown,
                fit: vec![],
            },
            host: host.into(),
            start: now,
            last: now,
            ai: None,
            web: Default::default(),
            public: 0,
            held: vec![],
            before,
            like: None,
            made: None,
            many: None,
            pool: vec![],
            again: None,
            late: vec![],
            pictures: false,
            missed: false,
            choosing: None,
            researched: HashSet::new(),
            judged: HashSet::new(),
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
        if let (None, Some((_, author, medium))) = (&ja, &self.like) {
            // 似た物は、AIの言葉が届くまで、作者と種類で探す。
            let mut terms = Terms::split(author, author, medium.iter().copied().collect());
            terms.author = true;
            let words = web::Words {
                original: author.clone(),
                ja: None,
                en: None,
                media: terms.media.clone(),
            };
            if !author.is_empty() {
                self.web[0].push(wide::wide(terms, 12));
                self.web[0].push(web::web(words, 8));
            }
            return;
        }
        // 「もっと静かなの」のような続きは、前の頼みとつなげて読む。
        let mut own = Terms::read(&self.record.words.join("。"));
        if let Some(made) = &self.made
            && !made.media.is_empty()
        {
            own.media.clone_from(&made.media)
        }
        let terms = match (&ja, &en) {
            (Some(ja), Some(en)) => corrected(ja, en, own.media.clone()),
            _ => own.clone(),
        };
        let jobs = &mut self.web[usize::from(ja.is_some())];
        if let Some(made) = &self.made {
            // 題の検索だけでは漫画に届きにくいので、題材の札でも探す。
            for medium in [Medium::Comic, Medium::Video] {
                if own.media.contains(&medium) {
                    jobs.push(web::tagged(made.tags.clone(), medium, 12));
                }
            }
        }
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
    fn add(&mut self, c: Candidate, ai: bool) {
        let key = &c.link.ref_key;
        if self.like.as_ref().is_some_and(|l| l.0 == c.link.url) {
            return;
        }
        let v = self.view(&c);
        if ai {
            self.researched.insert(c.link.url.clone());
        }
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
        self.record.rows.push(v);
    }
    /// AIの言葉が届いた。続きか別の頼みかを決め、直した言葉で探し足し、選ぶ候補を集め始める。
    fn words(&mut self, made: ask::Words) {
        if let Some(before) = self.before.take() {
            let sure = words::follows(&self.record.text);
            if made.follow && !sure {
                self.record.words.splice(0..0, before.words);
                self.record.shown.extend(before.shown);
            }
        }
        if self.like.is_some() {
            // 次の「もっと静かなの」が、何に似た物だったかを受け継ぐ。
            self.record.words = vec![made.ja.clone()]
        }
        self.spoken = vec![made.ja.clone(), made.en.clone()];
        let (ja, en) = (made.ja.clone(), made.en.clone());
        self.made = Some(made);
        self.web(Some(ja), Some(en));
        let made = self.made.as_ref().unwrap();
        if !offline() && !made.many_en.is_empty() {
            let media = if made.media.is_empty() {
                Terms::read(&self.record.words.join("。")).media
            } else {
                made.media.clone()
            };
            self.pictures = media.is_empty() || media.contains(&Medium::Picture);
            self.many = Some(many::many(made, media, POOL));
        }
    }
    /// 集め終わったら、並んでいる物と合わせて選んでもらう。
    fn choose(&mut self, seeker: &Seeker, now: Instant) {
        let Some(made) = &self.made else { return };
        let mut rows: Vec<Value> = vec![];
        let mut add = |v: Value| {
            if rows.len() < POOL + PUBLIC && !rows.iter().any(|r| r["url"] == v["url"]) {
                rows.push(v)
            }
        };
        // AIが調べた物、広く集めた物、公開の検索の物の順。
        let researched = |r: &&Value| self.researched.contains(string(&r["url"]));
        for v in self.record.rows.iter().filter(researched) {
            add(v.clone())
        }
        for c in &self.pool {
            let shown = self.record.shown.contains_key(&c.link.ref_key)
                && !self.positions.contains_key(&c.link.ref_key);
            if !shown && self.like.as_ref().is_none_or(|l| l.0 != c.link.url) {
                add(self.view(c))
            }
        }
        let media: Vec<_> = made.media.iter().map(|m| m.as_str()).collect();
        for v in self.record.rows.iter().filter(|r| !researched(r)) {
            if media.is_empty() || media.contains(&string(&v["medium"])) {
                add(v.clone())
            }
        }
        self.judge(seeker, rows, now)
    }
    /// 後から届いた物のうち、まだ選ぶ時に見せていない物だけを選んでもらう。
    fn judge_late(&mut self, seeker: &Seeker, now: Instant) {
        let mut seen: HashSet<_> = self.pool.iter().map(|c| c.link.ref_key.clone()).collect();
        let mut rows = vec![];
        for c in std::mem::take(&mut self.late) {
            let key = &c.link.ref_key;
            if rows.len() < POOL
                && !self.record.shown.contains_key(key)
                && self.like.as_ref().is_none_or(|l| l.0 != c.link.url)
                && seen.insert(key.clone())
            {
                rows.push(self.view(&c))
            }
        }
        self.judge(seeker, rows, now)
    }
    fn judge(&mut self, seeker: &Seeker, rows: Vec<Value>, now: Instant) {
        let Some(made) = &self.made else { return };
        if rows.is_empty() {
            return;
        }
        let words = if self.like.is_some() {
            made.ja.clone()
        } else {
            format!("{}({})", self.record.words.join("。"), made.ja)
        };
        let job = choose::choose(seeker.clone(), words, rows.clone());
        self.choosing = Some((job, rows, now));
    }
    /// 選び終わった後に、AIが調べて見つけた物も、合う物へ足す。
    fn lift(&mut self) {
        for r in &self.record.rows {
            let url = string(&r["url"]);
            if self.researched.contains(url)
                && !self.judged.contains(url)
                && !self.record.fit.iter().any(|f| f["url"] == r["url"])
            {
                self.record.fit.push(r.clone())
            }
        }
    }
    fn chosen(&mut self, order: Vec<usize>, rows: &[Value]) {
        let judged = rows.iter().map(|r| string(&r["url"]).to_owned());
        self.judged
            .extend(judged.filter(|url| self.researched.contains(url)));
        for v in order.into_iter().filter_map(|i| rows.get(i)) {
            let key = link::read(string(&v["url"])).map(|l| l.ref_key);
            if let Ok(key) = key {
                self.record.shown.insert(key, string(&v["title"]).into());
            }
            self.record.fit.push(v.clone())
        }
    }
    fn event(&mut self, e: Event) {
        match e {
            Event::Words(made) => self.words(made),
            Event::Found(c) => self.add(c, true),
            Event::Past(p) => {
                self.record.conversation = p.conversation;
                if self.like.is_none() {
                    self.record.words = p.words
                }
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
        self.ai.is_none()
            && self.web.iter().all(Vec::is_empty)
            && self.held.is_empty()
            && self.many.is_none()
            && self.again.is_none()
            && self.late.is_empty()
            && self.choosing.is_none()
    }
    fn stop(&mut self) {
        self.ai = None;
        self.web = Default::default();
        self.held.clear();
        self.many = None;
        self.again = None;
        self.late.clear();
        self.choosing = None;
    }
    /// 直した言葉の結果が、まだ届くかもしれないか。
    fn expecting(&self, now: Instant) -> bool {
        !self.web[1].is_empty()
            || self.ai.is_some()
                && self.spoken.is_empty()
                && now.duration_since(self.start) < PATIENCE
    }
    fn poll(&mut self, seeker: Option<&Seeker>, now: Instant) {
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
            if let Some(mut many) = self.many.take() {
                match many.poll() {
                    Step::Item(c) => {
                        self.pool.push(c);
                        self.many = Some(many);
                        received = true
                    }
                    Step::Waiting => self.many = Some(many),
                    // 並べる方の検索も待ち、そろった中から選んでもらう。
                    Step::Done if !self.web.iter().all(Vec::is_empty) => self.many = Some(many),
                    Step::Done => {
                        if let Some(seeker) = seeker {
                            self.choose(seeker, now)
                        }
                        if let Some(made) = self.made.as_ref().filter(|_| self.pictures) {
                            self.again = Some(many::again(made))
                        }
                    }
                }
            }
            if let Some(mut again) = self.again.take() {
                match again.poll() {
                    Step::Item(c) => {
                        match c {
                            Some(c) => self.late.push(c),
                            None => self.missed = true,
                        }
                        self.again = Some(again);
                        received = true
                    }
                    Step::Waiting => self.again = Some(again),
                    Step::Done => (),
                }
            }
            if self.again.is_none() && self.choosing.is_none() && !self.late.is_empty()
            {
                match seeker {
                    Some(seeker) => self.judge_late(seeker, now),
                    None => self.late.clear(),
                }
            }
            if let Some((mut job, rows, since)) = self.choosing.take() {
                match job.poll() {
                    Step::Item(order) => self.chosen(order, &rows),
                    Step::Waiting if now.duration_since(since) < CHOOSING => {
                        self.choosing = Some((job, rows, since))
                    }
                    _ => (),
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
        if self.many.is_none() && self.choosing.is_none() && !self.expecting(now) {
            self.lift()
        }
        // 尋ね直しても届かず、合う物も少ない時だけ知らせ、もう一度探せるようにする。
        if self.missed && self.done() && self.problem.is_none() && self.record.fit.len() < 10 {
            self.problem = Some("busy".into())
        }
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
        let mut part = json!({"rows":rows,"changed":changed,"words":self.spoken,"seconds":now.duration_since(self.start).as_secs(),"doing":self.doing,"done":self.done(),"problem":self.problem});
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
        let mut s = Search::new(id, text.into(), host, past.clone(), now);
        let connection = self.connection.get_or_insert_with(Connection::new);
        s.ai = Some(match row {
            Some(row) => {
                let like = like(row);
                s.like = Some((string(&row["url"]).into(), like.author.clone(), like.medium));
                connection.seeker.seek_like(text, like)
            }
            None => connection.seeker.seek(text, Some(&past), &[]),
        });
        s.web(None, None);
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
        assert_eq!(s.more(PUBLIC, 0, now).unwrap()["words"], json!([]));
        s.event(Event::Words(ask::Words {
            ja: "さざ波".into(),
            en: "ripple".into(),
            ..Default::default()
        }));
        let part = s.more(PUBLIC, 0, now).unwrap();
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
        s.poll(None, now + Duration::from_secs(30));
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
                s.poll(None, now);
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
    struct Chooser;
    impl Provider for Chooser {
        fn run(&self, r: &assist::Request, link: &assist::Link) -> Result<(), Failure> {
            assert!(r.prompt.contains("波(さざ波)"));
            // 集めた物が先、並んでいる物が後。別の種類の物は渡さない。
            assert!(r.prompt.contains("\n2 ") && !r.prompt.contains("\n3 "));
            link.send(assist::Event::Reply(json!({"order":[1,2]}).to_string()));
            Ok(())
        }
    }
    #[test]
    fn fitting_rows_are_told_once_and_kept_first() {
        let now = Instant::now();
        let mut s = Search::new(1, "波".into(), "localhost", Past::default(), now);
        for i in 0..3 {
            let mut c = hit(i, "");
            c.reference.medium = Some(if i == 2 { Medium::Video } else { Medium::Song });
            s.add(c, false)
        }
        s.words(ask::Words {
            ja: "さざ波".into(),
            en: "ripple".into(),
            media: vec![Medium::Video],
            ..Default::default()
        });
        s.many = Some(references::Job::start(|out| {
            // 並んでいる物と重なる一件は、増やさない。
            for i in [2, 7, 8] {
                out.send(hit(i, ""));
            }
        }));
        let seeker = Seeker::new(Arc::new(Chooser), vec![]);
        let begun = Instant::now();
        while !s.done() && begun.elapsed() < Duration::from_secs(10) {
            s.poll(Some(&seeker), Instant::now());
            thread::sleep(Duration::from_millis(5));
        }
        let urls = |v: &Value| -> Vec<String> {
            let rows = v.as_array().unwrap().iter();
            rows.map(|r| string(&r["url"]).rsplit('/').next().unwrap().into())
                .collect()
        };
        let part = s.more(0, 0, now).unwrap();
        assert_eq!(urls(&part["fit"]), ["7", "8"]);
        assert_eq!(urls(&part["rows"]), ["0", "1", "2"]);
        assert!(s.more(3, 2, now).unwrap().get("fit").is_none());
        // 選んだ後にAIが見つけた物は、新しい物も並んでいた物も、合う物の後へ足す。
        s.event(Event::Found(hit(9, "小さな波")));
        s.event(Event::Found(hit(1, "")));
        s.poll(None, Instant::now());
        s.poll(None, Instant::now());
        assert_eq!(urls(&s.more(3, 2, now).unwrap()["fit"]), ["1", "9"]);
        assert_eq!(s.more(3, 4, now).unwrap()["problem"], Value::Null);
        // 開き直した時は、合う物が先で、中で鳴らせない曲はその最後。次の頼みでは、どれも出した物とみなす。
        let kept: Record = serde_json::from_value(json!(s.record)).unwrap();
        let shown = kept.visible("localhost");
        assert_eq!(urls(&shown["rows"]), ["7", "8", "9", "1", "0", "2"]);
        assert_eq!(kept.shown.len(), 6);
    }
    /// 混んでいて断られた物が後から届けば、新しい物だけを選んで下へ足す。届かない言葉が残れば知らせる。
    #[test]
    fn refused_pictures_are_added_later_or_told() {
        struct First;
        impl Provider for First {
            fn run(&self, r: &assist::Request, link: &assist::Link) -> Result<(), Failure> {
                assert!(r.prompt.contains("\n0 ") && !r.prompt.contains("\n1 "));
                link.send(assist::Event::Reply(json!({"order":[0]}).to_string()));
                Ok(())
            }
        }
        let mut s = Search::new(1, "波".into(), "localhost", Past::default(), Instant::now());
        s.words(ask::Words::default());
        s.pool.push(hit(3, ""));
        s.again = Some(references::Job::start(|out| {
            for c in [Some(hit(3, "")), Some(hit(4, "")), None] {
                out.send(c);
            }
        }));
        let seeker = Seeker::new(Arc::new(First), vec![]);
        let begun = Instant::now();
        while !s.done() && begun.elapsed() < Duration::from_secs(10) {
            s.poll(Some(&seeker), Instant::now());
            thread::sleep(Duration::from_millis(5));
        }
        s.poll(Some(&seeker), Instant::now());
        assert_eq!(s.record.fit.len(), 1);
        assert_eq!(s.record.fit[0]["url"], s.view(&hit(4, ""))["url"]);
        assert_eq!(s.more(0, 0, Instant::now()).unwrap()["problem"], "busy");
    }
    #[test]
    fn continuing_is_decided_by_the_words_or_the_answer() {
        let past = || Past {
            words: vec!["雨".into()],
            shown: HashMap::from([("前".into(), "前の題".into())]),
            ..Default::default()
        };
        let new = |text: &str| Search::new(2, text.into(), "localhost", past(), Instant::now());
        assert_eq!(new("もっと静かなの").record.words, ["雨", "もっと静かなの"]);
        for follow in [true, false] {
            let mut s = new("夜の駅");
            assert_eq!(s.record.words, ["夜の駅"]);
            assert!(s.record.shown.is_empty());
            s.words(ask::Words {
                ja: "夜".into(),
                follow,
                ..Default::default()
            });
            assert_eq!(s.record.words.len(), if follow { 2 } else { 1 });
            assert_eq!(s.record.shown.contains_key("前"), follow);
        }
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
            s.poll(None, Instant::now());
            thread::sleep(Duration::from_millis(5));
        }
        let part = s.more(0, 0, Instant::now()).unwrap();
        assert_eq!(part["problem"], "limit:1800000000");
        assert_eq!(part["done"], false);
        let _ = tx.send(());
        while !s.done() && begun.elapsed() < Duration::from_secs(20) {
            s.poll(None, Instant::now());
            thread::sleep(Duration::from_millis(5));
        }
        let part = s.more(0, 0, Instant::now()).unwrap();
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
            .find(&json!({"text":"もっと夜","after":1}), "localhost", now)
            .unwrap();
        let s = state.active.as_mut().unwrap();
        assert_eq!(s.record.words, ["雨", "もっと夜"]);
        while !s.done() && now.elapsed() < Duration::from_secs(1) {
            s.poll(None, Instant::now());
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

//! 一つの頼みで、公開の検索とAIを合わせて探す。どのツールも、これを `poll` して並べる。
use super::{
    Candidate, Found, Job, Medium, Step,
    ask::{self, Event, Past, Seeker, Seeking},
    many, web, wide,
    words::{self, Terms},
};
use crate::assist::{Failure, State};
use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};

mod choose;
#[cfg(test)]
#[path = "find/tests.rs"]
mod tests;
pub use choose::sample;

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

/// 一覧に出す題。ページから題が取れない時は、サイトの名前。
pub fn title(c: &Candidate) -> &str {
    let r = &c.reference;
    [r.title.as_deref(), r.site.as_deref()]
        .into_iter()
        .flatten()
        .find(|s| !s.is_empty())
        .unwrap_or(&c.link.name)
}
pub fn medium(c: &Candidate) -> Medium {
    c.reference.medium.unwrap_or(c.link.medium)
}
fn near(c: &Candidate) -> Option<&str> {
    let near = c.reference.found.as_ref()?.near.as_deref()?;
    (!near.is_empty()).then_some(near)
}

/// 探せなかった訳。
#[derive(Clone, Debug, PartialEq)]
pub enum Problem {
    Ai(Failure),
    /// 混んでいて届かない絵があり、合う物も少ない。
    Busy,
}
/// 似た物を探す時の、元の一件。
#[derive(Clone)]
struct Origin {
    url: String,
    author: String,
    medium: Option<Medium>,
}

/// 一回の頼み。手放すと、どの検索も止まる。
pub struct Find {
    /// 入れたままの言葉。
    pub text: String,
    /// 届いた順。動かさず、増えるだけ。
    pub rows: Vec<Candidate>,
    /// 頼みに合うとAIが選んだ物。合う順で、増えるだけ。`rows` にもある物を含む。
    pub fit: Vec<Candidate>,
    /// 後から「近い所」が分かった、`rows` の番号。
    pub changed: Vec<usize>,
    /// AIが直した言葉。自分の資料を探し直すのに使う。
    pub spoken: Vec<String>,
    pub doing: (State, Option<String>),
    pub problem: Option<Problem>,
    /// 次の頼みに渡す、会話と言葉と、もう出した物。
    pub past: Past,
    start: Instant,
    /// 外の公開の検索へつなぐか。試験ではつながない。
    net: bool,
    ai: Option<Seeking>,
    /// 入れたままの言葉での検索と、AIが直した言葉での検索。
    web: [Vec<Job<Candidate>>; 2],
    public: usize,
    /// 入れたままの言葉で見つけ、直した言葉の結果を待っている物。
    held: Vec<Candidate>,
    /// 言い換えが届くまで、続きか別の頼みか分からない時の、前の頼み。
    before: Option<Past>,
    like: Option<Origin>,
    made: Option<ask::Words>,
    /// 選ぶためだけに集めている物。選ばれるまで並べない。
    many: Option<Job<Candidate>>,
    pool: Vec<Candidate>,
    /// 混んでいて断られた言葉の尋ね直しと、それで届いた物。
    again: Option<Job<Option<Candidate>>>,
    late: Vec<Candidate>,
    pictures: bool,
    /// 尋ね直しても、読めない言葉が残ったか。
    missed: bool,
    choosing: Option<(Job<Vec<usize>>, Vec<Candidate>, Instant)>,
    /// AIが調べて見つけた物の番地と、選ぶ時にもう見せた物の番地。
    researched: HashSet<String>,
    judged: HashSet<String>,
    positions: HashMap<String, usize>,
}
impl Find {
    fn empty(text: &str, mut past: Past, now: Instant) -> Self {
        // 続きと分かる言葉の時だけ前の頼みとつなげる。ほかはAIが決めるまで、新しい頼みとして探す。
        let before = (!past.words.is_empty()).then(|| past.clone());
        if !words::follows(text) {
            past = Past::default()
        }
        past.words.push(text.to_owned());
        Self {
            text: text.to_owned(),
            rows: vec![],
            fit: vec![],
            changed: vec![],
            spoken: vec![],
            doing: (State::Searching, None),
            problem: None,
            past,
            start: now,
            net: false,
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
        }
    }
    /// 言葉で探し始める。`net` がfalseなら、公開の検索へつながない(試験用)。
    pub fn start(seeker: &Seeker, text: &str, past: Past, net: bool) -> Self {
        let mut f = Self::empty(text, past.clone(), Instant::now());
        f.net = net;
        f.ai = Some(seeker.seek(text, Some(&past), &[]));
        f.web(None, None);
        f
    }
    /// 一件に似た物を探し始める。`url` は元の一件。結果には出さない。
    pub fn like(seeker: &Seeker, text: &str, url: &str, like: ask::Like, net: bool) -> Self {
        let mut f = Self::empty(text, Past::default(), Instant::now());
        f.net = net;
        f.like = Some(Origin {
            url: url.into(),
            author: like.author.clone(),
            medium: like.medium,
        });
        f.ai = Some(seeker.seek_like(text, like));
        f.web(None, None);
        f
    }
    /// 探し始めてからの長さ。
    pub fn elapsed(&self) -> Duration {
        self.start.elapsed()
    }
    fn is_origin(&self, c: &Candidate) -> bool {
        self.like.as_ref().is_some_and(|l| l.url == c.link.url)
    }
    fn web(&mut self, ja: Option<String>, en: Option<String>) {
        if !self.net || self.public >= PUBLIC {
            return;
        }
        if let (None, Some(origin)) = (&ja, &self.like) {
            // 似た物は、AIの言葉が届くまで、作者と種類で探す。
            let author = &origin.author;
            let mut terms = Terms::split(author, author, origin.medium.into_iter().collect());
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
        let mut own = Terms::read(&self.past.words.join("。"));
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
                original: self.text.clone(),
                ja,
                en,
                media: own.media,
            },
            8,
        ));
    }
    fn add(&mut self, c: Candidate, ai: bool) {
        if self.is_origin(&c) {
            return;
        }
        let key = c.link.ref_key.clone();
        if ai {
            self.researched.insert(c.link.url.clone());
        }
        if let Some(&at) = self.positions.get(&key) {
            if ai && near(&c).is_some() && near(&self.rows[at]) != near(&c) {
                let found = self.rows[at].reference.found.get_or_insert_default();
                found.near = c.reference.found.and_then(|f: Found| f.near);
                self.changed.push(at);
            }
            return;
        }
        if self.past.shown.contains_key(&key) || (!ai && self.public >= PUBLIC) {
            return;
        }
        if !ai {
            self.public += 1
        }
        self.positions.insert(key.clone(), self.rows.len());
        self.past.shown.insert(key, title(&c).into());
        self.rows.push(c);
    }
    /// AIの言葉が届いた。続きか別の頼みかを決め、直した言葉で探し足し、選ぶ候補を集め始める。
    fn words(&mut self, made: ask::Words) {
        if let Some(before) = self.before.take() {
            let sure = words::follows(&self.text);
            if made.follow && !sure {
                self.past.words.splice(0..0, before.words);
                self.past.shown.extend(before.shown);
            }
        }
        if self.like.is_some() {
            // 次の「もっと静かなの」が、何に似た物だったかを受け継ぐ。
            self.past.words = vec![made.ja.clone()]
        }
        self.spoken = vec![made.ja.clone(), made.en.clone()];
        let (ja, en) = (made.ja.clone(), made.en.clone());
        self.made = Some(made);
        self.web(Some(ja), Some(en));
        let made = self.made.as_ref().unwrap();
        if self.net && !made.many_en.is_empty() {
            let media = if made.media.is_empty() {
                Terms::read(&self.past.words.join("。")).media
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
        let mut rows: Vec<Candidate> = vec![];
        let mut add = |c: &Candidate| {
            if rows.len() < POOL + PUBLIC && !rows.iter().any(|r| r.link.url == c.link.url) {
                rows.push(c.clone())
            }
        };
        // AIが調べた物、広く集めた物、公開の検索の物の順。
        let researched = |c: &&Candidate| self.researched.contains(&c.link.url);
        self.rows.iter().filter(researched).for_each(&mut add);
        for c in &self.pool {
            let shown = self.past.shown.contains_key(&c.link.ref_key)
                && !self.positions.contains_key(&c.link.ref_key);
            if !shown && !self.is_origin(c) {
                add(c)
            }
        }
        for c in self.rows.iter().filter(|c| !researched(c)) {
            if made.media.is_empty() || made.media.contains(&medium(c)) {
                add(c)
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
                && !self.past.shown.contains_key(key)
                && !self.is_origin(&c)
                && seen.insert(key.clone())
            {
                rows.push(c)
            }
        }
        self.judge(seeker, rows, now)
    }
    fn judge(&mut self, seeker: &Seeker, rows: Vec<Candidate>, now: Instant) {
        let Some(made) = &self.made else { return };
        if rows.is_empty() {
            return;
        }
        let words = if self.like.is_some() {
            made.ja.clone()
        } else {
            format!("{}({})", self.past.words.join("。"), made.ja)
        };
        let job = choose::choose(seeker.clone(), words, rows.clone());
        self.choosing = Some((job, rows, now));
    }
    /// 選び終わった後に、AIが調べて見つけた物も、合う物へ足す。
    fn lift(&mut self) {
        for c in &self.rows {
            let url = &c.link.url;
            if self.researched.contains(url)
                && !self.judged.contains(url)
                && !self.fit.iter().any(|f| f.link.url == *url)
            {
                self.fit.push(c.clone())
            }
        }
    }
    fn chosen(&mut self, order: Vec<usize>, rows: &[Candidate]) {
        let judged = rows.iter().map(|c| c.link.url.clone());
        self.judged
            .extend(judged.filter(|url| self.researched.contains(url)));
        for c in order.into_iter().filter_map(|i| rows.get(i)) {
            let key = c.link.ref_key.clone();
            self.past.shown.insert(key, title(c).into());
            self.fit.push(c.clone())
        }
    }
    fn event(&mut self, e: Event) {
        match e {
            Event::Words(made) => self.words(made),
            Event::Found(c) => self.add(c, true),
            Event::Past(p) => {
                self.past.conversation = p.conversation;
                if self.like.is_none() {
                    self.past.words = p.words
                }
                self.past.shown.extend(p.shown);
            }
            Event::Doing { state, host } => self.doing = (state, host),
            Event::Problem(e) => self.problem = Some(Problem::Ai(e)),
        }
    }
    pub fn done(&self) -> bool {
        self.ai.is_none()
            && self.web.iter().all(Vec::is_empty)
            && self.held.is_empty()
            && self.many.is_none()
            && self.again.is_none()
            && self.late.is_empty()
            && self.choosing.is_none()
    }
    /// 探すのをやめる。見つけた物は残る。
    pub fn stop(&mut self) {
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
    /// 届いた物を並べる。待たずに返るので、終わるまで繰り返し呼ぶ。
    pub fn poll(&mut self, seeker: Option<&Seeker>) {
        self.poll_at(seeker, Instant::now())
    }
    fn poll_at(&mut self, seeker: Option<&Seeker>, now: Instant) {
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
            if self.again.is_none() && self.choosing.is_none() && !self.late.is_empty() {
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
        if self.missed && self.done() && self.problem.is_none() && self.fit.len() < 10 {
            self.problem = Some(Problem::Busy)
        }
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

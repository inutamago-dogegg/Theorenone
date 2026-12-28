//! 作品内の時点の記録、比較と復元。
pub use crate::shared::{Error, Files, Result, replace_file};
#[cfg(unix)]
use crate::sync;
use crate::{
    shared::{At, ensure_dir, json, local, optional, step},
    state::{self, State},
};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
};
#[cfg(test)]
mod single;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
#[path = "history/disk.rs"]
mod disk;
use disk::*;
mod branches;
pub(crate) use branches::Target;
pub use branches::{Addition, Branch, BranchError};
mod imports;
mod objects;
pub use objects::{Change, Hit, ObjectEvent, Occurrence, Recent, Search, SearchStep, Take};
mod locking;
#[path = "history/maintenance.rs"]
mod maintenance;
mod verify;
pub use maintenance::discard;
#[cfg(all(test, feature = "store"))]
#[path = "history/tests.rs"]
mod tests;

/// 時点を作った理由。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    Auto,
    Opened,
    Named,
    BeforeRestore,
    Restored,
    BeforeAi,
    Branch,
    Added,
    /// 本人が自分で保存した。
    Saved,
    /// 外で直された。
    External,
    #[serde(other)]
    Other,
}

/// 原文を含まない時点の記録。時刻は Unix ミリ秒。
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Point {
    pub id: String,
    pub time: u64,
    pub reason: Reason,
    pub branch: String,
    pub parent: Option<String>,
    pub from: Option<String>,
    request: Option<serde_json::Value>,
    files: Files,
}

/// 一覧の一行。壊れた時点も番号で示す。
#[derive(Debug)]
pub struct Entry {
    pub id: String,
    pub label: Option<String>,
    pub stamp: Option<String>,
    pub point: Result<Point>,
}

/// 開いたときに今の案を選んだ根拠。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choice {
    Recorded,
    Matching,
    Latest,
    First,
}

/// 自動記録の間隔と現在時刻。いずれもミリ秒。
pub struct Options {
    pub interval: u64,
    pub now: Arc<dyn Fn() -> u64 + Send + Sync>,
}
impl Default for Options {
    fn default() -> Self {
        Self {
            interval: 600_000,
            now: Arc::new(|| {
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as u64
            }),
        }
    }
}

/// 戻した原文と前後の番号。後の記録が遅れた場合も予約した番号を返す。
#[derive(Clone, Debug)]
pub struct Restored {
    /// 移った案に、さらに新しい読めない時点があるかもしれない。
    pub newer_unreadable: bool,
    pub before: String,
    pub before_stamp: String,
    pub after_stamp: String,
    pub after: String,
    pub raw: Files,
}

/// 保存と同じ列で操作する履歴。
#[derive(Clone)]
pub struct History(Arc<Session>);
struct Session {
    verification: verify::Verification,
    lock: Box<dyn Fn() -> Result<File> + Send + Sync>,
    ephemeral: fn(&str) -> bool,
    dir: PathBuf,
    options: Options,
    branch: Mutex<Option<String>>,
    last: Mutex<Option<LastRecord>>,
    pending: Mutex<Option<Point>>,
    /// 記録できなかった形と、そのときの案。
    /// ロックを取れずに後回しにした形。案ごとに、一番新しい物を一つ持つ。
    deferred: Mutex<Vec<(Option<String>, Files)>>,
}

struct LastRecord {
    branch: String,
    id: String,
    start: u64,
}

/// 保存とは独立した読み取り用の写し。
pub struct Reader {
    points: Mutex<std::collections::VecDeque<Arc<Point>>>,
    branch: Option<String>,
    dir: PathBuf,
    ephemeral: fn(&str) -> bool,
    disk: Disk,
    missing: bool,
}

fn order(a: &str, b: &str) -> std::cmp::Ordering {
    serial(a).cmp(&serial(b)).then_with(|| a.cmp(b))
}
fn hashes(ephemeral: fn(&str) -> bool, raw: &Files) -> Files {
    raw.iter()
        .filter(|(k, _)| !ephemeral(k))
        .map(|(k, v)| (k.clone(), digest(v)))
        .collect()
}

fn check_dir(dir: &Path) -> Result<()> {
    let parent = dir
        .parent()
        .ok_or_else(|| Error::Invalid(dir.display().to_string()))?;
    local(parent)?;
    if local(dir)?.is_none() {
        ensure_dir(dir)?
    }
    Ok(())
}
fn chronological(a: &Point, b: &Point) -> std::cmp::Ordering {
    a.time.cmp(&b.time).then_with(|| order(&a.id, &b.id))
}
/// 比較対象の原文から版の印を作る。
pub fn stamp(ephemeral: fn(&str) -> bool, raw: &Files) -> String {
    state::mark(&hashes(ephemeral, raw))
}
impl History {
    /// 履歴を置くフォルダと比較から除く名前を指定する。
    pub fn new(dir: &Path, ephemeral: fn(&str) -> bool, options: Options) -> Self {
        let path = dir.to_owned();
        Self::with_lock(dir, dir.join("lock"), ephemeral, options, move || {
            check_dir(&path)?;
            let lock = path.join("lock");
            local(&lock)?;
            let file = File::options()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(&lock)
                .at(&lock)?;
            locking::acquire(file, &lock)
        })
    }
    pub(crate) fn with_lock(
        dir: &Path,
        lock_path: PathBuf,
        ephemeral: fn(&str) -> bool,
        options: Options,
        lock: impl Fn() -> Result<File> + Send + Sync + 'static,
    ) -> Self {
        Self(Arc::new(Session {
            dir: dir.into(),
            ephemeral,
            options,
            lock: Box::new(lock),
            verification: verify::Verification::new(lock_path),
            branch: Mutex::new(None),
            last: Mutex::new(None),
            pending: Mutex::new(None),
            deferred: Mutex::new(Vec::new()),
        }))
    }
    #[cfg(feature = "store")]
    pub(crate) fn same(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
    fn lock(&self) -> Result<File> {
        self.check_busy()?;
        (self.0.lock)()
    }
    fn load(&self, fresh: bool) -> Result<Disk> {
        check_dir(&self.0.dir)?;
        let disk = Disk::scan(&self.0.dir, fresh)?;
        Ok(self.0.verification.collect(disk))
    }
    /// 下書きの印で未完の復元を照合し、開いた時点を残す。
    /// 履歴のロック、読み込み、記録に失敗すると Err。状態の読み取り失敗は警告に残す。
    pub fn open(&self, raw: &Files, text: Option<&str>) -> Result<Choice> {
        let lock = self.lock()?;
        let mut choice = Choice::First;
        // 読めない記録は呼び出し側が原文を退避できるよう、ここでは書き換えない。
        self.open_locked(lock, raw, text.map(State::parse).transpose(), &mut choice)?;
        Ok(choice)
    }
    pub(crate) fn open_locked(
        &self,
        lock: File,
        raw: &Files,
        state: Result<Option<State>>,
        choice: &mut Choice,
    ) -> Result<()> {
        let mut d = self.load(false)?;
        let snapshot = d.verification_names();

        let recorded = state
            .as_ref()
            .ok()
            .and_then(|s| s.as_ref())
            .and_then(|s| s.branch.as_ref());
        let current = hashes(self.0.ephemeral, raw);
        if let Some(p) = d.catalog.intent.clone()
            && p.reason == Reason::Branch
            && p.id == p.branch
            && serial(&p.id).is_some()
            && Some(&p.id) == recorded
            && !d.catalog.points.iter().any(|q| q.id == p.id)
            && d.catalog.points.iter().any(|q| {
                Some(&q.id) == p.parent.as_ref()
                    && d.point(&self.0.dir, &q.id)
                        .is_ok_and(|parent| parent.files == p.files)
            })
        {
            d.writable()?;
            self.publish(&mut d, &p)?;
        }
        let mark = state::mark(&current);
        let points = &d.catalog.points;
        let branch = if let Some(b) = recorded.filter(|b| points.iter().any(|p| &p.branch == *b)) {
            *choice = Choice::Recorded;
            Some(b.clone())
        } else if let Some(p) = points
            .iter()
            .rev()
            .find(|p| d.catalog.stamps[&p.id] == mark)
        {
            *choice = Choice::Matching;
            Some(p.branch.clone())
        } else if let Some(p) = points.last() {
            *choice = Choice::Latest;
            Some(p.branch.clone())
        } else {
            None
        };
        *self.0.branch.lock().unwrap() = branch;

        d.writable()?;
        put(&self.0.dir, ".gitignore", b"*\n")?;
        if let Some(p) = d.catalog.intent.take()
            && serial(&p.id).is_some()
            && p.files == current
            && Some(&p.branch) == recorded
            && p.reason == Reason::Restored
            && *choice == Choice::Recorded
            && !points.iter().any(|q| q.id == p.id)
            && points
                .iter()
                .rev()
                .find(|q| q.branch == p.branch)
                .is_some_and(|q| Some(&q.id) == p.parent.as_ref())
        {
            *self.0.pending.lock().unwrap() = Some(p);
        }
        if let Err(e) = state {
            self.0.verification.warn("state.json", e);
        }
        self.record(&mut d, raw, Reason::Opened, None)?;

        drop(lock);
        if let Err(e) = self.0.verification.start(&self.0.dir, snapshot) {
            self.0.verification.warn("verification", e);
        }
        Ok(())
    }
    /// 同じ履歴を共有する間、壊れた名前ごとに一度だけ、発見順に一件取り出す。
    pub fn take_warning(&self) -> Option<Error> {
        self.0.verification.take_warning()
    }
    /// 現在の案の番号を返す。
    pub fn branch(&self) -> Option<String> {
        self.0.branch.lock().unwrap().clone()
    }
    /// 記録されている案を照合して依頼の結果を調べる。
    /// ロックや照合に失敗すると Err。
    pub fn request_status(
        &self,
        text: Option<&str>,
        id: &str,
        time: Option<u64>,
    ) -> Result<state::RequestStatus> {
        let _lock = self.lock()?;
        self.status_locked(text.map(State::parse).transpose(), id, time)
    }
    pub(crate) fn status_locked(
        &self,
        state: Result<Option<State>>,
        id: &str,
        time: Option<u64>,
    ) -> Result<state::RequestStatus> {
        let d = self.load(true)?;
        if let Some(reply) = d.added(id, None, None)? {
            return Ok(state::RequestStatus::Confirmed(reply));
        }
        let status = State::request_status(
            state,
            |b| d.catalog.points.iter().any(|p| p.branch == b),
            id,
            time,
        )?;
        if !d.catalog.broken.is_empty() && status == state::RequestStatus::NotConfirmed {
            return Ok(state::RequestStatus::Unknown);
        }
        Ok(status)
    }
    /// 束を展開せず、最新時点の印を読む。索引の破損時は再構築する。
    /// 履歴を走査できない場合や新版なら Err。
    pub fn last_stamp(&self) -> Result<Option<String>> {
        if local(&self.0.dir)?.is_none() {
            return Ok(None);
        }
        let d = self.load(false)?;
        d.writable()?;
        Ok(d.catalog
            .points
            .last()
            .map(|p| d.catalog.stamps[&p.id].clone()))
    }
    /// 編集後に間隔を見て自動で記録する。
    /// ロックや自動記録に失敗すると Err。
    pub fn auto(&self, raw: &Files) -> Result<String> {
        self.auto_with(raw, || None)
    }
    pub(crate) fn auto_with(
        &self,
        raw: &Files,
        read: impl FnOnce() -> Option<Files>,
    ) -> Result<String> {
        let result = self.auto_inner(raw, read);
        if matches!(result, Err(Error::Busy(..))) {
            let branch = self.branch();
            let mut deferred = self.0.deferred.lock().unwrap();
            deferred.retain(|(b, _)| *b != branch);
            deferred.push((branch, raw.clone()));
        }
        result
    }
    fn auto_inner(&self, raw: &Files, read: impl FnOnce() -> Option<Files>) -> Result<String> {
        self.check_busy()?;
        let branch = self.branch();
        if self.0.pending.lock().unwrap().is_none() && self.0.deferred.lock().unwrap().is_empty() {
            let mut last = self.0.last.lock().unwrap();
            if let Some(record) = last.as_mut()
                && Some(&record.branch) == branch.as_ref()
            {
                let now = (self.0.options.now)();
                record.start = now.min(record.start);
                if now - record.start < self.0.options.interval {
                    return Ok(record.id.clone());
                }
            }
        }
        self.capture(raw, Reason::Auto, None, true, read)
    }

    /// 間隔によらず今の形を残す。名前があれば時点に付ける。
    /// ロック、時点や名前の書き込みに失敗すると Err。
    pub fn save(&self, raw: &Files, reason: Reason, name: Option<String>) -> Result<String> {
        self.capture(raw, reason, name, false, || None)
    }
    fn flush_deferred(&self, d: &mut Disk) -> Result<()> {
        // 書けた物から外す。途中で失敗しても、残りは次の機会まで持ち続ける。
        loop {
            let Some((branch, raw)) = self.0.deferred.lock().unwrap().first().cloned() else {
                return Ok(());
            };
            let to = branch.clone().or_else(|| self.branch());
            self.record_in(d, to, &raw, Reason::Auto, None)?;
            self.0
                .deferred
                .lock()
                .unwrap()
                .retain(|(b, files)| *b != branch || *files != raw);
        }
    }
    /// 後回しにした形があるか。
    #[cfg(feature = "store")]
    pub(crate) fn has_deferred(&self) -> bool {
        !self.0.deferred.lock().unwrap().is_empty()
    }
    /// 後回しにした形だけを、ロックを持ったまま残す。
    #[cfg(feature = "store")]
    pub(crate) fn record_deferred(&self, _lock: File) -> Result<()> {
        let mut d = self.load(false)?;
        self.flush_deferred(&mut d)
    }
    pub(crate) fn capture(
        &self,
        raw: &Files,
        reason: Reason,
        name: Option<String>,
        use_interval: bool,
        read: impl FnOnce() -> Option<Files>,
    ) -> Result<String> {
        let lock = self.lock()?;
        self.capture_locked(lock, raw, reason, name, use_interval, read)
    }
    /// `read` もロックを持ったまま呼ぶ。Store につないだ履歴のロックは、作品の保存と同じ物。
    pub(crate) fn capture_locked(
        &self,
        _lock: File,
        raw: &Files,
        reason: Reason,
        name: Option<String>,
        use_interval: bool,
        read: impl FnOnce() -> Option<Files>,
    ) -> Result<String> {
        let mut d = self.load(false)?;
        self.flush_deferred(&mut d)?;
        if use_interval && self.0.pending.lock().unwrap().is_none() {
            let previous = self
                .0
                .last
                .lock()
                .unwrap()
                .as_ref()
                .map(|last| last.id.clone());
            let branch = self.branch();
            if let Some(p) = d
                .catalog
                .points
                .iter()
                .rev()
                .find(|p| Some(&p.branch) == branch.as_ref())
                && let Some(elapsed) = (self.0.options.now)().checked_sub(p.time)
                && elapsed < self.0.options.interval
                && previous.as_ref() != Some(&p.id)
            {
                d.writable()?;
                if d.rebuilt {
                    d.index(&self.0.dir)?;
                }
                *self.0.last.lock().unwrap() = Some(LastRecord {
                    branch: p.branch.clone(),
                    id: p.id.clone(),
                    start: p.time,
                });
                return Ok(p.id.clone());
            }
        }
        let current = read();
        self.record(&mut d, current.as_ref().unwrap_or(raw), reason, name)
    }

    fn store_pack(&self, d: &mut Disk, id: &str, files: &Files, raw: &Files) -> Result<()> {
        let dir = &self.0.dir;
        let mut new = Files::new();
        for (k, h) in files {
            if !d.catalog.packs.contains_key(h) {
                new.entry(h.clone()).or_insert_with(|| raw[k].clone());
            }
        }
        if !new.is_empty() {
            d.add(dir, format!("{id}.pack"), "pack", &new)?;
            for h in new.into_keys() {
                d.catalog.packs.insert(h, id.to_owned());
            }
        }

        Ok(())
    }
    /// 元の記録の鍵を使い、同じ復旧点を一度だけ取り込む。
    /// ロック、記録、目印の照合に失敗すると Err。
    pub fn import(
        &self,
        raw: &Files,
        time: u64,
        reason: Reason,
        name: Option<String>,
        key: &str,
    ) -> Result<String> {
        let _lock = self.lock()?;
        let hash = digest(key);
        let dir = &self.0.dir;
        check_dir(dir)?;
        let known = imports::read(dir);
        if let Ok(keys) = &known
            && let Some(id) = keys.get(&hash)
        {
            return Ok(id.clone());
        }
        let mut d = self.load(true)?;
        d.writable()?;
        let uncertain = matches!(known, Err(Error::Corrupt(_)));
        let mut keys = imports::recover(self, known, &d.catalog.points)?;
        if let Some(id) = keys.get(&hash) {
            return Ok(id.clone());
        }
        if uncertain {
            return Err(Error::Corrupt(dir.join("imports").display().to_string()));
        }
        let source = format!("import:{hash}");
        let branch = self
            .branch()
            .or_else(|| d.catalog.points.last().map(|p| p.branch.clone()));
        let parent = d
            .catalog
            .points
            .iter()
            .rev()
            .find(|p| Some(&p.branch) == branch.as_ref() && p.time <= time)
            .map(|p| p.id.clone());
        let id = d.next()?;
        let files = hashes(self.0.ephemeral, raw);
        let mark = state::mark(&files);
        let point = Point {
            id: id.clone(),
            time,
            reason,
            branch: branch.unwrap_or_else(|| id.clone()),
            parent,
            from: None,
            files,
            request: Some(
                serde_json::json!({"id":source,"time":time,"body":format!("sha256:{hash}"),"stamp":mark,"result":id}),
            ),
        };
        put(dir, ".gitignore", b"*\n")?;
        self.store_pack(&mut d, &id, &point.files, raw)?;
        // 時点の公開を最後にし、途中終了で名前だけが抜けるのを防ぐ。
        if let Some(label) = name {
            d.write_label(dir, &id, Some(label))?;
        }
        self.publish(&mut d, &point)?;
        *self.0.branch.lock().unwrap() = Some(point.branch);
        keys.insert(hash, id.clone());
        imports::write(dir, &keys)?;
        Ok(id)
    }
    fn publish(&self, d: &mut Disk, p: &Point) -> Result<()> {
        let dir = &self.0.dir;
        if !d.catalog.points.iter().any(|q| q.id == p.id) {
            d.add(dir, format!("{}.point", p.id), "point", p)?;
            d.insert(p.clone());
            d.catalog.points.sort_by(chronological);
        }
        d.catalog.intent = None;
        d.index(dir)
    }

    fn record(
        &self,
        d: &mut Disk,
        raw: &Files,
        reason: Reason,
        name: Option<String>,
    ) -> Result<String> {
        self.record_in(d, self.branch(), raw, reason, name)
    }
    fn record_in(
        &self,
        d: &mut Disk,
        mut branch: Option<String>,
        raw: &Files,
        reason: Reason,
        name: Option<String>,
    ) -> Result<String> {
        d.writable()?;
        let dir = &self.0.dir;
        if d.catalog.points.is_empty() {
            put(dir, ".gitignore", b"*\n")?;
        }
        let pending = self.0.pending.lock().unwrap().clone();
        if let Some(p) = pending.as_ref() {
            d.catalog.last = d.catalog.last.max(serial(&p.id).unwrap());
            self.publish(d, p)?;
            *self.0.pending.lock().unwrap() = None;
        }
        let now = (self.0.options.now)();
        if branch.is_none() {
            branch = d.catalog.points.last().map(|p| p.branch.clone());
            *self.0.branch.lock().unwrap() = branch.clone();
        }
        let last = d
            .catalog
            .points
            .iter()
            .rev()
            .find(|p| Some(&p.branch) == branch.as_ref());

        let files = hashes(self.0.ephemeral, raw);
        let time = last.map_or(now, |p| now.max(p.time));
        let parent = last.map(|p| p.id.clone());
        let mut matching = last.filter(|p| {
            d.catalog.stamps[&p.id] == state::mark(&files)
                && !d.damaged.contains(&p.id)
                // 自動の記録の直後でも、本人が保存したことは残す。
                && (reason != Reason::Saved || p.reason == Reason::Saved)
        });
        // 写しを作った後に壊れていたら、同じ中身でも新しい時点を残す。
        if let Some(p) = matching
            && let Err(e) = d.point(dir, &p.id)
        {
            if matches!(e, Error::Newer(_)) {
                return Err(e);
            }
            self.0.verification.warn(&format!("{}.point", p.id), e);
            matching = None;
        }
        let id = if let Some(p) = matching {
            let id = p.id.clone();
            if reason == Reason::Opened || d.rebuilt {
                d.index(dir)?
            }
            id
        } else {
            let id = d.next()?;
            self.store_pack(d, &id, &files, raw)?;
            let p = Point {
                id: id.clone(),
                time,
                reason,
                branch: branch.clone().unwrap_or_else(|| id.clone()),
                parent,
                from: None,
                request: None,
                files,
            };
            let result = self.publish(d, &p);
            if branch.is_none() && (result.is_ok() || d.catalog.points.iter().any(|q| q.id == id)) {
                *self.0.branch.lock().unwrap() = Some(p.branch)
            }
            result?;
            id
        };
        if let Some(p) = d.catalog.points.iter().find(|p| p.id == id) {
            *self.0.last.lock().unwrap() = Some(LastRecord {
                branch: p.branch.clone(),
                id: id.clone(),
                start: p.time.min(now),
            });
        }
        if let Some(name) = name {
            d.label(dir, &id, Some(name))?
        }
        Ok(id)
    }

    /// 時点の名前を変更する。None なら外す。
    /// 番号がない場合や名前を更新できない場合は Err。
    pub fn label(&self, id: &str, name: Option<String>) -> Result<()> {
        let _lock = self.lock()?;
        self.load(false)?.label(&self.0.dir, id, name)
    }

    /// 別スレッドで使える読み取り用の写しを開く。
    /// フォルダもロックも作らない。
    /// 履歴がまだなければ空の写しを返し、`Reader::missing` が true になる。
    /// 写しを作れない場合は Err。
    pub fn reader(&self) -> Result<Reader> {
        let dir = &self.0.dir;
        let parent = dir
            .parent()
            .ok_or_else(|| Error::Invalid(dir.display().to_string()))?;
        let missing = local(parent)?.is_none() || local(dir)?.is_none();
        let disk = if missing {
            Disk::default()
        } else {
            self.0.verification.snapshot(dir)?
        };
        // 新しい版の時点があっても、読める物は見せる。
        let disk = self.0.verification.collect(disk);
        Ok(Reader {
            points: Mutex::default(),
            branch: self.branch(),
            dir: self.0.dir.clone(),
            ephemeral: self.0.ephemeral,
            disk,
            missing,
        })
    }

    /// 現在の下書きを残す。返した値は確定または破棄までロックを保持する。
    /// ロック、状態や指定時点の読み込み、復元の準備に失敗すると Err。
    pub fn prepare(&self, current: &Files, text: Option<&str>, id: &str) -> Result<Prepared> {
        let lock = self.lock()?;
        self.prepare_locked(
            lock,
            current,
            text.map(State::parse).transpose()?,
            Target::Restore(id),
            |_| Ok(()),
        )
    }
    pub(crate) fn prepare_locked(
        &self,
        lock: File,
        current: &Files,
        state: Option<State>,
        target: Target<'_>,
        validate: impl FnOnce(&Files) -> Result<()>,
    ) -> Result<Prepared> {
        let reservation = locking::Reservation::new(&self.0.dir)?;
        let mut state = state.unwrap_or_else(State::new_record);
        let mut d = self.load(false)?;
        d.writable()?;
        let dir = &self.0.dir;
        let branch = self
            .branch()
            .ok_or_else(|| Error::Unknown("branch".into()))?;
        if let Some(other) = state.branch()
            && other != branch
            && d.catalog.points.iter().any(|p| p.branch == other)
        {
            return Err(Error::Changed("state.json".into()));
        }
        let source = match &target {
            Target::Restore(id) => {
                if d.catalog
                    .points
                    .iter()
                    .any(|p| p.id == *id && p.branch != branch)
                {
                    return Err(Error::Unknown((*id).into()));
                }
                Some((*id).to_owned())
            }
            Target::Switch(id) => {
                let head = d.active(id)?;
                let readable = d
                    .catalog
                    .points
                    .iter()
                    .rev()
                    .find(|p| p.branch == *id && !d.damaged.contains(&p.id))
                    .ok_or_else(|| Error::Corrupt(head.id.clone()))?;
                Some(readable.id.clone())
            }
            Target::Fork(from, _) => from.map(str::to_owned),
        };
        let mut raw = match &source {
            Some(id) => d.get(dir, id, None)?,
            None => current.clone(),
        };
        let ephemeral = self.0.ephemeral;
        raw.retain(|k, _| !ephemeral(k));
        let views: Files = current
            .iter()
            .filter(|(k, _)| ephemeral(k))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let incoming = if let Target::Switch(id) = &target {
            state.views.remove(*id)
        } else {
            None
        };
        raw.extend(
            incoming
                .unwrap_or_else(|| views.clone())
                .into_iter()
                .filter(|(k, _)| ephemeral(k)),
        );
        validate(&raw)?;
        let restore = matches!(&target, Target::Restore(_));
        if !restore {
            state.views.insert(branch.clone(), views);
        }
        self.flush_deferred(&mut d)?;
        let before = self.record(
            &mut d,
            current,
            if restore {
                Reason::BeforeRestore
            } else {
                Reason::Auto
            },
            None,
        )?;
        let files = hashes(ephemeral, &raw);
        let time = (self.0.options.now)().max(d.catalog.points.last().map_or(0, |p| p.time));
        let point = match target {
            Target::Switch(_) => d.point(dir, source.as_deref().unwrap())?,
            Target::Restore(id) => Point {
                id: if raw == *current {
                    before.clone()
                } else {
                    d.next()?
                },
                branch,
                parent: Some(before.clone()),
                from: Some(id.into()),
                time,
                reason: Reason::Restored,
                request: None,
                files,
            },
            Target::Fork(_, name) => {
                let id = d.next()?;
                d.set_branch(dir, &id, branches::LabelChange::Name(name))?;
                Point {
                    id: id.clone(),
                    branch: id,
                    parent: Some(source.unwrap_or_else(|| before.clone())),
                    from: None,
                    time,
                    reason: Reason::Branch,
                    request: None,
                    files,
                }
            }
        };
        state.branch = Some(point.branch.clone());
        let after = point.id.clone();
        let newer_unreadable = d
            .catalog
            .broken
            .iter()
            .chain(&d.damaged)
            .any(|id| serial(id) > serial(&after));
        let before_stamp = stamp(ephemeral, current);
        let after_stamp = state::mark(&point.files);
        d.catalog.intent = Some(point.clone());
        d.index(dir)?;

        Ok(Prepared {
            _lock: lock,
            _reservation: reservation,
            history: self.clone(),
            disk: d,
            point,
            restored: Restored {
                newer_unreadable,
                before,
                after,
                raw,
                before_stamp,
                after_stamp,
            },
            state: state.text(),
        })
    }
}
/// 一回の確定に使う原文と案。確定前に破棄した場合は開き直して照合する。
pub struct Prepared {
    _lock: File,
    _reservation: locking::Reservation,
    history: History,
    disk: Disk,
    point: Point,
    pub restored: Restored,
    pub state: String,
}
impl Prepared {
    /// 下書きと案の確定後に、復元後の時点を残す。
    /// 時点を公開できなければ Err。次の記録で再試行する。
    pub fn done(mut self) -> Result<()> {
        *self.history.0.branch.lock().unwrap() = Some(self.point.branch.clone());
        if let Err(e) = self.history.publish(&mut self.disk, &self.point) {
            *self.history.0.pending.lock().unwrap() = Some(self.point);
            return Err(e);
        }
        Ok(())
    }
}
impl Reader {
    fn point(&self, id: &str) -> Result<Arc<Point>> {
        let mut points = self.points.lock().unwrap();
        let point = if let Some(i) = points.iter().position(|p| p.id == id) {
            points.remove(i).unwrap()
        } else {
            Arc::new(self.disk.point(&self.dir, id)?)
        };
        points.push_front(Arc::clone(&point));
        points.truncate(4);
        Ok(point)
    }

    /// 時刻順に時点と名前を返す。時刻の読めない時点は、番号が一つ前の時点の次に置く。
    pub fn list(&self) -> Vec<Entry> {
        let c = &self.disk.catalog;
        let entry = |id: &String, point| Entry {
            id: id.clone(),
            label: self.disk.labels.points.get(id).cloned(),
            stamp: c.stamps.get(id).cloned(),
            point,
        };
        let mut list: Vec<_> = c
            .points
            .iter()
            .map(|p| {
                let point = if !self.disk.damaged.contains(&p.id) {
                    Ok(p.clone())
                } else {
                    Err(Error::Corrupt(p.id.clone()))
                };
                entry(&p.id, point)
            })
            .collect();
        let mut broken: Vec<_> = c.broken.iter().collect();
        broken.sort_by(|a, b| order(a, b));
        for id in broken {
            let at = (0..list.len())
                .filter(|&i| order(&list[i].id, id).is_lt())
                .max_by(|&i, &j| order(&list[i].id, &list[j].id))
                .map_or(0, |i| i + 1);
            list.insert(at, entry(id, Err(Error::Corrupt(id.clone()))));
        }
        list
    }
    /// 指定した名前の原文を読む。None なら全部。
    /// 指定時点や必要な束を読めなければ Err。
    pub fn read(&mut self, id: &str, names: Option<&BTreeSet<String>>) -> Result<Files> {
        let point = self.point(id)?;
        self.disk.contents(&self.dir, &point, names)
    }
    /// 履歴がまだ一度も作られていないか。
    pub fn missing(&self) -> bool {
        self.missing
    }
    /// 時点にある名前だけを返す。中身の束は読まない。
    /// 時点がない場合や記録を読めない場合は Err。
    pub fn names(&self, id: &str) -> Result<BTreeSet<String>> {
        Ok(self.point(id)?.files.keys().cloned().collect())
    }
    /// 二時点、または時点と現在の原文で異なる名前を返す。
    /// 比較する時点や必要な束の情報がなければ Err。
    pub fn diff(&self, id: &str, other: Against<'_>) -> Result<BTreeSet<String>> {
        let find = |key: &str| {
            let c = &self.disk.catalog;
            let p = self.point(key)?;
            if p.files.values().any(|h| !c.packs.contains_key(h)) {
                return Err(Error::Corrupt(key.into()));
            }
            Ok(p)
        };
        let a = find(id)?;
        let (point, current);
        let b = match other {
            Against::Point(key) => {
                point = find(key)?;
                &point.files
            }
            Against::Current(raw) => {
                current = hashes(self.ephemeral, raw);
                &current
            }
        };
        let a = &a.files;
        Ok(a.keys()
            .chain(b.keys())
            .filter(|k| a.get(*k) != b.get(*k))
            .cloned()
            .collect())
    }
}

/// 比較先の番号または現在の原文。
pub enum Against<'a> {
    Point(&'a str),
    Current(&'a Files),
}

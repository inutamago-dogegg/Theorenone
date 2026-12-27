use super::*;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{LazyLock, Mutex},
};
use theocore::history as hc;
mod pending;

use std::{
    collections::VecDeque,
    sync::Arc,
    time::{Duration, Instant},
};

#[derive(Clone)]
pub(super) struct Adapter(hc::History, Arc<Mutex<VecDeque<Write>>>, PathBuf);
static SESSIONS: LazyLock<Mutex<HashMap<PathBuf, Adapter>>> = LazyLock::new(Default::default);

#[derive(PartialEq)]
enum Write {
    Open(String, Option<String>),
    Save(String, hc::Reason),
    Kept(pending::Record),
}

impl Adapter {
    // Avoid the core's lock wait and its second, unkeyed deferred Auto when
    // another writer already owns the file. History still locks every commit.
    fn occupied(&self) -> bool {
        let path = self.2.with_extension("").join("lock");
        if !path.symlink_metadata().is_ok_and(|m| m.is_file()) {
            return false;
        }
        fs::File::options()
            .read(true)
            .write(true)
            .open(path)
            .is_ok_and(|file| matches!(file.try_lock(), Err(fs::TryLockError::WouldBlock)))
    }

    fn keep(&self, item: Write) -> Write {
        let (text, reason) = match &item {
            Write::Open(text, _) => (text, hc::Reason::Opened),
            Write::Save(text, reason) => (text, *reason),
            Write::Kept(_) => return item,
        };
        pending::Record::keep(&self.2, text, reason)
            .map(Write::Kept)
            .unwrap_or(item)
    }

    fn replay(&self, queue: &mut VecDeque<Write>) -> Result<()> {
        while let Some(item) = queue.front() {
            let result = match item {
                Write::Open(text, state) => self.0.open(&files(text), state.as_deref()).map(drop),
                Write::Save(text, why) => self.0.save(&files(text), *why, None).map(drop),
                Write::Kept(record) => record.publish(self),
            }
            .map_err(error);
            // Only Busy is worth repeating. Anything else would block every later record.
            if result.is_err()
                && !matches!(result, Err(Failure::Busy))
                && matches!(item, Write::Kept(_))
            {
                // A disk copy survives even if import failed. Let the current write proceed.
                queue.pop_front();
                continue;
            }
            if !matches!(result, Err(Failure::Busy)) {
                queue.pop_front();
            }
            result?;
        }
        Ok(())
    }

    fn write<T>(
        &self,
        work: impl FnOnce() -> hc::Result<T>,
        retry: impl FnOnce() -> Write,
    ) -> Result<T> {
        let mut queue = self.1.lock().unwrap();
        let result = if self.occupied() {
            Err(Failure::Busy)
        } else {
            self.replay(&mut queue).and_then(|_| work().map_err(error))
        };
        if matches!(result, Err(Failure::Busy)) {
            let item = self.keep(retry());
            let kept = matches!(item, Write::Kept(_));
            if queue.back() != Some(&item) {
                queue.push_back(item);
            }
            if kept {
                return Err(Failure::Queued);
            }
        }
        result
    }
}

pub(super) fn flush(deadline: Instant) -> bool {
    let pending = SESSIONS.lock().unwrap().values().cloned().collect();
    drain(pending, deadline)
}
fn drain(mut pending: Vec<Adapter>, deadline: Instant) -> bool {
    while !pending.is_empty() && Instant::now() < deadline {
        pending.retain(|h| {
            if Instant::now() >= deadline {
                return true;
            }
            let mut q = h.1.lock().unwrap();
            if q.is_empty() {
                return false;
            }
            (h.occupied() || h.replay(&mut q).is_err())
                && q.iter().any(|w| !matches!(w, Write::Kept(_)))
        });
        if !pending.is_empty() {
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    pending.is_empty()
}

pub(super) fn clear() {
    SESSIONS.lock().unwrap().clear();
}

const SCORE: &str = "project.music";
fn files(score: &str) -> hc::Files {
    hc::Files::from([(SCORE.into(), score.into())])
}
fn score(raw: &hc::Files) -> Result<String> {
    raw.get(SCORE).cloned().ok_or(Failure::Broken)
}
fn error(e: hc::Error) -> Failure {
    use hc::Error::*;
    match e {
        Busy(..) => Failure::Busy,
        Stale { .. } | Changed(_) | RequestMismatch | RequestExpired => Failure::Changed,
        Invalid(_) | Unknown(_) | Missing(..) | Corrupt(_) | Newer(_) | Link(_) => Failure::Broken,
        Full(..) | Denied(..) | Io(..) | Stopped | RequestTooLarge => Failure::Failed,
    }
}
impl History for Adapter {
    type Ticket = (hc::Prepared, Self);
    fn at(dir: &Path) -> Self {
        // root は起動時に固定した絶対パス。子は検証済み曲番号だけ。
        let mut sessions = SESSIONS.lock().unwrap();
        sessions
            .entry(dir.to_owned())
            .or_insert_with(|| {
                Self(
                    hc::History::new(dir, |_| false, hc::Options::default()),
                    Default::default(),
                    // A sibling outside the pack inventory, never a valid song number.
                    dir.with_extension("pending"),
                )
            })
            .clone() // Arc を共有。以降の I/O 中は表の鍵を持たない。
    }
    fn open(&self, text: &str, state: Option<&str>) -> Result<()> {
        pending::recover(self);
        self.write(
            || self.0.open(&files(text), state).map(drop),
            || Write::Open(text.into(), state.map(str::to_owned)),
        )
    }
    fn take_warning(&self) -> bool {
        let mut found = false;
        while self.0.take_warning().is_some() {
            found = true;
        }
        found
    }
    fn auto(&self, text: &str) -> Result<String> {
        self.write(
            || self.0.auto(&files(text)),
            || Write::Save(text.into(), hc::Reason::Auto),
        )
    }
    fn save(&self, text: &str, reason: Reason) -> Result<String> {
        let why = match reason {
            Reason::Saved => hc::Reason::Saved,
            Reason::BeforeAi => hc::Reason::BeforeAi,
            Reason::Other => hc::Reason::Other,
            Reason::BeforeRestore => hc::Reason::BeforeRestore,
            Reason::Restored => hc::Reason::Restored,
        };
        self.write(
            || self.0.save(&files(text), why, None),
            || Write::Save(text.into(), why),
        )
    }
    fn list(&self) -> Result<Vec<Entry>> {
        Ok(self
            .0
            .reader()
            .map_err(error)?
            .list()
            .into_iter()
            .map(|e| Entry {
                id: e.id,
                time: e.point.ok().map(|p| p.time),
                label: e.label,
                stamp: e.stamp,
            })
            .collect()) // 反転は dispatch の一回だけ
    }
    fn read(&self, id: &str) -> Result<String> {
        let mut reader = self.0.reader().map_err(error)?;
        score(&reader.read(id, None).map_err(error)?)
    }
    fn label(&self, id: &str, name: Option<String>) -> Result<()> {
        let mut queue = self.1.lock().unwrap();
        self.replay(&mut queue)?;
        self.0.label(id, name).map_err(error)
    }
    fn prepare(
        &self,
        current: &str,
        state: Option<&str>,
        id: &str,
    ) -> Result<Prepared<Self::Ticket>> {
        self.replay(&mut self.1.lock().unwrap())?;
        let ticket = self.0.prepare(&files(current), state, id).map_err(error)?;
        Ok(Prepared {
            before: ticket.restored.before.clone(),
            after: ticket.restored.after.clone(),
            score: score(&ticket.restored.raw)?,
            state: ticket.state.clone(),
            ticket: (ticket, self.clone()),
        })
    }
    fn done(ticket: Self::Ticket) -> Result<()> {
        let (ticket, h) = ticket;
        let text = score(&ticket.restored.raw)?;
        let mut q = h.1.lock().unwrap();
        ticket.done().map_err(|e| {
            let item = h.keep(Write::Save(text, hc::Reason::Auto));
            let kept = matches!(item, Write::Kept(_));
            q.push_front(item);
            if kept { Failure::Queued } else { error(e) }
        })
    }
    fn import(&self, text: &str, time: u64, name: Option<String>, key: &str) -> Result<String> {
        let mut queue = self.1.lock().unwrap();
        self.replay(&mut queue)?;
        let why = if name.is_some() {
            hc::Reason::Named
        } else {
            hc::Reason::Auto
        };
        self.0
            .import(&files(text), time, why, name, key)
            .map_err(error)
    }
    fn prune(&self, offset: i32) -> Result<usize> {
        let mut queue = self.1.lock().unwrap();
        self.replay(&mut queue)?;
        self.0.prune(offset).map_err(error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let root = std::env::temp_dir().join(number::unsaved());
            fs::create_dir(&root).unwrap();
            Self(root)
        }
        fn history(&self) -> Adapter {
            Adapter::at(
                &self
                    .0
                    .join("history")
                    .join(number::draft(&self.0.join("history"), "song").unwrap()),
            )
        }
        fn restart(&self) {
            SESSIONS
                .lock()
                .unwrap()
                .retain(|path, _| !path.starts_with(&self.0));
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            self.restart();
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn saved_before_ai_switch_and_partial_restore() {
        let t = Temp::new();
        let run = |action: &str, meta: Value, text: &str| {
            handle(&t.0, action, format!("{meta}\n{text}").as_bytes()).unwrap()
        };
        let song = json!({"draftKey":"song"});
        run("open", song.clone(), "first");
        for (reason, text) in [
            ("Saved", "first"),
            ("BeforeAi", "edited"),
            ("Other", "accepted"),
        ] {
            run("save", json!({"draftKey":"song","reason":reason}), text);
        }
        run("open", json!({"draftKey":"other"}), "different");
        let rows: Value = serde_json::from_slice(&run("list", song, "")).unwrap();
        assert_eq!(rows.as_array().unwrap().len(), 4);
        let h = t.history();
        let points = h.0.reader().unwrap().list();
        for (entry, why) in
            points
                .iter()
                .skip(1)
                .zip([hc::Reason::Saved, hc::Reason::BeforeAi, hc::Reason::Other])
        {
            assert_eq!(entry.point.as_ref().unwrap().reason, why);
        }
        run(
            "restore",
            json!({"draftKey":"song","id":rows[1]["id"],"partial":true,"base":0,"version":1,"length":3}),
            "nowexcerpt",
        );
        let draft: Value =
            serde_json::from_slice(&fs::read(t.0.join("draft.json")).unwrap()).unwrap();
        assert_eq!(draft["score"], "excerpt");
        let rows = h.list().unwrap();
        assert_eq!(h.read(&rows[rows.len() - 2].id).unwrap(), "now");
        assert_eq!(h.read(&rows.last().unwrap().id).unwrap(), "excerpt");
    }

    #[test]
    fn interrupted_after_draft_exchange() {
        let t = Temp::new();
        let h = t.history();
        h.open("first", None).unwrap();
        let p = h.prepare("latest", None, &h.list().unwrap()[0].id).unwrap();
        let owner = number::draft(&t.0.join("history"), "song").unwrap();
        let draft =
            json!({"base":0,"version":1,"takeOwner":owner,"score":p.score,"takeState":p.state});
        songs::draft(
            &t.0.join("draft.json"),
            &serde_json::to_vec(&draft).unwrap(),
        )
        .unwrap();
        let after = p.after.clone();
        drop(p);
        drop(h);
        t.restart();
        handle(&t.0, "open", b"{\"draftKey\":\"song\"}\nfirst").unwrap();
        assert_eq!(t.history().read(&after).unwrap(), "first");
    }

    #[test]
    fn damaged_point_and_unwritable_directory() {
        let t = Temp::new();
        let h = t.history();
        h.open("first", None).unwrap();
        let bad = h.save("bad", Reason::Other).unwrap();
        let good = h.save("good", Reason::Saved).unwrap();
        let root = t.0.join("history");
        let dir = root.join(number::draft(&root, "song").unwrap());
        fs::write(dir.join(format!("{bad}.point")), b"?").unwrap();
        drop(h);
        t.restart();
        let h = t.history();
        h.open("good", None).unwrap();
        assert!(h.take_warning());
        assert!(!h.take_warning());
        assert_eq!(h.read(&good).unwrap(), "good");
        assert!(
            h.list()
                .unwrap()
                .iter()
                .any(|e| e.id == bad && e.time.is_none())
        );
        let blocked = t.0.join("file");
        fs::write(&blocked, b"keep").unwrap();
        assert!(Adapter::at(&blocked).open("no", None).is_err());
        assert_eq!(fs::read(blocked).unwrap(), b"keep");
    }

    #[test]
    fn busy_then_timeout_then_success() {
        let t = Temp::new();
        let h = t.history();
        h.open("first", None).unwrap();
        let id = h.list().unwrap()[0].id.clone();
        t.restart();
        let other = t.history();
        other.open("first", None).unwrap();
        let ticket = h.prepare("latest", None, &id).unwrap();
        fs::write(&other.2, b"blocked").unwrap();
        assert!(matches!(other.auto("auto"), Err(Failure::Busy)));
        assert!(matches!(
            other.save("confirmed", Reason::BeforeAi),
            Err(Failure::Busy)
        ));
        let pending = other.clone();
        assert!(!bounded(Duration::from_millis(5), move |end| drain(
            vec![pending],
            end
        )));
        drop(ticket);
        let pending = other.clone();
        // 終了時の本番と同じ2秒。Windowsはファイルの置き換えを1秒余り断ることがある。
        assert!(bounded(Duration::from_secs(2), move |end| drain(
            vec![pending],
            end
        )));
        let rows = other.list().unwrap();
        assert_eq!(other.read(&rows[rows.len() - 2].id).unwrap(), "auto");
        assert_eq!(other.read(&rows.last().unwrap().id).unwrap(), "confirmed");
    }

    fn hold(dir: &Path) -> fs::File {
        fs::create_dir_all(dir).unwrap();
        let file = fs::File::create(dir.join("lock")).unwrap();
        file.try_lock().unwrap();
        file
    }

    #[test]
    fn crash_with_two_locked_songs() {
        let t = Temp::new();
        let root = t.0.join("history");
        let mut songs = Vec::new();
        for name in ["one", "two"] {
            let dir = root.join(number::draft(&root, name).unwrap());
            let lock = hold(&dir);
            let h = Adapter::at(&dir);
            for (action, reason, text) in [
                ("open", "", "start"),
                ("save", "Saved", "saved"),
                ("save", "BeforeAi", "before"),
                ("auto", "", "auto"),
            ] {
                let meta = json!({"draftKey":name,"reason":reason});
                handle(&t.0, action, format!("{meta}\n{name}-{text}").as_bytes()).unwrap();
            }
            let times: Vec<_> =
                h.1.lock()
                    .unwrap()
                    .iter()
                    .map(|w| match w {
                        Write::Kept(r) => r.time,
                        _ => panic!("missing copy"),
                    })
                    .collect();
            assert_eq!(times.len(), 4);
            songs.push((name, dir, lock, times));
        }
        t.restart();
        for (name, dir, lock, times) in songs {
            drop(lock);
            let h = Adapter::at(&dir);
            h.open("current", None).unwrap();
            let rows = h.0.reader().unwrap().list();
            assert_eq!(rows.len(), 5);
            for (i, (text, why)) in [
                ("start", hc::Reason::Opened),
                ("saved", hc::Reason::Saved),
                ("before", hc::Reason::BeforeAi),
                ("auto", hc::Reason::Auto),
            ]
            .into_iter()
            .enumerate()
            {
                let point = rows[i].point.as_ref().unwrap();
                assert_eq!((point.time, point.reason), (times[i], why));
                assert_eq!(h.read(&rows[i].id).unwrap(), format!("{name}-{text}"));
            }
            assert_eq!(h.read(&rows[4].id).unwrap(), "current");
            assert_eq!(fs::read_dir(&h.2).unwrap().count(), 0);
        }
    }

    #[test]
    fn restart_between_publication_index_and_cleanup() {
        for stage in 0..4 {
            let t = Temp::new();
            let h = t.history();
            let dir = h.2.with_extension("");
            let lock = hold(&dir);
            assert!(matches!(h.auto("old"), Err(Failure::Queued)));
            assert!(drain(
                vec![h.clone()],
                Instant::now() + Duration::from_secs(2)
            ));
            let path = fs::read_dir(&h.2).unwrap().next().unwrap().unwrap().path();
            let copy = fs::read(&path).unwrap();
            drop(lock);
            if stage > 0 {
                h.replay(&mut h.1.lock().unwrap()).unwrap();
                assert!(!path.exists());
                if stage < 3 {
                    fs::write(&path, copy).unwrap();
                }
                if stage == 1 {
                    fs::remove_file(dir.join("imports")).unwrap();
                }
            }
            drop(h);
            t.restart();
            let h = t.history();
            h.open("current", None).unwrap();
            let rows = h.list().unwrap();
            assert_eq!(rows.len(), 2);
            assert_eq!(h.read(&rows[0].id).unwrap(), "old");
            assert!(!path.exists());
        }
    }

    #[test]
    fn two_windows_share_copies() {
        let t = Temp::new();
        let a = t.history();
        t.restart();
        let b = t.history();
        let lock = hold(&a.2.with_extension(""));
        let barrier = std::sync::Barrier::new(2);
        std::thread::scope(|s| {
            for (h, text) in [(&a, "one"), (&b, "two")] {
                let start = &barrier;
                s.spawn(move || {
                    start.wait();
                    assert!(matches!(h.auto(text), Err(Failure::Queued)));
                });
            }
        });
        drop(lock);
        std::thread::scope(|s| {
            for h in [&a, &b] {
                let start = &barrier;
                s.spawn(move || {
                    start.wait();
                    pending::recover(h);
                });
            }
        });
        for h in [&a, &b] {
            h.replay(&mut h.1.lock().unwrap()).unwrap();
        }
        let mut texts: Vec<_> = a
            .list()
            .unwrap()
            .iter()
            .map(|e| a.read(&e.id).unwrap())
            .collect();
        texts.sort();
        assert_eq!(texts, ["one", "two"]);
        assert_eq!(fs::read_dir(&a.2).unwrap().count(), 0);
    }

    #[test]
    fn recovery_orders_equal_milliseconds_and_skips_a_busy_history() {
        let t = Temp::new();
        let h = t.history();
        let lock = hold(&h.2.with_extension(""));
        for (text, time) in [("first", 20), ("second", 20), ("older", 10)] {
            let mut r = pending::Record::keep(&h.2, text, hc::Reason::Saved).unwrap();
            r.time = time;
            fs::write(r.path(&h.2), serde_json::to_vec(&r).unwrap()).unwrap();
        }
        pending::recover(&h);
        assert_eq!(fs::read_dir(&h.2).unwrap().count(), 3);
        drop(lock);
        h.open("current", None).unwrap();
        let texts: Vec<_> = h
            .list()
            .unwrap()
            .iter()
            .map(|e| h.read(&e.id).unwrap())
            .collect();
        assert_eq!(texts, ["older", "first", "second", "current"]);
    }

    #[test]
    fn unknown_and_incomplete_copies_survive() {
        let t = Temp::new();
        let h = t.history();
        let keep = |text| {
            pending::Record::keep(&h.2, text, hc::Reason::Saved)
                .unwrap()
                .path(&h.2)
        };
        let bad = keep("broken");
        fs::write(&bad, b"{").unwrap();
        let future = keep("future");
        let mut data: Value = serde_json::from_slice(&fs::read(&future).unwrap()).unwrap();
        data["version"] = json!(2);
        fs::write(&future, data.to_string()).unwrap();
        let tmp = future.with_extension("tmp");
        fs::write(&tmp, b"{").unwrap();
        let valid = keep("ok");
        h.open("current", None).unwrap();
        assert_eq!(h.list().unwrap().len(), 2);
        assert!(bad.exists() && future.exists() && tmp.exists() && !valid.exists());
    }

    #[test]
    fn legacy_history_and_song_index_ignore_pending_sibling() {
        let t = Temp::new();
        let root = t.0.join("history");
        let path = t.0.join("a");
        fs::write(&path, b"song").unwrap();
        let id = number::open(&root, &path, b"song").unwrap();
        let dir = root.join(&id);
        let h = Adapter::at(&dir);
        h.open("first", None).unwrap();
        h.save("second", Reason::Saved).unwrap();
        assert!(!h.2.exists() && !dir.join("imports").exists());
        let copy = pending::Record::keep(&h.2, "old", hc::Reason::Auto)
            .unwrap()
            .path(&h.2);
        let old = hc::History::new(&dir, |_| false, hc::Options::default());
        old.open(&files("current"), None).unwrap();
        assert_eq!(old.reader().unwrap().list().len(), 3);
        handle(&t.0, "prune", b"{\"offset\":0}\n").unwrap();
        old.compact().unwrap();
        let moved = t.0.join("b");
        fs::rename(path, &moved).unwrap();
        assert_eq!(number::open(&root, &moved, b"song").unwrap(), id);
        let child = number::saved(&root, &id, &t.0.join("c"), b"other").unwrap();
        assert_eq!(number::originals(&root, &child).unwrap(), [child, id]);
        assert!(copy.exists());
        assert_eq!(fs::read_dir(&h.2).unwrap().count(), 1);
    }
}

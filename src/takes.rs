mod core;
use std::{
    sync::{
        Once, RwLock, RwLockReadGuard,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};

static CLOSING: AtomicBool = AtomicBool::new(false);
static ACTIVE: RwLock<()> = RwLock::new(());

/// Closing waits only for requests that write a song, its draft, or its record.
/// A long render or a running assistant must not use up the time to record.
pub fn admit(
    path: &str,
) -> std::result::Result<Option<RwLockReadGuard<'static, ()>>, &'static str> {
    const LATE: &str = "Theorenoneを終了しています";
    let writes = path.starts_with("/moments/") || path.starts_with("/takes/") || path.starts_with("/songs/") || path.starts_with("/records/");
    let guard = if writes {
        Some(ACTIVE.try_read().map_err(|_| LATE)?)
    } else {
        None
    };
    if CLOSING.load(Ordering::Acquire) {
        return Err(LATE);
    }
    Ok(guard)
}

fn bounded(limit: Duration, work: impl FnOnce(Instant) -> bool + Send + 'static) -> bool {
    let deadline = Instant::now() + limit;
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(work(deadline));
    });
    rx.recv_timeout(deadline.saturating_duration_since(Instant::now())).unwrap_or(false)
}

pub fn shutdown() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        CLOSING.store(true, Ordering::Release);
        if !bounded(Duration::from_secs(2), |deadline| {
            let _exclusive = ACTIVE.write().unwrap();
            if !core::flush(deadline) {
                return false;
            }
            core::clear();
            true
        }) {
            eprintln!("前の形を残せませんでした");
        }
    });
}
use crate::{song_number as number, songs};
use serde_json::{Value, json};
use std::{fs, io, path::Path};

type Result<T> = std::result::Result<T, Failure>;
#[derive(Debug)]
enum Failure {
    Busy,
    Queued,
    Changed,
    Broken,
    Failed,
}
impl From<io::Error> for Failure {
    fn from(e: io::Error) -> Self {
        if e.kind() == io::ErrorKind::WouldBlock {
            Self::Busy
        } else {
            Self::Failed
        }
    }
}
impl From<serde_json::Error> for Failure {
    fn from(_: serde_json::Error) -> Self {
        Self::Broken
    }
}
struct Entry {
    stamp: Option<String>,
    id: String,
    time: Option<u64>,
    label: Option<String>,
}
struct Prepared<T> {
    // The owned ticket (theocore::history::Prepared) holds both locks through done.
    ticket: T,
    before: String,
    after: String,
    score: String,
    state: String,
}
#[derive(Clone, Copy, Debug)]
enum Reason {
    Saved,
    BeforeAi,
    Other,
    BeforeRestore,
    Restored,
}
trait History: Sized {
    type Ticket;
    fn at(dir: &Path) -> Self;
    fn open(&self, score: &str, state: Option<&str>) -> Result<()>;
    fn take_warning(&self) -> bool;
    fn auto(&self, score: &str) -> Result<String>;
    fn save(&self, score: &str, reason: Reason) -> Result<String>;
    fn list(&self) -> Result<Vec<Entry>>;
    fn read(&self, id: &str) -> Result<String>;
    fn label(&self, id: &str, name: Option<String>) -> Result<()>;
    fn prepare(
        &self,
        current: &str,
        state: Option<&str>,
        id: &str,
    ) -> Result<Prepared<Self::Ticket>>;
    fn done(ticket: Self::Ticket) -> Result<()>;
    fn import(&self, score: &str, time: u64, name: Option<String>, key: &str) -> Result<String>;
    fn prune(&self, offset: i32) -> Result<usize>;
}

type Handler = fn(&Path, &str, &[u8]) -> std::result::Result<Vec<u8>, String>;
const BACKEND: Handler = serve::<core::Adapter>;

pub fn handle(root: &Path, action: &str, data: &[u8]) -> std::result::Result<Vec<u8>, String> {
    if action == "flush" {
        return if bounded(Duration::from_secs(2), core::flush) {
            Ok(vec![])
        } else {
            Err("Busy".into())
        };
    }
    BACKEND(root, action, data)
}
fn serve<H: History>(
    root: &Path,
    action: &str,
    data: &[u8],
) -> std::result::Result<Vec<u8>, String> {
    match dispatch::<H>(root, action, data) {
        Ok(data) => Ok(data),
        Err(Failure::Queued) if matches!(action, "open" | "auto" | "save") => Ok(vec![]),
        Err(e) => Err(match e {
            Failure::Busy | Failure::Queued => "Busy",
            Failure::Changed => "別の画面で下書きが変わりました",
            Failure::Broken => "この時点は読めません",
            Failure::Failed => "前の形を残せませんでした",
        }
        .to_string()),
    }
}
fn field<'a>(m: &'a Value, key: &str) -> Result<&'a str> {
    m[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or(Failure::Broken)
}
fn resolve(root: &Path, m: &Value) -> Result<String> {
    let dir = root.join("history");
    if m.get("path").is_some() {
        return Err(Failure::Broken);
    }
    if let Some(file) = m.get("file") {
        let path = songs::take_path(root, file.as_str().ok_or(Failure::Broken)?)?;
        if let Some(id) = number::at_path(&dir, &path)? {
            return Ok(id);
        }
        return Ok(number::open(&dir, &path, &fs::read(&path)?)?);
    }
    Ok(number::draft(&dir, field(m, "draftKey")?)?)
}

// Called only after the file replacement. Use the actual bytes, including packed media.
pub fn saved(
    root: &Path,
    source: &Value,
    list: &[std::path::PathBuf],
    path: &Path,
    bytes: &[u8],
) -> io::Result<()> {
    let dir = root.join("history");
    let current = if let Some(key) = source["file"].as_str() {
        let old = songs::known(list, key)?;
        match number::at_path(&dir, &old)? {
            Some(id) => id,
            None => number::open(&dir, &old, &fs::read(&old)?)?,
        }
    } else {
        number::draft(
            &dir,
            source["draftKey"]
                .as_str()
                .ok_or_else(|| io::Error::other("下書きが見つかりません"))?,
        )?
    };
    number::saved(&dir, &current, path, bytes)?;
    Ok(())
}

fn dispatch<H: History>(root: &Path, action: &str, data: &[u8]) -> Result<Vec<u8>> {
    let mut parts = data.splitn(2, |b| *b == b'\n');
    let m: Value = serde_json::from_slice(parts.next().unwrap_or_default())?;
    let score =
        std::str::from_utf8(parts.next().unwrap_or_default()).map_err(|_| Failure::Broken)?;
    let dir = root.join("history");
    if action == "prune" {
        let offset = m["offset"]
            .as_i64()
            .filter(|n| (-1440..=1440).contains(n))
            .ok_or(Failure::Broken)?;
        let mut error = None;
        for item in fs::read_dir(dir)? {
            let item = item?;
            if item.file_type()?.is_dir()
                && number::valid(&item.file_name().to_string_lossy())
                && let Err(e) = H::at(&item.path()).prune(offset as i32)
            {
                error = Some(e)
            }
        }
        return error.map_or(Ok(vec![]), Err);
    }
    let owner = resolve(root, &m)?;
    if !number::valid(&owner) {
        return Err(Failure::Broken);
    }
    let h = H::at(&dir.join(&owner));
    let name = || {
        m["name"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(str::to_owned)
    };
    match action {
        "warning" => {}
        "open" => {
            let draft: Value =
                serde_json::from_slice(&songs::draft(&root.join("draft.json"), b"")?)?;
            h.open(score, state(&draft, &owner))?;
        }
        "auto" => {
            h.auto(score)?;
        }
        "save" => {
            let reason = match field(&m, "reason")? {
                "Saved" => Reason::Saved,
                "BeforeAi" => Reason::BeforeAi,
                "Other" => Reason::Other,
                _ => return Err(Failure::Broken),
            };
            h.save(score, reason)?;
        }
        "import" => {
            h.import(
                score,
                m["time"].as_u64().ok_or(Failure::Broken)?,
                name(),
                field(&m, "key")?,
            )?;
        }
        "list" => {
            let mut rows = Vec::new();
            for source in number::originals(&dir, &owner)? {
                for item in H::at(&dir.join(&source)).list()?.into_iter().rev() {
                    rows.push(json!({"id":format!("{source}:{}",item.id),"time":item.time,
                        "stamp":item.stamp,"broken":item.time.is_none(),"label":item.label.unwrap_or_default()}));
                }
            }
            return Ok(serde_json::to_vec(&rows)?);
        }
        "read" | "name" | "restore" => {
            let (source, id) = field(&m, "id")?.split_once(':').ok_or(Failure::Broken)?;
            if !number::originals(&dir, &owner)?.iter().any(|s| s == source) {
                return Err(Failure::Broken);
            }
            let from = H::at(&dir.join(source));
            match action {
                "read" => return Ok(from.read(id)?.into_bytes()),
                "name" => from.label(id, name())?,
                _ => return restore(root, &owner, &h, &from, source == owner, id, score, &m),
            }
        }
        _ => return Err(Failure::Broken),
    }
    if matches!(action, "open" | "auto" | "save" | "warning") && h.take_warning() {
        return Ok(b"unreadable".to_vec());
    }
    Ok(vec![])
}
fn state<'a>(draft: &'a Value, owner: &str) -> Option<&'a str> {
    if draft["takeOwner"] == owner {
        draft["takeState"].as_str()
    } else {
        None
    }
}

#[allow(clippy::too_many_arguments)] // 画面から届いた一回分の頼みを、そのまま渡す。
fn restore<H: History>(
    root: &Path,
    owner: &str,
    h: &H,
    from: &H,
    local: bool,
    id: &str,
    body: &str,
    m: &Value,
) -> Result<Vec<u8>> {
    // The preview was already parsed. Never commit different or unvalidated bytes.
    let split = usize::try_from(m["length"].as_u64().ok_or(Failure::Broken)?)
        .map_err(|_| Failure::Broken)?;
    let (current, target) = body.split_at_checked(split).ok_or(Failure::Broken)?;
    let path = root.join("draft.json");
    let draft: Value = serde_json::from_slice(&songs::draft(&path, b"")?)?;
    let base = m["base"].as_u64().ok_or(Failure::Broken)?;
    if draft["version"].as_u64().unwrap_or(0) != base
        || draft["score"].as_str().is_some_and(|s| s != current)
    {
        return Err(Failure::Changed);
    }
    let version = m["version"]
        .as_u64()
        .filter(|v| *v > base)
        .ok_or(Failure::Changed)?;
    let previous = state(&draft, owner);
    let prepared = if local && m["partial"] != true {
        let p = h.prepare(current, previous, id)?;
        if p.before.is_empty() || p.score != target {
            return Err(Failure::Broken);
        }
        Some(p)
    } else {
        // A different directory or an excerpt cannot be addressed by prepare.
        if m["partial"] != true && from.read(id)? != target {
            return Err(Failure::Broken);
        }
        h.save(current, Reason::BeforeRestore)?;
        None
    };
    let next = json!({"base":base,"version":version,"score":target,"pending":null,
        "takeOwner":owner,"takeState":prepared.as_ref().map(|p|p.state.as_str()).or(previous)});
    if !songs::draft(&path, &serde_json::to_vec(&next)?)?.is_empty() {
        return Err(Failure::Changed);
    }
    // From here the draft is committed even if publication has to wait for open.
    let result = match prepared {
        Some(p) => H::done(p.ticket).map(|()| p.after),
        None => {
            // Only retry the record. The draft has already been replaced.
            let mut saved = h.save(target, Reason::Restored);
            for _ in 0..2 {
                if !matches!(saved, Err(Failure::Busy)) {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(250));
                saved = h.save(target, Reason::Restored);
            }
            saved
        }
    };
    let warning = result.is_err() && !matches!(result, Err(Failure::Queued));
    Ok(serde_json::to_vec(
        &json!({"version":version,"warning":warning,"after":result.ok()}),
    )?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            let path = std::env::temp_dir().join(format!("takes-{}", number::unsaved()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn run(&self, action: &str, m: Value, body: &str) -> Result<Vec<u8>> {
            dispatch::<Fake>(&self.0, action, format!("{m}\n{body}").as_bytes())
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    struct Fake(PathBuf);
    struct Ticket(PathBuf, fs::File);
    impl History for Fake {
        type Ticket = Ticket;
        fn at(dir: &Path) -> Self {
            fs::create_dir_all(dir).unwrap();
            Self(dir.into())
        }
        fn open(&self, score: &str, _: Option<&str>) -> Result<()> {
            self.save(score, Reason::Other).map(drop)
        }
        fn take_warning(&self) -> bool {
            fs::remove_file(self.0.join("warning")).is_ok()
        }
        fn auto(&self, score: &str) -> Result<String> {
            self.save(score, Reason::Other)
        }
        fn save(&self, score: &str, reason: Reason) -> Result<String> {
            fs::write(self.0.join("reason"), format!("{reason:?}"))?;
            if self.0.join("busy").exists() {
                return Err(Failure::Busy);
            }
            fs::write(self.0.join("last"), score)?;
            Ok("1".into())
        }
        fn list(&self) -> Result<Vec<Entry>> {
            Ok([Some(90), None, Some(20)]
                .into_iter()
                .enumerate()
                .map(|(i, time)| Entry {
                    stamp: time.map(|_| "mark".into()),
                    id: i.to_string(),
                    time,
                    label: None,
                })
                .collect())
        }
        fn read(&self, _: &str) -> Result<String> {
            Ok("以前".into())
        }
        fn label(&self, _: &str, name: Option<String>) -> Result<()> {
            Ok(fs::write(self.0.join("name"), name.unwrap_or_default())?)
        }
        fn prepare(&self, current: &str, _: Option<&str>, id: &str) -> Result<Prepared<Ticket>> {
            let lock = fs::File::create(self.0.join("lock"))?;
            lock.lock()?;
            Ok(Prepared {
                before: self.save(current, Reason::BeforeRestore)?,
                after: "2".into(),
                score: self.read(id)?,
                state: "state".into(),
                ticket: Ticket(self.0.clone(), lock),
            })
        }
        fn done(ticket: Ticket) -> Result<()> {
            let dir = &ticket.0;
            assert!(
                fs::OpenOptions::new()
                    .write(true)
                    .open(dir.join("lock"))?
                    .try_lock()
                    .is_err()
            );
            let draft: Value = serde_json::from_slice(&fs::read(
                dir.parent().unwrap().parent().unwrap().join("draft.json"),
            )?)?;
            assert_eq!(draft["score"], "以前");
            assert_eq!(draft["takeState"], "state");
            drop(ticket.1);
            Ok(())
        }
        fn import(&self, score: &str, _: u64, _: Option<String>, _: &str) -> Result<String> {
            self.save(score, Reason::Other)
        }
        fn prune(&self, _: i32) -> Result<usize> {
            fs::write(self.0.join("pruned"), b"")?;
            Ok(0)
        }
    }

    #[test]
    fn reasons_and_warning_are_independent() {
        let t = Temp::new();
        let mut m = json!({"draftKey":"x"});
        let dir = t.0.join("history").join(resolve(&t.0, &m).unwrap());
        Fake::at(&dir);
        fs::write(dir.join("warning"), b"").unwrap();
        assert_eq!(t.run("open", m.clone(), "a").unwrap(), b"unreadable");
        assert!(t.run("save", m.clone(), "a").is_err());
        for reason in ["Saved", "BeforeAi", "Other"] {
            m["reason"] = json!(reason);
            assert!(t.run("save", m.clone(), "a").unwrap().is_empty());
            assert_eq!(fs::read_to_string(dir.join("reason")).unwrap(), reason);
        }
        m["reason"] = json!("unknown");
        assert!(t.run("save", m, "b").is_err());
        assert_eq!(fs::read_to_string(dir.join("last")).unwrap(), "a");
    }
    #[test]
    fn draft_survives_restart_and_first_save() {
        let t = Temp::new();
        let dir = t.0.join("history");
        let m = json!({"draftKey":"../not-a-path"});
        let id = resolve(&t.0, &m).unwrap();
        assert_eq!(resolve(&t.0, &m).unwrap(), id);
        assert!(resolve(&t.0, &json!({"path":"other"})).is_err());
        assert_eq!(
            number::saved(&dir, &id, &t.0.join("a.theo"), b"a").unwrap(),
            id
        );
        t.run("open", m, "a").unwrap();
        t.run("prune", json!({"offset":540}), "").unwrap();
        assert!(dir.join(id).join("pruned").exists());
    }
    #[test]
    fn restore_requires_backup_and_current_version() {
        let t = Temp::new();
        let dir = t.0.join("history");
        let id = number::draft(&dir, "x").unwrap();
        let h = Fake::at(&dir.join(&id));
        let m =
            json!({"draftKey":"x","id":format!("{id}:1"),"base":0,"version":1,"length":"今".len()});
        let busy = h.0.join("busy");
        fs::write(&busy, b"").unwrap();
        let mut partial = m.clone();
        partial["partial"] = json!(true);
        assert!(matches!(
            t.run("restore", partial, "今抜粋"),
            Err(Failure::Busy)
        ));
        assert_eq!(
            fs::read_to_string(h.0.join("reason")).unwrap(),
            "BeforeRestore"
        );
        assert!(!t.0.join("draft.json").exists());
        assert!(matches!(
            t.run("restore", m.clone(), "今以前"),
            Err(Failure::Busy)
        ));
        assert!(!t.0.join("draft.json").exists());
        fs::remove_file(busy).unwrap();
        assert!(t.run("restore", m.clone(), "今別").is_err());
        let answer: Value =
            serde_json::from_slice(&t.run("restore", m.clone(), "今以前").unwrap()).unwrap();
        assert_eq!(answer["after"], "2");
        assert_eq!(fs::read_to_string(h.0.join("last")).unwrap(), "今");
        assert!(matches!(
            t.run("restore", m, "今以前"),
            Err(Failure::Changed)
        ));
    }
    #[test]
    fn copy_lists_parent_and_labels_it_but_restores_here() {
        let t = Temp::new();
        let dir = t.0.join("history");
        let a = t.0.join("a.theo");
        let b = t.0.join("b.theo");
        let first = number::open(&dir, &a, b"a").unwrap();
        let second = number::saved(&dir, &first, &b, b"b").unwrap();
        fs::write(
            t.0.join("recent-songs.json"),
            serde_json::to_vec(&[&a, &b]).unwrap(),
        )
        .unwrap();
        let m = json!({"file":songs::id(&b),"id":format!("{first}:1"),"base":0,"version":1,"length":1,"name":"verse"});
        let rows: Value = serde_json::from_slice(&t.run("list", m.clone(), "").unwrap()).unwrap();
        assert_eq!(rows[0]["id"], format!("{second}:2"));
        assert_eq!(rows[1]["broken"], true);
        assert_eq!(rows[0]["stamp"], "mark");
        assert!(rows[1]["stamp"].is_null());
        assert_eq!(rows[3]["id"], format!("{first}:2"));
        t.run("name", m.clone(), "").unwrap();
        assert!(dir.join(&first).join("name").exists());
        t.run("restore", m, "b以前").unwrap();
        assert!(!dir.join(first).join("last").exists());
        assert_eq!(
            fs::read_to_string(dir.join(second).join("last")).unwrap(),
            "以前"
        );
    }
}

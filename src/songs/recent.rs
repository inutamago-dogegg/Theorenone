use super::*;
use std::{collections::HashSet, sync::Arc};
use theocore::works::{MoveIssue, MoveJob, Ticket, duplicate_file};
mod movement;
pub(super) use movement::{available, move_song};

pub(super) fn copy_temp(path: &Path) -> bool {
    path.file_name().and_then(|s| s.to_str()).is_some_and(|s| s.starts_with(".copy-") && s.ends_with(".tmp"))
}
use theocore::works::{NameIssue, check_name, unique};

pub(super) fn candidate(dir: &Path, title: &str, ext: &str) -> io::Result<String> {
    let mut stem = title.replace(|c: char| c.is_control() || r#"\/:*?"<>|"#.contains(c), "_");
    // Reserve room for a numeric suffix without splitting a UTF-8 character.
    if stem.len() > 228 {
        stem.truncate(stem.floor_char_boundary(228));
    }
    stem.truncate(
        stem.trim_end_matches(|c: char| c == '.' || c.is_whitespace())
            .len(),
    );
    match check_name(&stem) {
        Err(NameIssue::Reserved) => stem.insert(0, '_'),
        Err(_) => stem = "Untitled".into(),
        Ok(()) => (),
    }
    // works::unique compares whole directory entries, including their extensions.
    let name = unique(dir, &stem).map_err(|_| io::Error::other("保存先の名前を確認できません"))?;
    let taken = fs::read_dir(dir)?
        .map(|e| Ok(e?.file_name().to_string_lossy().to_lowercase()))
        .collect::<io::Result<HashSet<_>>>()?;
    let first = format!("{name}.{ext}");
    if !taken.contains(&first.to_lowercase()) {
        return Ok(first);
    }
    for n in 2..=taken.len() + 2 {
        let next = format!("{stem} {n}.{ext}");
        if !taken.contains(&next.to_lowercase()) {
            return Ok(next);
        }
    }
    Err(io::Error::other("別の名前を選んでください"))
}

pub(super) fn lock(index: &Path) -> io::Result<fs::File> {
    let file = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(index.with_extension("lock"))?;
    file.try_lock()
        .map_err(|_| io::Error::other("ほかで一覧を更新しています。もう一度お試しください"))?;
    Ok(file)
}

fn extension(path: &Path) -> io::Result<&str> {
    path.extension()
        .and_then(|v| v.to_str())
        .filter(|v| v.eq_ignore_ascii_case("theo") || v.eq_ignore_ascii_case("theopack"))
        .ok_or_else(|| io::Error::other(".theo か .theopack を選んでください"))
}

fn copy_checked(
    source: &Path,
    target: &Path,
    bytes: &[u8],
    commit: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    if fs::read(source)? != bytes {
        return Err(io::Error::other("元の曲が変わりました。もう一度複製してください"));
    }
    duplicate_file(source, target)?;
    fs::read(source)
        .and_then(|current| {
            if current != bytes || fs::read(target)? != bytes {
                return Err(io::Error::other(
                    "元の曲が変わりました。もう一度複製してください",
                ));
            }
            commit()
        })
        .inspect_err(|_| {
            // Never unlink a completed copy another writer has since changed.
            if fs::read(target).is_ok_and(|v| v == bytes) {
                let _ = fs::remove_file(target);
            }
        })
}

trait Bin {
    type Ticket: Send + Sync;
    const AVAILABLE: bool;
    fn send(&self, path: &Path) -> io::Result<Option<Self::Ticket>>;
    fn restore(&self, ticket: &Self::Ticket) -> io::Result<()>;
}
struct SystemBin;

struct Removed<T> {
    token: String,
    path: PathBuf,
    position: usize,
    ticket: Option<Arc<T>>,
    restored: bool,
}
static REMOVED: Mutex<Vec<Removed<<SystemBin as Bin>::Ticket>>> = Mutex::new(Vec::new());

pub(super) fn detached(key: &str) -> Option<PathBuf> {
    REMOVED
        .lock()
        .ok()?
        .iter()
        .find(|r| r.ticket.is_none() && id(&r.path) == key)
        .map(|r| r.path.clone())
}

pub(super) fn record(
    index: &Path,
    source: &Value,
    list: &[PathBuf],
    path: &Path,
    body: &[u8],
) -> io::Result<()> {
    if let Some(old) = source["file"].as_str().and_then(detached) {
        let mut known_paths = list.to_vec();
        known_paths.push(old);
        return crate::takes::saved(index.parent().unwrap(), source, &known_paths, path, body);
    }
    crate::takes::saved(index.parent().unwrap(), source, list, path, body)
}

pub(super) fn rows(list: &[PathBuf], managed: bool) -> io::Result<Vec<u8>> {
    let mut rows: Vec<_> = list.iter().map(|p| info(p)).collect();
    if managed {
        let mut removed = REMOVED.lock().unwrap();
        let present: HashSet<_> = list.iter().collect();
        removed.retain(|r| r.ticket.is_some() || !present.contains(&r.path));
        for row in &mut rows {
            row["canTrash"] = json!(SystemBin::AVAILABLE);
        }
        let mut files = rows.into_iter().peekable();
        let mut merged = Vec::with_capacity(list.len() + removed.len());
        for r in removed.iter() {
            while merged.len() < r.position && files.peek().is_some() {
                merged.push(files.next().unwrap());
            }
            merged.push(json!({
                "id": r.token, "undo": true, "trashed": r.ticket.is_some(), "restored": r.restored,
                "name": r.path.file_name().unwrap_or_default().to_string_lossy()
            }));
        }
        merged.extend(files);
        rows = merged;
    }
    Ok(serde_json::to_vec(&rows)?)
}

pub(super) fn edit(
    action: &str,
    meta: &Value,
    index: &Path,
    old: Option<&[u8]>,
    list: Vec<PathBuf>,
) -> io::Result<Value> {
    let key = meta["id"]
        .as_str()
        .ok_or_else(|| io::Error::other("曲を選び直してください"))?;
    available(&known(&list, key)?)?;
    let selected = if action == "relocate" {
        let path = known(&list, key)?;
        if path.try_exists()? {
            return Err(io::Error::other(
                "元の場所に曲があります。一覧を開き直してください",
            ));
        }
        let Some(new) = crate::desktop::song_path(path.parent().unwrap_or(Path::new("")), None)
        else {
            return Ok(Value::Null);
        };
        Some(new)
    } else {
        None
    };
    let _lock = lock(index)?;
    let current = match fs::read(index) {
        Ok(v) => Some(v),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    if current.as_deref() != old {
        return Err(io::Error::other("一覧が変わりました。開き直してください"));
    }
    let commit =
        |paths: &[PathBuf]| replace(index, &serde_json::to_vec(paths)?, old.map(id).as_deref());
    change(
        &mut REMOVED.lock().unwrap(),
        list,
        action,
        key,
        selected,
        commit,
    )
}

fn change<T>(
    removed: &mut Vec<Removed<T>>,
    mut list: Vec<PathBuf>,
    action: &str,
    key: &str,
    selected: Option<PathBuf>,
    commit: impl FnOnce(&[PathBuf]) -> io::Result<()>,
) -> io::Result<Value> {
    let path = known(&list, key)?;
    let at = list.iter().position(|p| p == &path).unwrap();
    match action {
        "duplicate" => {
            let ext = extension(&path)?;
            let bytes = fs::read(&path)?;
            let dir = path.parent().unwrap();
            let target = dir.join(candidate(
                dir,
                &path.file_stem().unwrap().to_string_lossy(),
                ext,
            )?);
            list.retain(|p| p != &target);
            list.insert(0, target.clone());
            copy_checked(&path, &target, &bytes, || commit(&list))?;
            for r in removed {
                r.position += 1;
            }
            Ok(json!({"focus":id(&target)}))
        }
        "relocate" => {
            let new = selected.ok_or_else(|| io::Error::other("場所を選び直してください"))?;
            extension(&new)?;
            if path.try_exists()? || !new.is_file() {
                return Err(io::Error::other(
                    "曲の場所が変わりました。一覧を開き直してください",
                ));
            }
            if list.contains(&new) {
                return Err(io::Error::other("この曲はすでに一覧にあります"));
            }
            list[at] = new.clone();
            commit(&list)?;
            // takes::resolve calls song_number::open on first use of this path.
            Ok(json!({"focus":id(&new)}))
        }
        "remove" => {
            list.remove(at);
            commit(&list)?;
            Ok(remember(removed, at, path, None))
        }
        _ => Err(io::Error::other("曲を選び直してください")),
    }
}

fn remember<T>(removed: &mut Vec<Removed<T>>, at: usize, path: PathBuf, ticket: Option<Arc<T>>) -> Value {
    let mut position = at;
    let mut slot = 0;
    for r in removed.iter() {
        if r.position > position {
            break;
        }
        position += 1;
        slot += 1;
    }
    let token = uuid::Uuid::new_v4().to_string();
    removed.insert(slot, Removed { token: token.clone(), path, position, ticket, restored: false });
    json!({"focus":token})
}

#[cfg(test)]
mod tests;

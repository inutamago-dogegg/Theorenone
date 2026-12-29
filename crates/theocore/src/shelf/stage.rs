use super::*;
use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::{Duration, SystemTime},
};
pub(super) fn rename(from: &Path, to: &Path) -> Result<()> {
    crate::patient::rename_dir(from, to).at(to)?;
    #[cfg(unix)]
    {
        let root = to.parent().ok_or(Error::Invalid)?;
        crate::sync::directory(root).at(root)?;
    }
    Ok(())
}
pub(super) fn begin(root: &Path, id: &str) -> Result<PathBuf> {
    check(valid(id))?;
    directory(root)?;
    let dest = root.join(id);
    match safe(&dest) {
        Ok(()) => return Err(Error::Exists(dest)),
        Err(Error::Missing(_)) => (),
        Err(e) => return Err(e),
    }
    let temp = root.join(format!(".{id}.part"));
    match fs::create_dir(&temp).at(&temp) {
        Err(Error::Exists(_)) => {
            match safe(&temp) {
                Err(Error::Missing(_)) if dest.symlink_metadata().is_ok() => {
                    return Err(Error::Exists(dest));
                }
                result => result?,
            }
            Err(Error::Unfinished(temp))
        }
        Err(e) => Err(e),
        Ok(()) => Ok(temp),
    }
}
pub(crate) fn publish(
    root: &Path,
    id: &str,
    write: impl FnOnce(&Path) -> Result<()>,
) -> Result<()> {
    let temp = begin(root, id)?;
    let dest = root.join(id);
    let result = write(&temp).and_then(|()| {
        #[cfg(test)]
        tests::interrupt(root, "before");
        crate::patient::rename_dir(&temp, &dest).at(&dest)
    });
    if let Err(e) = result {
        let _ = fs::remove_dir_all(temp);
        return Err(e);
    }
    #[cfg(test)]
    tests::interrupt(root, "published");
    #[cfg(unix)]
    crate::sync::directory(root).at(root)?;
    Ok(())
}
/// 棚をGitのフォルダの中に置いた人が、ためた物を気づかずに公開しないようにする。
/// 直した人の書き方は変えない。書けなくても、ためた物には関わらない。
pub(crate) fn keep_local(root: &Path) {
    if let Ok(mut f) = fs::File::create_new(root.join(".gitignore")) {
        let _ = f.write_all(b"*\n");
    }
}
pub(crate) fn record(temp: &Path, clip: bool, data: &[u8]) -> Result<()> {
    let path = temp.join(names(clip));
    let mut f = fs::File::create_new(&path).at(&path)?;
    let (first, last) = data.split_at(data.len() / 2);
    f.write_all(first).at(&path)?;
    #[cfg(test)]
    tests::interrupt(temp.parent().unwrap(), "writing");
    f.write_all(last).at(&path)?;
    f.sync_all().at(&path)
}
fn candidate(name: &str) -> Option<&str> {
    let name = name.strip_prefix('.')?;
    if let Some(id) = name.strip_suffix(".part") {
        return valid(id).then_some(id);
    }
    let (id, suffix) = name.strip_suffix(".old")?.split_once('.')?;
    let (pid, n) = suffix.split_once('-')?;
    (valid(id)
        && [pid, n]
            .iter()
            .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())))
    .then_some(id)
}
fn stale(path: &Path, cutoff: SystemTime) -> io::Result<bool> {
    let m = path.symlink_metadata()?;
    if m.is_symlink() || m.modified()? >= cutoff {
        return Ok(false);
    }
    if m.is_dir() {
        for entry in fs::read_dir(path)? {
            if !stale(&entry?.path(), cutoff)? {
                return Ok(false);
            }
        }
    }
    Ok(true)
}
pub(crate) fn clean(root: &Path) {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    if safe(root).is_err() {
        return;
    }
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    let cutoff = SystemTime::now() - Duration::from_secs(86400);
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(id) = name.to_str().and_then(candidate) else {
            continue;
        };
        let path = entry.path();
        if !entry.file_type().is_ok_and(|t| t.is_dir()) || !stale(&path, cutoff).unwrap_or(false) {
            continue;
        }
        let old = root.join(format!(
            ".{id}.{}-{}.old",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        // 断られたら誰かが使っている。待たずに次へ進む。
        if fs::rename(&path, &old).is_err() {
            continue;
        }
        // 検査中に別の書き込みが始まった場合は消さない。
        if stale(&old, cutoff).unwrap_or(false) {
            let _ = fs::remove_dir_all(old);
        } else {
            let _ = rename(&old, &path);
        }
    }
}

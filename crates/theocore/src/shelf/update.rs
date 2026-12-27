use super::*;
use sha2::{Digest, Sha256};
use std::{
    fs::{File, TryLockError},
    time::{Duration, Instant, SystemTime},
};

fn digest(bytes: &[u8]) -> String {
    use std::fmt::Write;
    let mut out = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        write!(out, "{byte:02x}").unwrap();
    }
    out
}

fn mark(bytes: &[u8]) -> String {
    format!("sha256:{}", digest(bytes))
}

impl Shelf {
    /// 一度読んだ情報と、そのバイト列の印を返す。
    pub fn inspect(&self, id: &str) -> Result<(Value, String)> {
        check(valid(id))?;
        safe(&self.dir)?;
        let (info, bytes) = read_entry(&self.dir.join(id), id, true)?;
        Ok((info, mark(&bytes)))
    }

    /// 見た時と印が同じなら情報を入れ替え、保存後の印を返す。
    pub fn update(&self, id: &str, seen: &str, info: Value) -> Result<String> {
        let _lock = self.lock(id)?;
        let folder = self.dir.join(id);
        let path = folder.join(names(true));
        let (old, bytes) = read_entry(&folder, id, true)?;
        let current = mark(&bytes);
        if current != seen {
            return Err(Error::Changed(path));
        }
        for key in ["id", "version", "ext", "size", "cameFrom", "tool"] {
            check(old.get(key) == info.get(key))?;
        }
        check(old.get("frames").is_some() == info.get("frames").is_some())?;
        if old.get("frames").is_some() {
            let mut before = frames::parse(&old)?;
            let mut after = frames::parse(&info)?;
            before.sort_unstable();
            after.sort_unstable();
            check(before == after)?;
        }
        public(&info)?;
        match (old.get("snapshot"), info.get("snapshot")) {
            (Some(a), Some(b)) => check(assets(a, &path)? == assets(b, &path)?)?,
            (None, None) => (),
            _ => return Err(Error::Invalid),
        }
        clean(&folder);
        if old == info {
            return Ok(current);
        }
        let new = encode(&info)?;
        if new.len() > LIMIT {
            return Err(Error::TooLarge(path));
        }
        crate::shared::replace_file(&path, Some(&bytes), &new)
            .map_err(|e| replacement_error(e, &path))?;
        Ok(mark(&new))
    }

    pub(super) fn lock(&self, id: &str) -> Result<File> {
        check(valid(id))?;
        safe(&self.dir)?;
        let root = self.dir.canonicalize().at(&self.dir)?;
        #[cfg(unix)]
        let name = {
            use std::os::unix::fs::MetadataExt;
            format!("theo-shelf-locks-{}", root.metadata().at(&root)?.uid())
        };
        #[cfg(not(unix))]
        let name = "theo-shelf-locks";
        let dir = std::env::temp_dir().join(name);
        directory(&dir)?;
        #[cfg(windows)]
        let root = root.to_string_lossy().to_lowercase();
        #[cfg(windows)]
        let hash = digest(root.as_bytes());
        #[cfg(not(windows))]
        let hash = digest(root.as_os_str().as_encoded_bytes());
        let slot = Sha256::digest(id.to_ascii_lowercase().as_bytes())[0] % 64;
        let path = dir.join(format!("{hash}-{slot}.lock"));
        match safe(&path) {
            Err(Error::Missing(_)) => (),
            result => result?,
        }
        let file = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(&path)
            .at(&path)?;
        safe(&path)?;
        let end = Instant::now() + Duration::from_secs(2);
        loop {
            match file.try_lock() {
                Ok(()) => return Ok(file),
                Err(TryLockError::Error(e)) => return Err(Error::at(&path, e)),
                Err(TryLockError::WouldBlock) => (),
            }
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Err(Error::Busy(self.dir.join(id)));
            }
            std::thread::sleep(left.min(Duration::from_millis(10)));
        }
    }
}

fn replacement_error(error: crate::shared::Error, path: &Path) -> Error {
    use crate::shared::Error as E;
    match error {
        E::Changed(_) => Error::Changed(path.into()),
        E::Link(p) => Error::Link(p),
        E::Busy(p, _) => Error::Busy(p),
        E::Missing(p, _) => Error::Missing(p),
        E::Full(p, _) => Error::Full(p),
        E::Denied(p, _) => Error::Denied(p),
        E::Io(p, e) => Error::at(&p, e),
        E::Corrupt(_) => Error::Corrupt(path.into()),
        E::Newer(_) => Error::Newer(path.into()),
        E::Stopped => Error::Cancelled,
        E::RequestTooLarge => Error::TooLarge(path.into()),
        E::Invalid(_)
        | E::Unknown(_)
        | E::RequestMismatch
        | E::RequestExpired
        | E::Stale { .. } => Error::Invalid,
    }
}

fn clean(folder: &Path) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    let cutoff = SystemTime::now() - Duration::from_secs(86400);
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some((pid, n)) = name
            .to_str()
            .and_then(|s| s.strip_prefix(".store-"))
            .and_then(|s| s.strip_suffix(".tmp"))
            .and_then(|s| s.split_once('-'))
        else {
            continue;
        };
        if [pid, n]
            .iter()
            .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
            && let Ok(meta) = entry.path().symlink_metadata()
            && meta.is_file()
            && meta.modified().is_ok_and(|t| t < cutoff)
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}

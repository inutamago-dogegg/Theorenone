use super::{Error, Health, Keys, Platform};
use serde_json::{Value, json};
use std::{
    fs::{self, File, TryLockError},
    io,
    path::{Path, PathBuf},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

/// 設定の場所を返す。フォルダは作らない。
pub fn place() -> Option<PathBuf> {
    location(Platform::current(), |k| {
        std::env::var_os(k).map(PathBuf::from)
    })
}
fn location(p: Platform, get: impl Fn(&str) -> Option<PathBuf>) -> Option<PathBuf> {
    let dir = |key| get(key).filter(|d| d.is_absolute());
    Some(
        match p {
            Platform::Windows => dir("APPDATA")?,
            Platform::Mac => dir("HOME")?.join("Library/Application Support"),
            Platform::Linux => {
                dir("XDG_CONFIG_HOME").or_else(|| dir("HOME").map(|d| d.join(".config")))?
            }
        }
        .join("Theo"),
    )
}
fn lock(path: &Path) -> Result<File, Error> {
    let file = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path.with_extension("lock"))
        .map_err(|_| Error::Write)?;
    let end = Instant::now() + Duration::from_secs(2);
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(TryLockError::WouldBlock) => {
                let left = end.saturating_duration_since(Instant::now());
                if left.is_zero() {
                    return Err(Error::Busy);
                }
                std::thread::sleep(left.min(Duration::from_millis(10)))
            }
            Err(_) => return Err(Error::Write),
        }
    }
}
fn target(path: &Path) -> io::Result<PathBuf> {
    let mut dest = path.to_owned();
    for _ in 0..40 {
        match fs::symlink_metadata(&dest) {
            Ok(m) if m.is_symlink() => dest = dest.with_file_name(fs::read_link(&dest)?),
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            _ => return Ok(dest),
        }
    }
    Err(io::ErrorKind::InvalidInput.into())
}
fn read(path: &Path) -> io::Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        r => r.map(Some),
    }
}
fn parse(raw: Option<&[u8]>) -> Option<(Value, Health)> {
    let Some(raw) = raw else {
        return Some((json!({"version":1,"common":{},"tools":{}}), Health::Good));
    };
    let v: Value = serde_json::from_slice(raw).ok()?;
    // 片方の項目がないだけなら、何も変えていない物として読む。
    let group = |k: &str| v[k].is_object() || v.get(k).is_none();
    match v["version"].as_u64()? {
        0 => None,
        1 if !group("common") || !group("tools") => None,
        1 => Some((v, Health::Good)),
        _ => Some((v, Health::Newer)),
    }
}
impl Keys {
    fn update(&mut self, v: &Value, health: Health, raw: Option<Vec<u8>>) -> bool {
        let changed = self.health != health || self.raw != raw;
        self.rows = self.resolve(v);
        self.health = health;
        self.raw = raw;
        changed
    }
    /// 外で変わった設定を読み直す。壊れた原文はロック中に退避する。
    pub fn refresh(&mut self) -> bool {
        let Ok(raw) = read(&self.path) else {
            return self.update(&Value::Null, Health::Unreadable, None);
        };
        if !self.rows.is_empty()
            && raw == self.raw
            && matches!(self.health, Health::Good | Health::Newer)
        {
            return false;
        }
        if let Some((v, h)) = parse(raw.as_deref()) {
            return self.update(&v, h, raw);
        }
        let mut kept = None;
        if let Ok(_guard) = lock(&self.path) {
            let Ok(latest) = read(&self.path) else {
                return self.update(&Value::Null, Health::Unreadable, None);
            };
            if let Some((v, h)) = parse(latest.as_deref()) {
                return self.update(&v, h, latest);
            }
            let time = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            let backup = (time..)
                .map(|n| self.path.with_file_name(format!("keys.broken-{n}.json")))
                .find(|p| !p.is_symlink() && !p.exists())
                .unwrap();
            if let Ok(dest) = target(&self.path)
                && fs::rename(dest, &backup).is_ok()
            {
                kept = Some(backup)
            }
        }
        self.update(&Value::Null, Health::Broken { kept }, None)
    }
    pub(super) fn edit(
        &mut self,
        change: impl FnOnce(&Self, &mut Value) -> Result<(), Error>,
    ) -> Result<(), Error> {
        let dir = self.path.parent().unwrap();
        fs::create_dir_all(dir).map_err(|_| Error::Write)?;
        let _guard = lock(&self.path)?;
        let dest = target(&self.path).map_err(|_| Error::Write)?;
        let raw = read(&dest).map_err(|_| Error::Write)?;
        let (mut v, health) = parse(raw.as_deref()).ok_or(Error::Write)?;
        if health == Health::Newer {
            return Err(Error::Newer);
        }
        change(self, &mut v)?;
        if dest.metadata().is_ok_and(|m| m.permissions().readonly()) {
            return Err(Error::Write);
        }
        let bytes = crate::shared::json(&v).into_bytes();
        crate::shared::replace_file(&dest, raw.as_deref(), &bytes).map_err(|_| Error::Write)?;
        self.update(&v, health, Some(bytes));
        Ok(())
    }
}

#[test]
fn locations() {
    use Platform::*;
    let root = if cfg!(windows) {
        Path::new("C:/sample")
    } else {
        Path::new("/sample")
    };
    for (p, key, suffix) in [
        (Windows, "APPDATA", "Theo"),
        (Mac, "HOME", "Library/Application Support/Theo"),
        (Linux, "HOME", ".config/Theo"),
        (Linux, "XDG_CONFIG_HOME", "Theo"),
    ] {
        assert_eq!(
            location(p, |k| (k == key).then(|| root.to_owned())),
            Some(root.join(suffix))
        );
        assert_eq!(location(p, |_| None), None);
    }
}

use crate::patient;
#[cfg(unix)]
use crate::sync;
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};
#[cfg(all(test, feature = "history"))]
thread_local! {pub(crate) static STOP:std::cell::Cell<usize>=const{std::cell::Cell::new(0)};}
pub(crate) fn step() -> Result<()> {
    #[cfg(all(test, feature = "history"))]
    match STOP.get() {
        0 => (),
        1 => std::process::exit(83),
        n => STOP.set(n - 1),
    }
    #[cfg(all(test, feature = "store"))]
    crate::store::failures::step()?;
    Ok(())
}
/// 作品の相対名と本文。
pub type Files = BTreeMap<String, String>;
/// 保存処理の結果。
pub type Result<T> = std::result::Result<T, Error>;

/// 保存失敗の種類。入出力の失敗には元のエラーを保持する。
#[derive(Debug)]
pub enum Error {
    RequestMismatch,
    RequestTooLarge,
    RequestExpired,
    Stale {
        current: String,
        changed: Option<Vec<String>>,
    },
    Changed(String),
    Invalid(String),
    Unknown(String),
    Link(PathBuf),
    Busy(PathBuf, io::Error),
    Missing(PathBuf, io::Error),
    Corrupt(String),
    Newer(String),
    Full(PathBuf, io::Error),
    Denied(PathBuf, io::Error),
    Io(PathBuf, io::Error),
    Stopped,
}
impl Error {
    /// 入出力の失敗なら元のエラーをそのまま取り出す。
    pub fn into_io_error(self) -> Option<io::Error> {
        match self {
            Self::Busy(_, e)
            | Self::Missing(_, e)
            | Self::Full(_, e)
            | Self::Denied(_, e)
            | Self::Io(_, e) => Some(e),
            _ => None,
        }
    }
}
impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Busy(_, e)
            | Self::Missing(_, e)
            | Self::Full(_, e)
            | Self::Denied(_, e)
            | Self::Io(_, e) => Some(e),
            _ => None,
        }
    }
}
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Busy(p, _) => write!(f, "Busy({})", p.display()),
            Self::Missing(p, _) => write!(f, "Missing({})", p.display()),
            Self::Full(p, _) => write!(f, "Full({})", p.display()),
            Self::Denied(p, _) => write!(f, "Denied({})", p.display()),
            Self::Io(p, _) => write!(f, "Io({})", p.display()),
            _ => write!(f, "{self:?}"),
        }
    }
}
pub(crate) trait At<T> {
    fn at(self, p: &Path) -> Result<T>;
}
impl<T> At<T> for io::Result<T> {
    fn at(self, p: &Path) -> Result<T> {
        self.map_err(|e| {
            let ctor = match e.kind() {
                io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => Error::Full,
                io::ErrorKind::PermissionDenied | io::ErrorKind::ReadOnlyFilesystem => {
                    Error::Denied
                }
                io::ErrorKind::NotFound | io::ErrorKind::NotADirectory => Error::Missing,
                _ => Error::Io,
            };
            ctor(p.into(), e)
        })
    }
}

#[cfg(any(
    feature = "store",
    feature = "history",
    feature = "keys",
    feature = "bridge"
))]
pub(super) fn json<T: serde::Serialize>(v: &T) -> String {
    serde_json::to_string_pretty(v).expect("文字列の表") + "\n"
}
pub(super) fn local(p: &Path) -> Result<Option<fs::Metadata>> {
    match p.symlink_metadata() {
        Ok(m) if m.is_symlink() => Err(Error::Link(p.into())),
        Ok(m) => Ok(Some(m)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e).at(p),
    }
}
pub(super) fn optional(p: &Path) -> Result<Option<String>> {
    match fs::read_to_string(p) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        r => r.at(p).map(Some),
    }
}
pub(super) fn ensure_dir(dir: &Path) -> Result<()> {
    #[cfg(unix)]
    if !dir.as_os_str().is_empty()
        && !dir.try_exists().at(dir)?
        && let Some(parent) = dir.parent()
    {
        ensure_dir(parent)?;
        fs::create_dir_all(dir).at(dir)?;
        return sync::directory(parent).at(parent);
    }
    fs::create_dir_all(dir).at(dir)
}
pub(crate) struct Temp(pub(crate) PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}
pub(crate) fn staged<T>(
    dir: &Path,
    write: impl FnOnce(&mut File) -> io::Result<T>,
) -> Result<(Temp, T)> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    loop {
        let path = dir.join(format!(
            ".store-{}-{}.tmp",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let mut f = match File::create_new(&path) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            r => r.at(&path)?,
        };
        let temp = Temp(path);
        step()?;
        let value = write(&mut f).at(&temp.0)?;
        step()?;
        f.sync_all().at(&temp.0)?;
        step()?;
        return Ok((temp, value));
    }
}
fn verify(path: &Path, expected: Option<&[u8]>) -> Result<()> {
    local(path)?;
    let bytes = match fs::read(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        r => Some(r.at(path)?),
    };
    if bytes.as_deref() != expected {
        return Err(Error::Changed(path.to_string_lossy().into_owned()));
    }
    Ok(())
}
/// 同じフォルダで同期を済ませ、直前にも原文を確認して入れ替える。
pub fn replace_file(path: &Path, expected: Option<&[u8]>, new: &[u8]) -> Result<()> {
    swap(path, expected, new, |tmp| patient::rename(tmp, path))
}
/// 作り直せる物か、控えのある物を入れ替える。断られたら、退かしてから置く。
#[cfg(feature = "history")]
pub(crate) fn replace_restorable(path: &Path, expected: Option<&[u8]>, new: &[u8]) -> Result<()> {
    swap(path, expected, new, |tmp| {
        patient::replace(tmp, path, || Ok(()))
    })
}
fn swap(
    path: &Path,
    expected: Option<&[u8]>,
    new: &[u8],
    rename: impl FnOnce(&Path) -> io::Result<()>,
) -> Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| Error::Invalid(path.display().to_string()))?;
    verify(path, expected)?;
    let (tmp, ()) = staged(dir, |f| {
        #[cfg(all(test, feature = "shelf"))]
        let new = {
            let (first, rest) = new.split_at(new.len() / 2);
            f.write_all(first)?;
            crate::shelf::update_tests::pause(path, "writing");
            rest
        };
        f.write_all(new)
    })?;
    verify(path, expected)?;
    if expected.is_none() {
        publish(&tmp.0, path, |src, dst| fs::hard_link(src, dst))?;
    } else {
        #[cfg(all(test, feature = "shelf"))]
        crate::shelf::update_tests::pause(path, "before");
        rename(&tmp.0).at(path)?;
        #[cfg(all(test, feature = "shelf"))]
        crate::shelf::update_tests::pause(path, "after");
    }
    #[cfg(unix)]
    {
        drop(tmp);
        sync::directory(dir).at(dir)?;
    }
    step()
}
fn publish(
    tmp: &Path,
    path: &Path,
    link: impl FnOnce(&Path, &Path) -> io::Result<()>,
) -> Result<()> {
    match link(tmp, path) {
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
            Err(Error::Changed(path.display().to_string()))
        }
        Err(_) => {
            verify(path, None)?;
            patient::rename(tmp, path).at(path)
        }
        Ok(()) => Ok(()),
    }
}
#[cfg(all(test, feature = "store"))]
#[test]
fn without_hard_links() {
    let folder = crate::store::failures::support::Folder::new();
    let tmp = folder.join("tmp");
    let dest = folder.join("dest");
    fs::write(&tmp, b"a").unwrap();
    publish(&tmp, &dest, |_, _| Err(io::ErrorKind::Unsupported.into())).unwrap();
    fs::write(&tmp, b"b").unwrap();
    assert!(matches!(
        publish(&tmp, &dest, |_, _| Err(io::ErrorKind::Unsupported.into())),
        Err(Error::Changed(_))
    ));
    assert_eq!(fs::read(dest).unwrap(), b"a");
}

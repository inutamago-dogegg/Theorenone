//! 作品の名前、置き場所、一覧、ごみ箱、設定。
use crate::patient;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{
    collections::HashSet,
    fs,
    io::{self, ErrorKind, Write},
    path::{Component, Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
mod bin;
pub use bin::{MoveIssue, MoveJob, Outcome, Ticket};
#[cfg(test)]
mod tests;

/// 作品名を使えない理由。
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum NameIssue {
    Empty,
    Invalid(char),
    Trailing,
    Reserved,
    TooLong,
}
/// 名前を変更せずに調べる。
pub fn check_name(name: &str) -> Result<(), NameIssue> {
    use NameIssue::*;
    if name.trim().is_empty() {
        return Err(Empty);
    }
    if let Some(c) = crate::name::invalid(name) {
        return Err(Invalid(c));
    }
    if name.ends_with('.') || name.ends_with(char::is_whitespace) {
        return Err(Trailing);
    }
    if name.len() > 240 {
        return Err(TooLong);
    }
    if crate::name::reserved(name) {
        return Err(Reserved);
    }
    Ok(())
}
/// 保存先を使えない理由。
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum PlaceIssue {
    InvalidPath,
    Missing,
    NotDirectory,
    NotWritable,
}
/// 同名があるときだけ候補を添える。上限に達したら候補はない。
#[derive(Default, Debug)]
pub struct Inspection {
    pub name: Option<NameIssue>,
    pub parent: Option<PlaceIssue>,
    pub duplicate: bool,
    pub suggestion: Option<String>,
}
/// 時計の刻みが粗いOSでも、同じプロセスの中で二度同じ値を返さない。
fn stamp() -> u64 {
    static LAST: std::sync::Mutex<u64> = std::sync::Mutex::new(0);
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos() as u64;
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    *last = now.max(*last + 1);
    *last
}
fn names(parent: &Path) -> io::Result<HashSet<String>> {
    fs::read_dir(parent)?
        .map(|e| Ok(e?.file_name().to_string_lossy().to_lowercase()))
        .collect()
}
fn available(taken: &HashSet<String>, stem: &str) -> Option<String> {
    if !taken.contains(&stem.to_lowercase()) {
        return Some(stem.into());
    }
    for n in 2..=taken.len() + 1 {
        let candidate = format!("{stem} {n}");
        if candidate.len() > 240 {
            return None;
        }
        if !taken.contains(&candidate.to_lowercase()) {
            return Some(candidate);
        }
    }
    None
}
/// 名前の候補を探せない理由。
#[derive(Debug)]
pub enum UniqueIssue {
    Name(NameIssue),
    Read(io::Error),
    NoRoom,
}
/// 元の名前か、2から始まる最初の空き番号を返す。
pub fn unique(parent: &Path, stem: &str) -> Result<String, UniqueIssue> {
    check_name(stem).map_err(UniqueIssue::Name)?;
    available(&names(parent).map_err(UniqueIssue::Read)?, stem).ok_or(UniqueIssue::NoRoom)
}
fn place(parent: &Path, allow_missing: bool, prefix: &str) -> Result<HashSet<String>, PlaceIssue> {
    use PlaceIssue::*;
    if !parent.is_absolute() || parent.components().any(|c| c == Component::ParentDir) {
        return Err(InvalidPath);
    }
    let mut base = parent;
    loop {
        match fs::metadata(base) {
            Ok(m) if m.is_dir() => break,
            Ok(_) => return Err(NotDirectory),
            Err(e) if e.kind() == ErrorKind::NotFound && allow_missing => {
                base = base.parent().ok_or(Missing)?
            }
            Err(e) if e.kind() == ErrorKind::NotFound => return Err(Missing),
            Err(e) if e.kind() == ErrorKind::NotADirectory => return Err(NotDirectory),
            Err(_) => return Err(NotWritable),
        }
    }
    let probe = format!("{prefix}-{}-{}", std::process::id(), stamp());
    check_name(&probe).map_err(|_| InvalidPath)?;
    let probe = base.join(probe);
    fs::create_dir(&probe)
        .and_then(|()| fs::remove_dir(probe))
        .map_err(|_| NotWritable)?;
    if base == parent {
        names(parent).map_err(|_| NotWritable)
    } else {
        Ok(HashSet::new())
    }
}
/// 既定の保存先は未作成でも最寄りの親で書き込みを試せる。
pub fn inspect(parent: &Path, name: &str, allow_missing: bool, prefix: &str) -> Inspection {
    let mut result = Inspection {
        name: check_name(name).err(),
        ..Default::default()
    };
    match place(parent, allow_missing, prefix) {
        Err(e) => result.parent = Some(e),
        Ok(taken) if result.name.is_none() && taken.contains(&name.to_lowercase()) => {
            result.duplicate = true;
            result.suggestion = available(&taken, name)
        }
        _ => (),
    }
    result
}
/// 最近の作品。last は最終編集時刻（初回登録時は登録時刻、Unix 時間のミリ秒）。
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Entry {
    pub path: PathBuf,
    pub name: String,
    pub last: u64,
}
impl Entry {
    /// いずれの目印も見つからないか調べる。
    pub fn missing(&self, markers: &[&str]) -> bool {
        !markers.iter().any(|m| self.path.join(m).is_file())
    }
}
/// 再度開いた作品の編集時刻を保って先頭に移す。
pub fn opened(recent: &mut Vec<Entry>, mut entry: Entry) {
    if let Some(old) = recent.iter().find(|e| e.path == entry.path) {
        entry.last = old.last
    }
    remove(recent, &entry.path);
    recent.insert(0, entry)
}
/// 変更後の作品名と編集時刻を反映する。
pub fn update(recent: &mut [Entry], path: &Path, name: String, last: u64) {
    if let Some(e) = recent.iter_mut().find(|e| e.path == path) {
        e.name = name;
        e.last = last
    }
}
/// 一覧からだけ外す。
pub fn remove(recent: &mut Vec<Entry>, path: &Path) {
    recent.retain(|e| e.path != path)
}
/// 探し直した作品を重複なく先頭に置く。
pub fn relocate(recent: &mut Vec<Entry>, old: &Path, entry: Entry) {
    if old != entry.path {
        remove(recent, old)
    }
    opened(recent, entry)
}
/// 設定を読み、破損時は退避先も返す。
pub fn load_settings<T: Default + DeserializeOwned>(
    file: &Path,
) -> io::Result<(T, Option<PathBuf>)> {
    let data = match fs::read(file) {
        Ok(d) => d,
        // 入れ替えの途中で落ちた時だけ、元の名前がなく控えがある。
        Err(e) if e.kind() == ErrorKind::NotFound => {
            let kept = fs::read(kept(file)).ok();
            let value = kept.and_then(|d| serde_json::from_slice(&d).ok());
            return Ok((value.unwrap_or_default(), None));
        }
        Err(e) => return Err(e),
    };
    if let Ok(v) = serde_json::from_slice(&data) {
        return Ok((v, None));
    }
    let backup = file.with_file_name(format!("settings.broken-{}.json", stamp()));
    drop(fs::File::create_new(&backup)?);
    if let Err(e) = patient::rename(file, &backup) {
        let _ = fs::remove_file(backup);
        return Err(e);
    }
    Ok((T::default(), Some(backup)))
}
fn kept(file: &Path) -> PathBuf {
    let mut name = file.file_name().unwrap_or_default().to_owned();
    name.push(".old");
    file.with_file_name(name)
}
fn keep(file: &Path) -> io::Result<()> {
    let mut f = fs::File::create(kept(file))?;
    f.write_all(&fs::read(file)?)?;
    f.sync_all()
}
/// 同じフォルダで書き終えてから設定を入れ替える。
pub fn save_settings<T: Serialize>(file: &Path, value: &T) -> io::Result<()> {
    let bytes =
        serde_json::to_vec_pretty(value).map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
    let tmp = file.with_file_name(format!(".settings-{}-{}.tmp", std::process::id(), stamp()));
    let mut f = fs::File::create_new(&tmp)?;
    let written = f.write_all(&bytes).and_then(|()| f.sync_all());
    drop(f);
    written
        .and_then(|()| patient::replace(&tmp, file, || keep(file)))
        .inspect_err(|_| {
            let _ = fs::remove_file(tmp);
            if file.exists() {
                let _ = fs::remove_file(kept(file));
            }
        })?;
    // 後で設定を消した人に、古い設定を返さない。
    let _ = fs::remove_file(kept(file));
    #[cfg(unix)]
    crate::sync::directory(file.parent().unwrap_or(Path::new("")))?;
    Ok(())
}
fn checked(path: &Path) -> io::Result<fs::Metadata> {
    let m = path.symlink_metadata()?;
    if m.is_symlink() || (!m.is_dir() && !m.is_file()) {
        return Err(ErrorKind::Unsupported.into());
    }
    Ok(m)
}
fn copy_tree(from: &Path, to: &Path, skip: &dyn Fn(&Path) -> bool) -> io::Result<()> {
    for item in fs::read_dir(from)? {
        let item = item?;
        let src = item.path();
        let dst = to.join(item.file_name());
        if checked(&src)?.is_dir() {
            fs::create_dir(&dst)?;
            copy_tree(&src, &dst, skip)?
        } else if !skip(&src) {
            let mut file = fs::File::create_new(dst)?;
            io::copy(&mut fs::File::open(src)?, &mut file)?;
        }
    }
    Ok(())
}
/// 新規フォルダへ複製する。除外判定には元ファイルのパスを渡す。
pub fn duplicate(from: &Path, to: &Path, skip: impl Fn(&Path) -> bool) -> io::Result<()> {
    if !checked(from)?.is_dir() {
        return Err(ErrorKind::NotADirectory.into());
    }
    let parent = to.parent().ok_or(ErrorKind::InvalidInput)?;
    let base = if parent.as_os_str().is_empty() {
        Path::new(".")
    } else {
        parent
    };
    if base.canonicalize()?.starts_with(from.canonicalize()?) {
        return Err(ErrorKind::InvalidInput.into());
    }
    fs::create_dir(to)?;
    copy_tree(from, to, &skip).inspect_err(|_| {
        let _ = fs::remove_dir_all(to);
    })
}
/// 一つのファイルの作品を、新しい名前へ複製する。
///
/// 同じ名前があれば `AlreadyExists` で断る。写し終えてから名前を付けるので、
/// 途中で失敗しても、落ちても、`to` に書きかけは残らない。
pub fn duplicate_file(from: &Path, to: &Path) -> io::Result<()> {
    if !checked(from)?.is_file() {
        return Err(ErrorKind::InvalidInput.into());
    }
    let mut src = fs::File::open(from)?;
    copy_file(&mut src, to, |a, b| fs::hard_link(a, b))
}
fn copy_file(
    src: &mut impl io::Read,
    to: &Path,
    link: impl FnOnce(&Path, &Path) -> io::Result<()>,
) -> io::Result<()> {
    let vacant = || match to.symlink_metadata() {
        Ok(_) => Err(io::Error::from(ErrorKind::AlreadyExists)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(e) => Err(e),
    };
    vacant()?;
    let tmp = to.with_file_name(format!(".copy-{}-{}.tmp", std::process::id(), stamp()));
    let mut file = fs::File::create_new(&tmp)?;
    let written = io::copy(src, &mut file).and_then(|_| file.sync_all());
    drop(file);
    let placed = written.and_then(|()| match link(&tmp, to) {
        Err(e) if e.kind() == ErrorKind::AlreadyExists => Err(e),
        // 置き場所が対応していない時は、空いていることをもう一度見て名前を付け替える。
        Err(_) => vacant().and_then(|()| patient::rename(&tmp, to)),
        Ok(()) => Ok(()),
    });
    let _ = fs::remove_file(&tmp);
    placed?;
    #[cfg(unix)]
    crate::sync::directory(to.parent().unwrap_or(Path::new("")))?;
    Ok(())
}

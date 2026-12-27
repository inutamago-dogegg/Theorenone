use super::*;
use std::{sync::mpsc, time::Duration};
#[cfg(windows)]
#[path = "windows_bin.rs"]
mod windows_bin;

/// ごみ箱への移動または復元に失敗した理由。
#[derive(Debug)]
pub enum MoveIssue {
    TooBig(io::Error),
    Unavailable(io::Error),
    TooLong(io::Error),
    Denied(io::Error),
    Other(io::Error),
    Occupied,
    MissingMarker,
}
impl From<io::Error> for MoveIssue {
    fn from(e: io::Error) -> Self {
        match e.kind() {
            ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => Self::Denied(e),
            ErrorKind::InvalidFilename => Self::TooLong(e),
            _ => Self::Other(e),
        }
    }
}
/// ごみ箱から元の場所へ戻すための控え。
#[derive(Debug)]
pub struct Ticket {
    path: PathBuf,
    file: bool,
    #[cfg(not(target_os = "macos"))]
    item: trash::TrashItem,
    #[cfg(target_os = "macos")]
    item: PathBuf,
}
impl Ticket {
    /// 同名がない場合だけ戻し、作品の目印を確認する。
    ///
    /// 一つのファイルの作品では、`markers` を使わず、元の場所にファイルが戻ったかを見る。
    pub fn restore(&self, markers: &[&str]) -> Result<(), MoveIssue> {
        let parent = self
            .path
            .parent()
            .ok_or(io::Error::from(ErrorKind::InvalidInput))?;
        let name = self
            .path
            .file_name()
            .ok_or(io::Error::from(ErrorKind::InvalidInput))?;
        if names(parent)?.contains(&name.to_string_lossy().to_lowercase()) {
            return Err(MoveIssue::Occupied);
        }
        #[cfg(not(target_os = "macos"))]
        trash::os_limited::restore_all([self.item.clone()]).map_err(io::Error::other)?;
        #[cfg(target_os = "macos")]
        fs::rename(&self.item, &self.path)?;
        if self.file {
            return match checked(&self.path) {
                Ok(m) if m.is_file() => Ok(()),
                _ => Err(MoveIssue::MissingMarker),
            };
        }
        if markers.iter().any(|m| self.path.join(m).is_file()) {
            Ok(())
        } else {
            Err(MoveIssue::MissingMarker)
        }
    }
}
/// ごみ箱への移動結果。控えが取れない場合は None。
pub type Outcome = Result<Option<Ticket>, MoveIssue>;
/// 別スレッドの移動処理。結果は一度だけ受け取る。
pub struct MoveJob {
    done: mpsc::Receiver<Outcome>,
}
impl MoveJob {
    /// 作品のフォルダか、一つのファイルの作品を、OSのごみ箱へ送る。
    pub fn start(path: PathBuf) -> Self {
        Self::with(path, send)
    }
    /// 移動処理を指定して開始する。
    pub fn with(path: PathBuf, action: impl FnOnce(&Path) -> Outcome + Send + 'static) -> Self {
        let (tx, done) = mpsc::channel();
        let failed = tx.clone();
        if let Err(e) = std::thread::Builder::new().spawn(move || {
            let _ = tx.send(move_work(&path, action));
        }) {
            let _ = failed.send(Err(e.into()));
        }
        Self { done }
    }
    /// 未完了なら待たずに None を返す。
    pub fn poll(&self) -> Option<Outcome> {
        self.wait(Duration::ZERO)
    }
    /// 指定時間内に完了しなければ None を返す。
    pub fn wait(&self, timeout: Duration) -> Option<Outcome> {
        match self.done.recv_timeout(timeout) {
            Ok(v) => Some(v),
            Err(mpsc::RecvTimeoutError::Timeout) => None,
            Err(e) => Some(Err(MoveIssue::Other(io::Error::other(e)))),
        }
    }
}
fn move_work(path: &Path, action: impl FnOnce(&Path) -> Outcome) -> Outcome {
    if !path.is_absolute()
        || path.file_name().is_none()
        || path.components().any(|c| c == Component::ParentDir)
    {
        return Err(io::Error::from(ErrorKind::InvalidInput).into());
    }
    // 移すとなくなるので、先に見ておく。リンクはここで断る。
    let file = checked(path)?.is_file();
    let result = action(path);
    if result.is_err()
        && matches!(path.symlink_metadata(), Err(e) if e.kind() == ErrorKind::NotFound)
    {
        return Ok(None);
    }
    result.map(|ticket| ticket.map(|ticket| Ticket { file, ..ticket }))
}
#[cfg(windows)]
fn send(path: &Path) -> Outcome {
    Ok(windows_bin::send(path)
        .map_err(|e| windows_bin::cause(&e))?
        .map(|item| Ticket {
            path: path.into(),
            file: false,
            item,
        }))
}
#[cfg(not(any(windows, target_os = "macos")))]
fn send(path: &Path) -> Outcome {
    let matching = || {
        trash::os_limited::list().map(|items| {
            items
                .into_iter()
                .filter(|i| i.original_path() == path)
                .collect::<Vec<_>>()
        })
    };
    let prior = matching().map_err(|e| MoveIssue::Unavailable(io::Error::other(e)))?;
    trash::delete(path).map_err(io::Error::other)?;
    let Ok(after) = matching() else {
        return Ok(None);
    };
    let mut added = after
        .into_iter()
        .filter(|i| !prior.iter().any(|old| old.id == i.id));
    Ok(match (added.next(), added.next()) {
        (Some(item), None) => Some(Ticket {
            path: path.into(),
            file: false,
            item,
        }),
        _ => None,
    })
}
#[cfg(target_os = "macos")]
fn send(path: &Path) -> Outcome {
    let output=std::process::Command::new("/usr/bin/osascript").args(["-l","JavaScript","-e",r#"function run(args){
 ObjC.import('Foundation');
 const dest=Ref();
 if(!$.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError($.NSURL.fileURLWithPath(args[0]),dest,null))throw Error("trash");
 return ObjC.unwrap(dest[0].path);
 }"#,"--"]).arg(path).output()?;
    if !output.status.success() {
        return Err(MoveIssue::Other(io::Error::other(output.status)));
    }
    let value = String::from_utf8(output.stdout).map_err(io::Error::other)?;
    let item = PathBuf::from(value.strip_suffix('\n').unwrap_or(&value));
    Ok(item.is_absolute().then(|| Ticket {
        path: path.into(),
        file: false,
        item,
    }))
}

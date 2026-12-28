use super::*;
use std::time::{Duration, Instant};

const LIMIT: Duration = Duration::from_millis(600);
static PREPARED: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

#[cfg(all(test, feature = "store"))]
thread_local! {
    pub(super) static RELEASE_ON_BUSY: std::cell::Cell<Option<File>> = const { std::cell::Cell::new(None) };
}

fn busy(path: &Path) -> Error {
    Error::Busy(path.into(), std::io::ErrorKind::WouldBlock.into())
}

impl History {
    /// ほかの窓が書いている間、`limit` までロックを待つ。自分の復元の準備中なら、待たずに返す。
    #[cfg(feature = "store")]
    pub(crate) fn lock_within(&self, limit: Duration) -> Result<File> {
        self.check_busy()?;
        let start = Instant::now();
        loop {
            match (self.0.lock)() {
                Err(Error::Busy(..)) if start.elapsed() < limit => {
                    #[cfg(all(test, feature = "store"))]
                    drop(RELEASE_ON_BUSY.take());
                    std::thread::sleep(Duration::from_millis(10))
                }
                result => return result,
            }
        }
    }
    pub(crate) fn check_busy(&self) -> Result<()> {
        if PREPARED.lock().unwrap().is_empty() {
            return Ok(());
        }
        let dir = &self.0.dir;
        if local(dir)?.is_some() {
            let path = dir.canonicalize().at(dir)?;
            if PREPARED.lock().unwrap().contains(&path) {
                return Err(busy(dir));
            }
        }
        Ok(())
    }
}

pub(super) struct Reservation(PathBuf);

impl Reservation {
    pub(super) fn new(dir: &Path) -> Result<Self> {
        check_dir(dir)?;
        let path = dir.canonicalize().at(dir)?;
        if !PREPARED.lock().unwrap().insert(path.clone()) {
            return Err(busy(dir));
        }
        Ok(Self(path))
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        PREPARED.lock().unwrap().remove(&self.0);
    }
}

pub(super) fn acquire(file: File, path: &Path) -> Result<File> {
    let start = Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(fs::TryLockError::Error(e)) => return Err(e).at(path),
            Err(fs::TryLockError::WouldBlock) => {
                let left = LIMIT.saturating_sub(start.elapsed());
                if left.is_zero() {
                    return Err(busy(path));
                }
                std::thread::sleep(left.min(Duration::from_millis(10)));
            }
        }
    }
}

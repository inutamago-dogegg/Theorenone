use super::*;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::{self, JoinHandle};

#[derive(Default)]
struct Warnings {
    seen: BTreeSet<String>,
    pending: std::collections::VecDeque<Error>,
}

#[derive(Default)]
struct State {
    stop: AtomicBool,
    repair: AtomicBool,
    warnings: Mutex<Warnings>,
    #[cfg(test)]
    gate: Mutex<()>,
    #[cfg(test)]
    read: AtomicBool,
    #[cfg(test)]
    before_lock: Mutex<()>,
}

pub(super) struct Verification {
    lock: PathBuf,
    state: Arc<State>,
    worker: Mutex<Option<JoinHandle<()>>>,
}

impl Verification {
    pub(super) fn new(lock: PathBuf) -> Self {
        Self {
            lock,
            state: Arc::default(),
            worker: Mutex::default(),
        }
    }

    pub(super) fn start(&self, dir: &Path, names: Vec<String>) -> Result<()> {
        let mut worker = self.worker.lock().unwrap();
        if names.is_empty() || worker.is_some() {
            return Ok(());
        }
        let state = self.state.clone();
        let root = dir.to_owned();
        let lock = self.lock.clone();
        *worker = Some(
            thread::Builder::new()
                .spawn(move || {
                    if let Err(e) = state.verify(&root, &lock, names) {
                        state.warn("verification", e);
                    }
                })
                .at(dir)?,
        );
        Ok(())
    }

    pub(super) fn take_warning(&self) -> Option<Error> {
        self.state.warnings.lock().unwrap().pending.pop_front()
    }

    pub(super) fn warn(&self, name: &str, error: Error) {
        self.state.warn(name, error);
    }

    pub(super) fn collect(&self, mut disk: Disk) -> Disk {
        self.state.collect(&mut disk);
        disk
    }

    pub(super) fn snapshot(&self, dir: &Path) -> Result<Disk> {
        if !self.state.repair.load(Ordering::Acquire) {
            return Disk::snapshot(dir);
        }
        let mut disk = Disk::scan(dir, true)?;
        // 直せなくても、読んだ物は返す。
        if let Ok(Some(_lock)) = try_lock(&self.lock)
            && disk.repair(dir).unwrap_or(false)
        {
            self.state.repair.store(false, Ordering::Release);
        }
        Ok(disk)
    }

    #[cfg(test)]
    pub(super) fn pause(&self) -> std::sync::MutexGuard<'_, ()> {
        self.state.gate.lock().unwrap()
    }

    /// 読み直しを終え、ロックを取る直前で止める。
    #[cfg(test)]
    pub(super) fn pause_before_lock(&self) -> std::sync::MutexGuard<'_, ()> {
        self.state.before_lock.lock().unwrap()
    }

    #[cfg(test)]
    pub(super) fn has_read(&self) -> bool {
        self.state.read.load(Ordering::Acquire)
    }

    #[cfg(test)]
    pub(super) fn finished(&self) -> bool {
        self.worker
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(JoinHandle::is_finished)
    }
}

impl Drop for Verification {
    fn drop(&mut self) {
        self.state.stop.store(true, Ordering::Relaxed);
        if let Some(worker) = self.worker.get_mut().unwrap().take() {
            let _ = worker.join();
        }
    }
}

fn try_lock(path: &Path) -> Result<Option<File>> {
    local(path.parent().unwrap())?;
    local(path)?;
    let file = File::options().read(true).write(true).open(path).at(path)?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(fs::TryLockError::WouldBlock) => Ok(None),
        Err(fs::TryLockError::Error(e)) => Err(e).at(path),
    }
}

impl State {
    fn warn(&self, name: &str, error: Error) {
        let mut warnings = self.warnings.lock().unwrap();
        if warnings.seen.insert(name.into()) {
            warnings.pending.push_back(error);
        }
    }

    fn collect(&self, disk: &mut Disk) {
        for (name, error) in disk.warnings.drain(..) {
            self.warn(&name, error);
        }
    }

    fn verify(&self, dir: &Path, lock: &Path, names: Vec<String>) -> Result<()> {
        #[cfg(test)]
        drop(self.gate.lock().unwrap());
        for name in names {
            if self.stop.load(Ordering::Relaxed) {
                break;
            }
            local(dir.parent().unwrap())?;
            local(dir)?;
            let path = dir.join(&name);
            let result = if let Some(id) = name.strip_suffix(".point") {
                decode::<Point>(&path, "point").and_then(|p| {
                    if p.id == id && serial(&p.branch).is_some() {
                        Ok(())
                    } else {
                        Err(Error::Corrupt(name.clone()))
                    }
                })
            } else {
                pack(&path).map(drop)
            };
            let Err(error) = result else { continue };
            if matches!(&error, Error::Missing(_, e) if e.kind() == std::io::ErrorKind::NotFound)
                || self.stop.load(Ordering::Relaxed)
            {
                continue;
            }
            // 保存を待たせないよう、読み直してから、写しを書く間だけロックする。
            let mut disk = Disk::scan_inner(dir, true, false, Some(&self.stop))?;
            #[cfg(test)]
            {
                self.read.store(true, Ordering::Release);
                drop(self.before_lock.lock().unwrap());
            }
            if self.stop.load(Ordering::Relaxed) {
                break;
            }
            self.warn(&name, error);
            self.collect(&mut disk);
            let repaired = match try_lock(lock)? {
                Some(_lock) => disk.repair(dir).unwrap_or(false),
                None => false,
            };
            if !repaired {
                self.repair.store(true, Ordering::Release);
            }
            return Ok(());
        }
        Ok(())
    }
}

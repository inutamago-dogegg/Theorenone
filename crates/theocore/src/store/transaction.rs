use super::*;
pub(super) fn component(n: &str) -> Result<()> {
    if n.is_empty()
        || n.ends_with(char::is_whitespace)
        || n.ends_with('.')
        || crate::name::invalid(n).is_some()
        || crate::name::reserved(n)
    {
        return Err(Error::Invalid(n.into()));
    }
    Ok(())
}
pub(super) fn valid(n: &str) -> Result<()> {
    for part in n.split('/') {
        component(part).map_err(|_| Error::Invalid(n.into()))?;
    }
    Ok(())
}
pub(super) fn unique<'a>(keys: impl Iterator<Item = &'a String>) -> Result<()> {
    let mut seen = HashSet::new();
    for n in keys {
        if !seen.insert(n.to_uppercase()) {
            return Err(Error::Invalid(n.clone()));
        }
    }
    Ok(())
}
fn remove(p: &Path) -> Result<()> {
    match patient::remove(p) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        r => r.at(p),
    }
}
fn stage(tmp: &Path, data: &str) -> Result<()> {
    let mut file = File::create_new(tmp).at(tmp)?;
    file.write_all(data.as_bytes()).at(tmp)?;
    file.sync_all().at(tmp)
}
impl Layout {
    pub(super) fn name(self, k: &str) -> Result<()> {
        valid(k)?;
        if self.reserved(k) || !(self.accepts)(k) {
            return Err(Error::Invalid(k.into()));
        }
        Ok(())
    }
    fn reserved(self, k: &str) -> bool {
        let mut parts = k.split('/');
        parts.next().unwrap().eq_ignore_ascii_case(self.workspace)
            && parts.next().is_none_or(|n| {
                matches!(
                    n.to_ascii_lowercase().as_str(),
                    "lock" | "commit.json" | "previous.json" | "state.json" | "staging" | "history"
                ) || n.to_ascii_lowercase().starts_with("damaged-")
            })
    }
}
pub(super) fn path(root: &Path, k: &str) -> Result<PathBuf> {
    let mut p = root.to_owned();
    for part in k.split('/') {
        p.push(part);
        local(&p)?;
    }
    Ok(p)
}
fn read(root: &Path, layout: Layout, k: &str) -> Result<Option<String>> {
    layout.name(k)?;
    optional(&path(root, k)?)
}
impl Store {
    pub(super) fn internal(&self, k: &str) -> String {
        format!("{}/{k}", self.layout.workspace)
    }
    pub(super) fn previous_name(&self) -> String {
        self.internal("previous.json")
    }
    pub(super) fn name(&self, k: &str) -> Result<()> {
        self.layout.name(k)
    }
    pub(super) fn path(&self, k: &str) -> Result<PathBuf> {
        path(&self.root, k)
    }
    pub(super) fn read(&self, k: &str) -> Result<Option<String>> {
        read(&self.root, self.layout, k)
    }
    /// 結果は渡した順に並ぶ。
    pub(super) fn read_all<K: AsRef<str> + Sync>(
        &self,
        names: &[K],
    ) -> Vec<Result<Option<String>>> {
        let (root, layout) = (&self.root, self.layout);
        abreast(names, |k| read(root, layout, k.as_ref()))
    }
    pub(super) fn acquire(&self) -> Result<File> {
        self.acquire_with_retries(20)
    }
    pub(super) fn acquire_with_retries(&self, retries: usize) -> Result<File> {
        if !fs::metadata(&self.root).at(&self.root)?.is_dir() {
            return Err(Error::Missing(
                self.root.clone(),
                io::ErrorKind::NotADirectory.into(),
            ));
        }
        let dir = self.root.join(self.layout.workspace);
        if local(&dir)?.is_none() {
            ensure_dir(&dir)?;
        }
        let p = dir.join("lock");
        local(&p)?;
        let file = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(&p)
            .at(&p)?;
        for i in 0..=retries {
            match file.try_lock() {
                Ok(()) => return Ok(file),
                Err(fs::TryLockError::WouldBlock) if i < retries => {
                    thread::sleep(std::time::Duration::from_millis(10))
                }
                Err(e @ fs::TryLockError::WouldBlock) => return Err(Error::Busy(p, e.into())),
                Err(fs::TryLockError::Error(e)) => return Err(e).at(&p),
            }
        }
        unreachable!()
    }
    pub(super) fn lock(&self) -> Result<File> {
        self.recover_locked(self.acquire()?)
    }
    pub(super) fn recover_locked(&self, file: File) -> Result<File> {
        let log = self.internal("commit.json");
        let path = self.root.join(&log);
        let patch = if local(&path)?.is_some() {
            Some(
                serde_json::from_slice::<Patch>(&fs::read(&path).at(&path)?)
                    .map_err(|_| Error::Corrupt(log))?,
            )
        } else {
            None
        };
        if let Some(p) = &patch {
            unique(p.keys())?;
            for k in p.keys() {
                valid(k)?;
                if k != &self.previous_name()
                    && k != &self.internal("state.json")
                    && self.name(k).is_err()
                {
                    return Err(Error::Unknown(k.clone()));
                }
                self.path(k)?;
            }
        }
        // 検査に失敗した記録と作業途中の原文は一緒に残す。
        for d in self.layout.dirs {
            let dir = self.path(d)?;
            if !dir.is_dir() {
                ensure_dir(&dir)?;
            }
        }
        let tmp = self.root.join(self.internal("staging"));
        if local(&tmp)?.is_some() {
            remove(&tmp)?;
        }
        if let Some(p) = patch {
            #[cfg(unix)]
            sync_parents(&self.root, &p, &path)?;
            Self::replay(&self.root, &p, &tmp, &path, || Ok(()))?;
        }
        Ok(file)
    }
    pub(super) fn transaction(&mut self, p: &Patch, committed: &mut bool) -> Result<()> {
        let tmp = self.root.join(self.internal("staging"));
        let log = self.root.join(self.internal("commit.json"));
        #[cfg(any(test, feature = "fault"))]
        let mut step = {
            let mut n = 0;
            let callback = &mut self.step;
            let path = &log;
            move || {
                n += 1;
                if let Some(f) = callback {
                    f(n).at(path)?;
                }
                Ok(())
            }
        };
        #[cfg(not(any(test, feature = "fault")))]
        let step = || Ok(());
        step()?;
        stage(&tmp, &json(p))?;
        step()?;
        patient::rename(&tmp, &log).at(&log)?;
        *committed = true;
        #[cfg(unix)]
        sync_parents(&self.root, p, &log)?;
        step()?;
        Self::replay(&self.root, p, &tmp, &log, step)
    }
    fn replay(
        root: &Path,
        p: &Patch,
        tmp: &Path,
        log: &Path,
        mut step: impl FnMut() -> Result<()>,
    ) -> Result<()> {
        for (k, v) in p {
            let dest = root.join(k);
            if let Some(data) = v {
                stage(tmp, data)?;
                step()?;
                // 途中で落ちても、確定の記録からもう一度置く。
                patient::replace(tmp, &dest, || Ok(())).at(&dest)?;
            } else {
                remove(&dest)?;
            }
            step()?;
        }
        #[cfg(unix)]
        sync_parents(root, p, log)?;
        remove(log)?;
        step()
    }
    pub(super) fn backup(&self) -> Result<Option<Files>> {
        Ok(self.backup_parts()?.map(|(files, _)| files))
    }
    #[cfg(feature = "history")]
    pub(super) fn replace_backup(&self, files: &Files) -> Result<()> {
        let path = self.path(&self.previous_name())?;
        let old = match fs::read(&path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            r => Some(r.at(&path)?),
        };
        replace_file(&path, old.as_deref(), json(files).as_bytes())
    }
    fn backup_parts(&self) -> Result<Option<(Files, Option<String>)>> {
        let n = self.previous_name();
        let Some(data) = optional(&self.path(&n)?)? else {
            return Ok(None);
        };
        let mut files: Files = serde_json::from_str(&data).map_err(|_| Error::Corrupt(n))?;
        let state = files.remove(&self.internal("state.json"));
        self.validate(&files)?;
        Ok(Some((files, state)))
    }
    /// 開けない作品でも直前の原文を読み出す。
    pub fn previous(root: &Path, layout: Layout) -> Result<Files> {
        let s = Self::empty(root, layout)?;
        let _lock = s.lock()?;
        s.backup()?.ok_or_else(|| Error::Corrupt(s.previous_name()))
    }
    /// 控えと現行の先頭を検証し、ツールが指定した現行名と控えを入れ替える。
    /// 戻り値は作品から外す名前。扱うファイルは、控えになくても全て退避する。
    /// check は控えにない現行のファイルを加えるなど、戻す内容を変更できる。
    pub fn restore(
        root: &Path,
        layout: Layout,
        check: impl FnOnce(&mut Files, Option<&[u8]>) -> Result<Vec<String>>,
    ) -> Result<PathBuf> {
        let mut s = Self::empty(root, layout)?;
        // 人が押した操作なので、ほかの窓の保存を1秒ほど待つ。
        let _lock = s.recover_locked(s.acquire_with_retries(100)?)?;
        let (mut prev, state) = s
            .backup_parts()?
            .ok_or_else(|| Error::Corrupt(s.previous_name()))?;
        let head = s.path(layout.head)?;
        let bytes = match fs::read(&head) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            r => Some(r.at(&head)?),
        };
        let current = check(&mut prev, bytes.as_deref())?;
        s.validate(&prev)?;
        let mut patch: Patch = prev.into_iter().map(|(k, v)| (k, Some(v))).collect();
        if let Some(data) = state {
            s.check_state_version()?;
            patch.insert(s.internal("state.json"), Some(data));
        }
        for k in current {
            s.name(&k)?;
            patch.entry(k).or_insert(None);
        }
        unique(patch.keys())?;
        for k in patch.keys() {
            s.path(k)?;
        }
        let mut index = 1u64;
        let archive = loop {
            let dir = root.join(s.internal(&format!("damaged-{index}")));
            match fs::create_dir(&dir) {
                Ok(()) => {
                    #[cfg(unix)]
                    sync::directory(dir.parent().unwrap()).at(&dir)?;
                    break dir;
                }
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => index += 1,
                Err(e) => return Err(e).at(&dir),
            }
        };
        for d in layout.dirs {
            copy_tree(&root.join(d), &archive.join(d))?;
        }
        // 控えにない追加ファイルも、作品に残したまま退避先へ写す。
        let mut saved: BTreeSet<String> = patch.keys().cloned().collect();
        for entry in fs::read_dir(root).at(root)? {
            let e = entry.at(root)?;
            if let Ok(n) = e.file_name().into_string()
                && s.name(&n).is_ok()
                && e.file_type().at(root)?.is_file()
            {
                saved.insert(n);
            }
        }
        for k in &saved {
            let src = root.join(k);
            let dst = archive.join(k);
            if local(&src)?.is_some() && !dst.try_exists().at(&dst)? {
                ensure_dir(dst.parent().unwrap())?;
                fs::copy(src, &dst).at(&dst)?;
            }
        }
        s.transaction(&patch, &mut false)?;
        Ok(archive)
    }
}
fn copy_tree(src: &Path, dst: &Path) -> Result<()> {
    ensure_dir(dst)?;
    for entry in fs::read_dir(src).at(src)? {
        let e = entry.at(src)?;
        let p = e.path();
        let d = dst.join(e.file_name());
        if let Some(m) = local(&p)? {
            if m.is_dir() {
                copy_tree(&p, &d)?;
            } else if m.is_file() {
                fs::copy(&p, &d).at(&d)?;
            }
        }
    }
    Ok(())
}

#[cfg(unix)]
fn sync_parents(root: &Path, patch: &Patch, log: &Path) -> Result<()> {
    let workspace = log.parent().unwrap();
    sync::directory(workspace).at(workspace)?;
    let mut seen = HashSet::from([workspace.to_owned()]);
    for (name, value) in patch {
        let parent = root.join(Path::new(name).parent().unwrap());
        if seen.insert(parent.clone()) {
            match sync::directory(&parent) {
                Err(e) if value.is_none() && e.kind() == io::ErrorKind::NotFound => (),
                result => result.at(&parent)?,
            }
        }
    }
    Ok(())
}

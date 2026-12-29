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
pub(super) fn remove(p: &Path) -> Result<()> {
    match patient::remove(p) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
        r => r.at(p),
    }
}
#[cfg(test)]
thread_local! {
    /// 作品のフォルダへ書いた量。
    pub(super) static WRITTEN: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}
pub(super) fn stage(tmp: &Path, data: &str) -> Result<()> {
    #[cfg(test)]
    WRITTEN.set(WRITTEN.get() + data.len());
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
                    "lock"
                        | "commit.json"
                        | "previous.json"
                        | "previous.log"
                        | "state.json"
                        | "staging"
                        | "history"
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
    pub(super) fn lock(&mut self) -> Result<File> {
        self.recover_locked(self.acquire()?)
    }
    pub(super) fn recover_locked(&mut self, file: File) -> Result<File> {
        self.recover()?;
        Ok(file)
    }
    /// 作品の鍵を持って呼ぶ。確定の記録が読めなければ、何も変えずに Err。
    fn recover(&mut self) -> Result<()> {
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
        self.ensure_dirs()?;
        let tmp = self.root.join(self.internal("staging"));
        if local(&tmp)?.is_some() {
            remove(&tmp)?;
        }
        if let Some(mut p) = patch {
            #[cfg(unix)]
            sync_parents(&self.root, &p, &path)?;
            self.yield_to_outside(&mut p)?;
            Self::replay(&self.root, &p, &tmp, &path, || Ok(()))?;
        }
        Ok(())
    }
    fn ensure_dirs(&self) -> Result<()> {
        for d in self.layout.dirs {
            let dir = self.path(d)?;
            if !dir.is_dir() {
                ensure_dir(&dir)?;
            }
        }
        Ok(())
    }
    /// 止まっている間に外で変わったファイルは、確定の記録で上書きしない。
    /// 書いていた本文は damaged-<番号> に退避し、置き直す対象から外す。
    fn yield_to_outside(&mut self, patch: &mut Patch) -> Result<()> {
        // 前の版の記録は、確定する前の本文を中に持つ。今の版は控えの並びに持つ。
        let before = match patch.get(&self.previous_name()) {
            Some(Some(v)) => serde_json::from_str(v).into_iter().collect(),
            _ => self.known(),
        };
        let mut aside = Files::new();
        let mut outside = Vec::new();
        for (k, new) in patch.iter() {
            if self.name(k).is_err() || (self.layout.ephemeral)(k) {
                continue;
            }
            let path = self.path(k)?;
            let disk = match fs::read(&path) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                r => r.at(&path)?,
            };
            let same = |v: Option<&String>| v.is_some_and(|v| v.as_bytes() == disk);
            if same(new.as_ref())
                || before.iter().any(|f: &Files| same(f.get(k)))
                || self.set_aside_before(k, &disk)?
            {
                continue;
            }
            outside.push(k.clone());
            if let Some(v) = new
                && !self.set_aside_before(k, v.as_bytes())?
            {
                aside.insert(k.clone(), v.clone());
            }
        }
        if !aside.is_empty() {
            let archive = self.new_archive()?;
            for (k, v) in &aside {
                let path = archive.join(k);
                ensure_dir(path.parent().unwrap())?;
                stage(&path, v)?;
                #[cfg(unix)]
                sync::directory(path.parent().unwrap()).at(&path)?;
            }
            self.set_aside = Some(archive);
        }
        for k in outside {
            patch.remove(&k);
        }
        Ok(())
    }
    fn archive(&self, index: u64) -> PathBuf {
        self.root.join(self.internal(&format!("damaged-{index}")))
    }
    /// 同じ本文が退避先のどれかにあるか。
    fn set_aside_before(&self, k: &str, data: &[u8]) -> Result<bool> {
        for index in 1u64.. {
            let dir = self.archive(index);
            if local(&dir)?.is_none() {
                break;
            }
            let path = path(&dir, k)?;
            match fs::read(&path) {
                Ok(v) if v == data => return Ok(true),
                Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e).at(&path),
                _ => (),
            }
        }
        Ok(false)
    }
    fn new_archive(&self) -> Result<PathBuf> {
        for index in 1u64.. {
            let dir = self.archive(index);
            match fs::create_dir(&dir) {
                Ok(()) => {
                    #[cfg(unix)]
                    sync::directory(dir.parent().unwrap()).at(&dir)?;
                    return Ok(dir);
                }
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
                Err(e) => return Err(e).at(&dir),
            }
        }
        unreachable!()
    }
    /// 保存の途中で止まっている間に外で変わり、書いていた本文を退避した先。一度だけ返す。
    pub fn take_set_aside(&mut self) -> Option<PathBuf> {
        self.set_aside.take()
    }
    /// 作品を一つの時点のまま新しいフォルダへ写す。途中の保存があれば、そろえてから写す。
    /// 写す間はほかの窓の保存を待たせる。除外判定には元ファイルのパスを渡す。
    #[cfg(feature = "works")]
    pub fn duplicate(
        root: &Path,
        layout: Layout,
        to: &Path,
        skip: impl Fn(&Path) -> bool,
    ) -> Result<()> {
        let mut s = Self::empty(root, layout)?;
        // 人が押した操作なので、ほかの窓の保存を1秒ほど待つ。
        let _lock = s.recover_locked(s.acquire_with_retries(100)?)?;
        let lock = root.join(s.internal("lock"));
        crate::works::duplicate(root, to, |p| p == lock || skip(p)).at(root)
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
        Ok(self.kept_previous()?.map(|(files, _)| files))
    }
    #[cfg(feature = "history")]
    pub(super) fn replace_backup(&self, files: &Files) -> Result<()> {
        let path = self.path(&self.previous_name())?;
        let old = match fs::read(&path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => None,
            r => Some(r.at(&path)?),
        };
        let new = json(files);
        if old.as_deref() != Some(new.as_bytes()) {
            replace_file(&path, old.as_deref(), new.as_bytes())?;
        }
        // 前の並びを、同じ中身に戻った写しへ重ねない。
        self.drop_journal()
    }
    /// 開けない作品でも直前の原文を読み出す。
    pub fn previous(root: &Path, layout: Layout) -> Result<Files> {
        let mut s = Self::empty(root, layout)?;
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
        s.settle_previous()?;
        let (mut prev, state) = s
            .kept_previous()?
            .ok_or_else(|| Error::Corrupt(s.previous_name()))?;
        let current = check(&mut prev, s.head_bytes()?.as_deref())?;
        s.validate(&prev)?;
        let mut patch: Patch = prev.into_iter().map(|(k, v)| (k, Some(v))).collect();
        if let Some(data) = state {
            s.check_state_version()?;
            patch.insert(s.internal("state.json"), Some(data));
        }
        s.replace_names(&mut patch, current)?;
        let archive = s.archive_current(patch.keys().cloned().collect())?;
        s.transaction(&patch, &mut false)?;
        Ok(archive)
    }
    /// 作品も控えも開けない時に、`History::reader` で読んだ一時点へ戻す。
    /// 控え、状態、確定の記録のどれが壊れていても進み、元のバイトのまま本体と一緒に退避する。
    /// check と戻り値は `restore` と同じ。履歴、資料、知らない名前のファイルには触れない。
    /// 先頭のファイルがない、名前が不正、別の窓が保存中、新しい版の記録がある時は、作品を変えずに Err。
    /// 途中で落ちても、次に開くか、もう一度呼べば続けられる。
    pub fn restore_from(
        root: &Path,
        layout: Layout,
        files: Files,
        check: impl FnOnce(&mut Files, Option<&[u8]>) -> Result<Vec<String>>,
    ) -> Result<PathBuf> {
        Self::empty(root, layout)?.restore_files(files, check)
    }
    pub(super) fn restore_files(
        mut self,
        mut files: Files,
        check: impl FnOnce(&mut Files, Option<&[u8]>) -> Result<Vec<String>>,
    ) -> Result<PathBuf> {
        self.validate_work(&files)?;
        let _lock = self.acquire_with_retries(100)?;
        self.check_state_version()?;
        match self.recover() {
            // 読めない記録は退避し、これから書く記録で置き換える。
            Err(Error::Corrupt(_) | Error::Invalid(_)) => (),
            r => r?,
        }
        let current = check(&mut files, self.head_bytes()?.as_deref())?;
        self.validate_work(&files)?;
        // 控えも、`restore` の後と同じに、戻した形にそろえる。
        let backup = json(&files);
        let mut patch: Patch = files.into_iter().map(|(k, v)| (k, Some(v))).collect();
        self.replace_names(&mut patch, current)?;
        let internal = [
            "commit.json",
            "previous.json",
            "previous.log",
            "staging",
            "state.json",
        ]
        .map(|k| self.internal(k));
        let mut saved: BTreeSet<String> = patch.keys().cloned().collect();
        saved.extend(internal);
        patch.insert(self.previous_name(), Some(backup));
        let state = self.internal("state.json");
        match self.read_state() {
            Err(Error::Corrupt(_)) => _ = patch.insert(state, None),
            r => _ = r?,
        }

        let archive = self.archive_current(saved)?;
        self.ensure_dirs()?;
        // 新しい控えに古い並びを重ねない。確定する前に落ちても、読める控えは残す。
        match self.settle_previous() {
            Err(Error::Corrupt(_) | Error::Invalid(_)) => (),
            r => r?,
        }
        self.drop_journal()?;
        remove(&self.root.join(self.internal("staging")))?;
        self.transaction(&patch, &mut false)?;
        Ok(archive)
    }
    fn validate_work(&self, files: &Files) -> Result<()> {
        self.validate(files)?;
        if !files.contains_key(self.layout.head) {
            return Err(Error::Invalid(self.layout.head.into()));
        }
        Ok(())
    }
    fn head_bytes(&self) -> Result<Option<Vec<u8>>> {
        let head = self.path(self.layout.head)?;
        match fs::read(&head) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
            r => r.at(&head).map(Some),
        }
    }
    /// 今の作品から外す名前を足し、置き換える名前の全体を確かめる。
    fn replace_names(&self, patch: &mut Patch, current: Vec<String>) -> Result<()> {
        for k in current {
            self.name(&k)?;
            patch.entry(k).or_insert(None);
        }
        unique(patch.keys())?;
        for k in patch.keys() {
            self.path(k)?;
        }
        Ok(())
    }
    /// 今の作品を、動かさずに退避先へ写す。
    fn archive_current(&self, mut saved: BTreeSet<String>) -> Result<PathBuf> {
        let root = &self.root;
        let archive = self.new_archive()?;
        for d in self.layout.dirs {
            let src = root.join(d);
            if local(&src)?.is_some() {
                copy_tree(&src, &archive.join(d))?;
            }
        }
        // 控えにない追加ファイルも、作品に残したまま退避先へ写す。
        for entry in fs::read_dir(root).at(root)? {
            let e = entry.at(root)?;
            if let Ok(n) = e.file_name().into_string()
                && self.name(&n).is_ok()
                && e.file_type().at(root)?.is_file()
            {
                saved.insert(n);
            }
        }
        for k in &saved {
            let src = root.join(k);
            let dst = archive.join(k);
            if local(&src)?.is_some() && !dst.try_exists().at(&dst)? {
                let dir = dst.parent().unwrap();
                ensure_dir(dir)?;
                copy(&src, &dst)?;
                #[cfg(unix)]
                sync::directory(dir).at(dir)?;
            }
        }
        Ok(archive)
    }
}
/// 元を置き換える前に、写しをディスクへ書き終える。
fn copy(src: &Path, dst: &Path) -> Result<()> {
    #[cfg(test)]
    super::failures::step()?;
    let mut from = File::open(src).at(src)?;
    let mut to = File::create_new(dst).at(dst)?;
    io::copy(&mut from, &mut to).at(dst)?;
    to.sync_all().at(dst)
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
                copy(&p, &d)?;
            }
        }
    }
    #[cfg(unix)]
    sync::directory(dst).at(dst)?;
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

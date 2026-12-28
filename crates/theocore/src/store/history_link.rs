use super::*;
use crate::history::{Addition, BranchError, Choice, History, Options, Reason, Restored, Target};
/// 閉じる時と、人が押した操作で、ほかの窓の保存を待つ長さ。
const WAIT: std::time::Duration = std::time::Duration::from_secs(1);
impl Store {
    /// 時点を残す前に、手元と違うディスクの形を検査する。false なら手元の原文を残す。
    /// 作品が使っていないファイルは、ここで外せる。
    pub fn check_record(&mut self, valid: impl Fn(&mut Files) -> bool + Send + Sync + 'static) {
        self.record_check = Some(Box::new(valid));
    }

    /// 履歴を接続する。記録の失敗は take_warning に残す。
    /// 自動の記録がほかの窓の保存と重なっただけなら知らせず、形を持っておいて次の機会に残す。
    pub fn history(&mut self, options: Options) -> (History, Choice) {
        if let Some(previous) = self.history.take() {
            // つなぎ直すと持っていた形が消えるので、先に残す。
            if previous.has_deferred()
                && let Err(e) = previous
                    .lock_within(WAIT)
                    .and_then(|lock| previous.record_deferred(lock))
            {
                self.warn(e)
            }
            while let Some(e) = previous.take_warning() {
                self.warnings.push_back(e);
            }
        }
        let root = self.root.clone();
        let layout = self.layout;
        let h = History::with_lock(
            &self.root.join(self.internal("history")),
            self.root.join(layout.workspace).join("lock"),
            layout.ephemeral,
            options,
            move || Store::empty(&root, layout)?.acquire(),
        );
        let mut choice = Choice::First;
        let result = h
            .check_busy()
            .and_then(|()| self.resume())
            .and_then(|lock| h.open_locked(lock, self.raw(), self.read_state(), &mut choice));
        if choice == Choice::Recorded {
            self.branch = BranchStatus::Recorded
        } else if self.branch != BranchStatus::Newer {
            self.branch = BranchStatus::Unknown
        }
        if let Err(e) = result {
            self.warn(e)
        }
        let auto = h.clone();
        self.hook = Some(Box::new(move |store, raw| {
            match auto.auto_with(raw, || store.record_files(raw)) {
                Err(Error::Busy(..)) => Ok(()),
                result => result.map(|_| ()),
            }
        }));
        self.history = Some(h.clone());
        (h, choice)
    }
}
impl History {
    fn check(&self, s: &Store) -> Result<()> {
        if !s.history.as_ref().is_some_and(|h| self.same(h)) {
            return Err(Error::Invalid("history".into()));
        }
        Ok(())
    }

    fn save_store(&self, s: &Store, reason: Reason, name: Option<String>) -> Result<String> {
        self.check(s)?;
        let lock = self.lock_within(WAIT)?;
        self.capture_locked(lock, s.raw(), reason, name, false, || {
            s.record_files(s.raw())
        })
    }

    /// 閉じる直前の形を残す。別の窓の変更が `check_record` に通れば、控えもその形に合わせる。
    /// 接続先が違う場合や、記録か控えを書けない場合は Err。
    pub fn close(&self, s: &Store) -> Result<()> {
        self.check(s)?;
        let lock = self.lock_within(WAIT)?;
        let mut backup = Ok(());
        self.capture_locked(lock, s.raw(), Reason::Auto, None, false, || {
            let files = s.record_files(s.raw())?;
            // 確かめていない形で、使える控えを上書きしない。
            if s.record_check.is_some() {
                backup = s.replace_backup(&files);
            }
            Some(files)
        })?;
        backup
    }
    /// 今の形に名前を付ける。
    /// 接続先が違う場合や時点と名前を記録できない場合は Err。
    pub fn named(&self, s: &Store, name: String) -> Result<String> {
        self.save_store(s, Reason::Named, Some(name))
    }

    /// 本人が自分で保存したことを残す。直前もそうなら、同じ中身では増やさない。
    /// 接続先が違う場合や記録できない場合は Err。
    pub fn saved(&self, s: &Store) -> Result<String> {
        self.save_store(s, Reason::Saved, None)
    }

    /// 昔の形から持ってくるなど、人が押した変更の直前を残す。種類は自動の記録と同じ。
    /// 接続先が違う場合や記録できない場合は Err。
    pub fn before_change(&self, s: &Store) -> Result<String> {
        self.save_store(s, Reason::Auto, None)
    }

    /// AI による変更の直前を残す。
    /// 接続先が違う場合や記録できない場合は Err。
    pub fn before_ai(&self, s: &Store) -> Result<String> {
        self.save_store(s, Reason::BeforeAi, None)
    }

    /// 見ていた印を確かめ、原文と案をまとめて戻す。
    /// 版の不一致、指定時点の読み込みや作品の確定の失敗は Err。
    pub fn restore(&self, s: &mut Store, seen: &str, id: &str) -> Result<Restored> {
        self.change(s, seen, Target::Restore(id))
    }
    /// 今の形または指定時点から別案を作り、移る。
    /// 版の不一致、元の読み込みや別案の確定の失敗は Err。
    pub fn fork(
        &self,
        s: &mut Store,
        seen: &str,
        from: Option<&str>,
        name: String,
    ) -> Result<Restored> {
        self.change(s, seen, Target::Fork(from, name))
    }
    /// 案の末尾へ移る。今の案なら書き込まない。
    /// 版の不一致、移動先の読み込みや作品の確定の失敗は Err。
    pub fn switch(&self, s: &mut Store, seen: &str, id: &str) -> Result<Option<Restored>> {
        self.check(s)?;
        if self.branch().as_deref() == Some(id) {
            return Ok(None);
        }
        self.change(s, seen, Target::Switch(id)).map(Some)
    }
    /// 作品を復旧してから別案の時点と状態の両方を調べる。
    /// 接続先の不一致、復旧や照合の失敗は Err。
    pub fn store_request_status(
        &self,
        s: &mut Store,
        id: &str,
        time: Option<u64>,
    ) -> Result<RequestStatus> {
        self.check(s)?;
        self.check_busy()?;
        let _lock = s.resume()?;
        self.status_locked(s.read_state(), id, time)
    }
    /// 作品を変えず、開いていない案へ一時点を足す。
    /// 現在の案、依頼や版の不一致、指定番号以降の破損、記録失敗は Err。
    pub fn add_to_branch(
        &self,
        s: &mut Store,
        request: Addition<'_>,
    ) -> std::result::Result<Confirmation, BranchError> {
        self.check(s)?;
        self.check_busy()?;
        let _lock = s.resume()?;
        s.validate(request.raw)?;
        if !request.raw.contains_key(s.layout.head) {
            return Err(Error::Invalid(s.layout.head.into()).into());
        }
        self.add_locked(s.read_state()?, request)
    }
    fn change(&self, s: &mut Store, seen: &str, target: Target<'_>) -> Result<Restored> {
        self.check(s)?;
        let lock = s.resume_with(self.lock_within(WAIT)?)?;
        let state = s.read_state()?;
        let current = s.disk_hashes()?;
        if seen != s.stamp() || current != s.stamps.hashes {
            return Err(s.stamps.stale(seen, &current));
        }

        let mut patch = Patch::new();
        let prepared = self.prepare_locked(lock, s.raw(), state, target, |raw| {
            s.validate(raw)?;
            if !raw.contains_key(s.layout.head) {
                return Err(Error::Corrupt(s.layout.head.into()));
            }

            for k in raw.keys().chain(s.raw().keys()) {
                if raw.get(k) != s.raw().get(k) {
                    patch.insert(k.clone(), raw.get(k).cloned());
                }
            }
            unique(patch.keys())?;
            s.check_disk(&patch)?;

            Ok(())
        })?;
        s.stage_text(&mut patch, prepared.state.clone())?;
        let restored = prepared.restored.clone();
        s.commit_patch(patch, restored.raw.clone())?;
        s.branch = BranchStatus::Recorded;
        s.notify = false;
        if let Err(e) = prepared.done() {
            s.warn(e)
        }
        Ok(restored)
    }
}

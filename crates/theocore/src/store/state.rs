use super::*;
pub use crate::state::{BranchStatus, Confirmation, RequestStatus};
use crate::state::{State, hex, mark};
use sha2::{Digest, Sha256};
use std::collections::VecDeque;
const RECENT: usize = 16;
/// 比較対象の原文から版の印を作る。
pub fn stamp(layout: Layout, raw: &Files) -> String {
    let hashes = raw
        .iter()
        .filter(|(k, _)| !(layout.ephemeral)(k))
        .map(|(k, v)| (k.clone(), hex(Sha256::digest(v))))
        .collect();
    mark(&hashes)
}

fn apply(hashes: &mut Files, layout: Layout, patch: &Patch) {
    for (k, v) in patch {
        if (layout.ephemeral)(k) {
            continue;
        }
        if let Some(text) = v {
            hashes.insert(k.clone(), hex(Sha256::digest(text)));
        } else {
            hashes.remove(k);
        }
    }
}

#[derive(Default)]
pub(super) struct Stamps {
    pub(super) hashes: Files,
    recent: VecDeque<(String, Files)>,
}

impl Stamps {
    pub(super) fn update(&mut self, layout: Layout, patch: &Patch) {
        if patch.keys().all(|k| (layout.ephemeral)(k)) {
            return;
        }
        if self.recent.len() == RECENT {
            self.recent.pop_front();
        }
        self.recent
            .push_back((mark(&self.hashes), self.hashes.clone()));
        apply(&mut self.hashes, layout, patch);
    }

    pub(super) fn adopt(&mut self, layout: Layout, old: &Files, raw: &Files) {
        let mut patch = Patch::new();
        for (k, v) in raw {
            if old.get(k) != Some(v) {
                patch.insert(k.clone(), Some(v.clone()));
            }
        }
        for k in old.keys() {
            if !raw.contains_key(k) {
                patch.insert(k.clone(), None);
            }
        }
        self.update(layout, &patch);
    }

    pub(super) fn stale(&self, seen: &str, disk: &Files) -> Error {
        let base = if seen == mark(&self.hashes) {
            Some(&self.hashes)
        } else {
            self.recent.iter().find(|(s, _)| s == seen).map(|(_, h)| h)
        };
        let changed = base.map(|old| {
            old.keys()
                .chain(disk.keys())
                .filter(|k| old.get(*k) != disk.get(*k))
                .cloned()
                .collect::<BTreeSet<_>>()
                .into_iter()
                .collect()
        });
        Error::Stale {
            current: mark(disk),
            changed,
        }
    }
}

impl Store {
    /// 手元で採用している原文の印を返す。
    pub fn stamp(&self) -> String {
        mark(&self.stamps.hashes)
    }

    /// 開いたときに案を読み取れたかを返す。
    pub fn branch_status(&self) -> BranchStatus {
        self.branch
    }

    /// 作品のロック中に案と視点を読み出す。
    pub(crate) fn read_state(&self) -> Result<Option<State>> {
        let name = self.internal("state.json");
        let path = self.path(&name)?;
        let bytes = match fs::read(&path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            r => r.at(&path)?,
        };
        let text = std::str::from_utf8(&bytes).map_err(|_| Error::Corrupt(name.clone()))?;
        State::parse(text).map(Some).map_err(|e| match e {
            Error::Newer(_) => Error::Newer(name),
            _ => Error::Corrupt(name),
        })
    }
    fn history_unknown(&self) -> bool {
        #[cfg(feature = "history")]
        {
            self.history.is_some() && self.branch == BranchStatus::Unknown
        }
        #[cfg(not(feature = "history"))]
        {
            false
        }
    }

    fn has_branch(&self, state: &State) -> bool {
        state.branch.as_deref().is_some_and(|b| !b.is_empty())
            && self
                .path(&self.internal("history"))
                .is_ok_and(|p| p.is_dir())
    }

    pub(super) fn inspect_state(&mut self) {
        match self.read_state() {
            Ok(Some(state)) if self.has_branch(&state) => self.branch = BranchStatus::Recorded,
            Err(Error::Newer(_)) => self.branch = BranchStatus::Newer,
            Err(e @ Error::Corrupt(_)) => {
                self.warn(e);
                if let Err(e) = self.quarantine() {
                    self.warn(e);
                }
            }
            Err(e) => self.warn(e),
            _ => (),
        }
    }

    fn quarantine(&self) -> Result<()> {
        let path = self.path(&self.internal("state.json"))?;
        let mut index = 1u64;
        loop {
            let dest = path.with_file_name(format!("damaged-state-{index}.json"));
            if local(&dest)?.is_none() {
                patient::rename(&path, &dest).at(&path)?;
                #[cfg(unix)]
                sync::directory(path.parent().unwrap()).at(&path)?;
                return Ok(());
            }
            index += 1;
        }
    }

    pub(super) fn check_state_version(&self) -> Result<()> {
        match self.read_state() {
            Ok(_) | Err(Error::Corrupt(_)) => Ok(()),
            Err(e) => Err(e),
        }
    }

    /// 作品をロックして復旧し、同じ依頼の確定結果を返す。
    pub fn previous_request(&mut self, id: &str, body: &str) -> Result<Option<Confirmation>> {
        self.run(|s| {
            let _lock = s.resume()?;
            match s.read_state()? {
                Some(state) => state.previous(id, body),
                None => Ok(None),
            }
        })
    }

    /// 復旧を済ませて番号を調べる。時刻は Unix ミリ秒。
    pub fn request_status(&mut self, id: &str, time: Option<u64>) -> Result<RequestStatus> {
        self.run(|s| {
            let _lock = s.resume()?;
            State::request_status(
                s.read_state(),
                |b| {
                    !b.is_empty()
                        && s.path(&s.internal("history")).is_ok_and(|p| p.is_dir())
                        && !s.history_unknown()
                },
                id,
                time,
            )
        })
    }

    // ロック中に別の書き手が追加した名前も含めて読む。
    fn scan_disk(&self, mut visit: impl FnMut(String, Option<String>)) -> Result<()> {
        let mut names: BTreeSet<_> = self.stamps.hashes.keys().cloned().collect();
        for dir in ["", self.layout.workspace]
            .into_iter()
            .chain(self.layout.dirs.iter().copied())
        {
            let path = if dir.is_empty() {
                self.root.clone()
            } else {
                self.path(dir)?
            };
            for entry in fs::read_dir(&path).at(&path)? {
                let entry = entry.at(&path)?;
                let Ok(file) = entry.file_name().into_string() else {
                    continue;
                };
                let name = if dir.is_empty() {
                    file
                } else {
                    format!("{dir}/{file}")
                };
                if !entry.file_type().at(&path)?.is_dir()
                    && self.name(&name).is_ok()
                    && !(self.layout.ephemeral)(&name)
                {
                    names.insert(name);
                }
            }
        }
        let names: Vec<_> = names.into_iter().collect();
        let found = self.read_all(&names);
        for (k, disk) in names.into_iter().zip(found) {
            visit(k, disk?);
        }
        Ok(())
    }

    #[cfg(feature = "history")]
    pub(super) fn record_files(&self, raw: &Files) -> Option<Files> {
        // 書き込みの途中で落ちた作品は、開き直すまで新旧が混ざっている。
        if local(&self.path(&self.internal("commit.json")).ok()?)
            .ok()?
            .is_some()
        {
            return None;
        }
        let mut files: Files = raw
            .iter()
            .filter(|(k, _)| (self.layout.ephemeral)(k))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        self.scan_disk(|k, disk| {
            if let Some(v) = disk {
                files.insert(k, v);
            }
        })
        .ok()?;
        if &files == raw {
            return None;
        }
        let valid = match &self.record_check {
            Some(check) => check(&mut files) && &files != raw,
            None => raw.keys().all(|k| files.contains_key(k)),
        };
        valid.then_some(files)
    }

    pub(super) fn disk_hashes(&self) -> Result<Files> {
        let mut hashes = self.stamps.hashes.clone();
        self.scan_disk(|k, disk| {
            if disk.as_ref() != self.raw.get(&k) {
                if let Some(v) = disk {
                    hashes.insert(k, hex(Sha256::digest(v)));
                } else {
                    hashes.remove(&k);
                }
            }
        })?;
        Ok(hashes)
    }

    /// 案と視点を含む記録を、作品と同じ確定に加える。
    pub(crate) fn stage_text(&self, patch: &mut Patch, state: String) -> Result<()> {
        let name = self.internal("state.json");
        let path = self.path(&name)?;
        if !self.raw.is_empty() && patch.keys().any(|k| !(self.layout.ephemeral)(k)) {
            let prev = self.previous_name();
            self.path(&prev)?;
            let mut files = self.raw.clone();
            files.insert(
                name.clone(),
                optional(&path)?.unwrap_or_else(|| json(&State::new_record())),
            );
            patch.insert(prev, Some(json(&files)));
        }
        patch.insert(name, Some(state));
        Ok(())
    }

    /// 見ていた版に対して番号付きの依頼を確定する。時刻は Unix ミリ秒。
    pub fn commit_request(
        &mut self,
        seen: &str,
        id: &str,
        body: &str,
        time: Option<u64>,
        next: Files,
        result: String,
    ) -> Result<Confirmation> {
        self.run(|s| {
            let _lock = s.resume()?;
            let state = s.read_state()?.unwrap_or_else(State::new_record);
            if let Some(reply) = state.previous(id, body)? {
                return Ok(reply);
            }
            let mut hashes = s.disk_hashes()?;
            if seen != mark(&hashes) || hashes != s.stamps.hashes {
                return Err(s.stamps.stale(seen, &hashes));
            }
            let mut patch = s.changes(&next)?;
            s.check_disk(&patch)?;
            apply(&mut hashes, s.layout, &patch);
            let (state, reply) = state.confirm(id, body, time, mark(&hashes), result)?;
            s.stage_text(&mut patch, state.text())?;
            s.commit_patch(patch, next)?;
            Ok(reply)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stamp_format() {
        use super::super::failures::support::L;
        let raw = Files::from([
            ("project.json".into(), "abc".into()),
            (format!("{}/view.json", L.workspace), "除外".into()),
        ]);
        let line =
            b"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad project.json\n";
        assert_eq!(stamp(L, &raw), format!("1:{}", hex(Sha256::digest(line))));
    }
}

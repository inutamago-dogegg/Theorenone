use super::*;
use crate::state::Confirmation;
pub(super) enum LabelChange {
    Name(String),
    Deleted(Option<u64>),
}

/// 案の最初と最後、分岐元と表示名。名前がなければ番号で識別する。
#[derive(Debug)]
pub struct Branch {
    pub id: String,
    pub name: Option<String>,
    pub deleted: Option<u64>,
    pub first: String,
    pub last: String,
    pub parent_branch: Option<String>,
    pub parent_point: Option<String>,
    pub current: bool,
    pub labels_damaged: bool,
    pub stamp: String,
}

/// 今の案に対する禁止操作と記録の失敗。
#[derive(Debug)]
pub enum BranchError {
    Current,
    History(Error),
}
impl From<Error> for BranchError {
    fn from(e: Error) -> Self {
        Self::History(e)
    }
}

/// 開いていない案へ送る依頼。body は依頼の原文。
#[derive(Clone, Copy)]
pub struct Addition<'a> {
    pub branch: &'a str,
    /// 依頼を出したときの案の末尾の時点番号。
    pub last: &'a str,
    pub seen: &'a str,
    pub id: &'a str,
    pub body: &'a str,
    pub raw: &'a Files,
}

pub(crate) enum Target<'a> {
    Restore(&'a str),
    Fork(Option<&'a str>, String),
    Switch(&'a str),
}

impl Reader {
    /// 時点から案を数え直す。削除済みの案も含む。
    pub fn branches(&self) -> Vec<Branch> {
        let points = &self.disk.catalog.points;
        let by_id: BTreeMap<_, _> = points.iter().map(|p| (&p.id, p)).collect();
        let mut heads = BTreeMap::new();
        for p in points {
            heads.insert(&p.branch, p);
        }
        heads
            .into_iter()
            .map(|(id, last)| {
                let parent_point = by_id.get(id).and_then(|p| p.parent.clone());
                let parent_branch = parent_point
                    .as_ref()
                    .and_then(|k| by_id.get(k))
                    .map(|p| p.branch.clone());
                let label = self.disk.labels.branches.get(id);
                Branch {
                    id: id.clone(),
                    first: id.clone(),
                    last: last.id.clone(),
                    parent_point,
                    parent_branch,
                    current: self.branch.as_ref() == Some(id),
                    name: label.and_then(|l| l["name"].as_str()).map(str::to_owned),
                    deleted: label.and_then(|l| l["deleted"].as_u64()),
                    labels_damaged: self.disk.damaged_labels,
                    stamp: self.disk.catalog.stamps[&last.id].clone(),
                }
            })
            .collect()
    }
}

impl Disk {
    fn head(&self, id: &str) -> Result<&Point> {
        self.catalog
            .points
            .iter()
            .rev()
            .find(|p| p.branch == id)
            .ok_or_else(|| Error::Unknown(id.into()))
    }
    pub(super) fn active(&self, id: &str) -> Result<&Point> {
        if self
            .labels
            .branches
            .get(id)
            .is_some_and(|l| l["deleted"].is_u64())
        {
            return Err(Error::Unknown(id.into()));
        }
        self.head(id)
    }
    pub(super) fn set_branch(&mut self, dir: &Path, id: &str, change: LabelChange) -> Result<()> {
        self.writable()?;
        let l = self
            .labels
            .branches
            .entry(id.into())
            .or_insert_with(|| serde_json::json!({"name":null,"deleted":null}));
        match change {
            LabelChange::Name(name) => l["name"] = name.into(),
            LabelChange::Deleted(time) => l["deleted"] = serde_json::json!(time),
        }
        self.write_labels(dir)
    }
    pub(super) fn added(
        &self,
        id: &str,
        body: Option<&str>,
        branch: Option<&str>,
    ) -> Result<Option<Confirmation>> {
        for p in self
            .catalog
            .points
            .iter()
            .filter(|p| p.reason == Reason::Added)
        {
            let Some(r) = &p.request else { continue };
            if r["id"].as_str() != Some(id) {
                continue;
            }
            if body.is_some_and(|b| r["body"].as_str() != Some(b))
                || branch.is_some_and(|b| p.branch != b)
            {
                return Err(Error::RequestMismatch);
            }
            return Ok(Some(Confirmation {
                stamp: state::mark(&p.files),
                result: p.id.clone(),
            }));
        }
        Ok(None)
    }
}

impl History {
    /// 案の名前を変える。同名も許す。
    /// 案がない場合や名前を更新できない場合は Err。
    pub fn rename_branch(&self, id: &str, name: String) -> Result<()> {
        let _lock = self.lock()?;
        let mut d = self.load(false)?;
        d.head(id)?;
        d.set_branch(&self.0.dir, id, LabelChange::Name(name))
    }
    /// 今の案以外に削除時刻を付ける。
    /// 現在の案、存在しない案、削除時刻を記録できない場合は Err。
    pub fn delete_branch(&self, id: &str) -> std::result::Result<(), BranchError> {
        let _lock = self.lock()?;
        if self.branch().as_deref() == Some(id) {
            return Err(BranchError::Current);
        }
        let mut d = self.load(false)?;
        d.head(id)?;
        d.set_branch(
            &self.0.dir,
            id,
            LabelChange::Deleted(Some((self.0.options.now)())),
        )
        .map_err(Into::into)
    }
    /// 案の削除時刻を外す。
    /// 案がない場合や削除時刻を外せない場合は Err。
    pub fn undelete_branch(&self, id: &str) -> Result<()> {
        let _lock = self.lock()?;
        let mut d = self.load(false)?;
        d.head(id)?;
        d.set_branch(&self.0.dir, id, LabelChange::Deleted(None))
    }
    /// 下書きまたは指定時点から分け、一緒に確定する原文と状態を返す。
    /// 元の時点や状態を読めない場合や分岐を準備できない場合は Err。
    pub fn prepare_fork(
        &self,
        current: &Files,
        text: Option<&str>,
        from: Option<&str>,
        name: String,
    ) -> Result<Prepared> {
        self.prepare_locked(
            self.lock()?,
            current,
            text.map(State::parse).transpose()?,
            Target::Fork(from, name),
            |_| Ok(()),
        )
    }
    /// 案を移る準備をする。今の案なら確定は不要。
    /// 移動先に読める時点がない場合や移動を準備できない場合は Err。
    pub fn prepare_switch(
        &self,
        current: &Files,
        text: Option<&str>,
        id: &str,
    ) -> Result<Option<Prepared>> {
        if self.branch().as_deref() == Some(id) {
            return Ok(None);
        }
        self.prepare_locked(
            self.lock()?,
            current,
            text.map(State::parse).transpose()?,
            Target::Switch(id),
            |_| Ok(()),
        )
        .map(Some)
    }
    /// 開いていない案に一時点を足す。結果の文字は時点番号。
    /// 現在の案、依頼や版の不一致、指定番号以降の破損、記録失敗は Err。
    pub fn add(
        &self,
        text: Option<&str>,
        request: Addition<'_>,
    ) -> std::result::Result<Confirmation, BranchError> {
        let _lock = self.lock()?;
        self.add_locked(text.map(State::parse).transpose()?, request)
    }
    pub(crate) fn add_locked(
        &self,
        state: Option<State>,
        request: Addition<'_>,
    ) -> std::result::Result<Confirmation, BranchError> {
        let Addition {
            branch,
            last,
            seen,
            id,
            body,
            raw,
        } = request;
        let mut d = self.load(true)?;
        d.writable()?;
        let body = format!("sha256:{}", digest(body));
        if let Some(reply) = d.added(id, Some(&body), Some(branch))? {
            return Ok(reply);
        }
        if let Some(s) = &state
            && let Some(reply) = s.previous(id, &body)?
        {
            return Ok(reply);
        }
        let requested = serial(last).ok_or_else(|| Error::Invalid(last.into()))?;
        if self.branch().as_deref() == Some(branch)
            || state.as_ref().and_then(State::branch) == Some(branch)
        {
            return Err(BranchError::Current);
        }
        if let Some(bad) = d
            .catalog
            .broken
            .iter()
            .find(|bad| serial(bad) >= Some(requested))
        {
            return Err(Error::Corrupt(bad.clone()).into());
        }
        let last = d.point(&self.0.dir, &d.active(branch)?.id)?;
        let current = state::mark(&last.files);
        if current != seen {
            let changed = d
                .catalog
                .points
                .iter()
                .rev()
                .find(|p| d.catalog.stamps[&p.id] == seen)
                .map(|p| d.point(&self.0.dir, &p.id))
                .transpose()?
                .map(|p| {
                    p.files
                        .keys()
                        .chain(last.files.keys())
                        .filter(|k| p.files.get(*k) != last.files.get(*k))
                        .cloned()
                        .collect::<BTreeSet<_>>()
                        .into_iter()
                        .collect()
                });
            return Err(Error::Stale { current, changed }.into());
        }
        let parent = Some(last.id.clone());
        let time = (self.0.options.now)().max(last.time);
        let files = hashes(self.0.ephemeral, raw);
        let stamp = state::mark(&files);
        let result = d.next()?;
        let point = Point {
            id: result.clone(),
            branch: branch.into(),
            parent,
            from: None,
            time,
            reason: Reason::Added,
            request: Some(
                serde_json::json!({"id":id,"body":body,"time":time,"stamp":stamp,"result":result}),
            ),
            files,
        };
        self.store_pack(&mut d, &result, &point.files, raw)?;
        self.publish(&mut d, &point)?;
        Ok(Confirmation { stamp, result })
    }
}

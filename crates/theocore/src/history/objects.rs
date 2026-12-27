use super::*;

/// 番号ごとの変更。片側がなければ追加または削除。
#[derive(Debug, PartialEq, Eq)]
pub struct Change {
    pub before: Option<String>,
    pub after: Option<String>,
}

/// 取り込み案と、基準時点から今の側で変わっていた番号。
#[derive(Debug)]
pub struct Take {
    pub raw: Files,
    pub changed: BTreeSet<String>,
}

/// 一つの物の変更。None は削除、Err は読み出せなかった時点。
#[derive(Debug)]
pub struct ObjectEvent {
    pub id: String,
    pub branch: Option<String>,
    pub value: Result<Option<String>>,
}

/// 検索で一致した中身の出現箇所。
#[derive(Debug)]
pub struct Occurrence {
    pub id: String,
    pub branch: String,
    pub name: String,
}

/// 同じ中身をまとめた検索結果。
#[derive(Debug)]
pub struct Hit {
    pub text: String,
    pub occurrences: Vec<Occurrence>,
}

impl Reader {
    /// 組全体を分け、番号が同じ物どうしを比べる。
    /// 対象の読み出しや分割に失敗すると Err。
    pub fn object_diff(
        &mut self,
        id: &str,
        other: Against<'_>,
        mut split: impl FnMut(&Files) -> Result<Files>,
    ) -> Result<BTreeMap<String, Change>> {
        let before = split(&self.read(id, None)?)?;
        let mut after = match other {
            Against::Point(key) => split(&self.read(key, None)?)?,
            Against::Current(raw) => split(raw)?,
        };
        let mut changes = BTreeMap::new();
        for (key, value) in before {
            let next = after.remove(&key);
            if next.as_ref() != Some(&value) {
                changes.insert(
                    key,
                    Change {
                        before: Some(value),
                        after: next,
                    },
                );
            }
        }
        for (key, value) in after {
            changes.insert(
                key,
                Change {
                    before: None,
                    after: Some(value),
                },
            );
        }
        Ok(changes)
    }

    /// 選んだ物だけを過去から取り込む。base は今の編集を始めた時点。
    /// 対象の読み出し、分割、結合に失敗すると Err。
    pub fn take_objects(
        &mut self,
        source: &str,
        base: &str,
        current: &Files,
        selected: &BTreeSet<String>,
        mut split: impl FnMut(&Files) -> Result<Files>,
        join: impl FnOnce(&Files) -> Result<Files>,
    ) -> Result<Take> {
        let mut past = split(&self.read(source, None)?)?;
        let mut now = split(current)?;
        let original = if source == base {
            None
        } else {
            Some(split(&self.read(base, None)?)?)
        };
        let mut changed = BTreeSet::new();
        for key in selected {
            if original.as_ref().unwrap_or(&past).get(key) != now.get(key) {
                changed.insert(key.clone());
            }
            if let Some(value) = past.remove(key) {
                now.insert(key.clone(), value);
            } else {
                now.remove(key);
            }
        }
        Ok(Take {
            raw: join(&now)?,
            changed,
        })
    }

    /// 案ごとに直前の値と比較する。案の最初は、分かれた元の時点と比べる。
    /// 元が残っていなければ変更として出す。反復子を保持すれば途中から再開できる。
    /// names には対象を分けるのに必要な名前をすべて渡す。None は全件。
    pub fn object_history<'a>(
        &'a mut self,
        key: &'a str,
        names: Option<&'a BTreeSet<String>>,
        mut split: impl FnMut(&Files) -> Result<Files> + 'a,
    ) -> impl Iterator<Item = ObjectEvent> + 'a {
        let mut heads = BTreeMap::new();
        let rows: Vec<_> = self
            .list()
            .into_iter()
            .map(|e| {
                // 真偽は、同じ案の中で比べるか。
                let previous = e.point.as_ref().ok().and_then(|p| {
                    heads
                        .insert(p.branch.clone(), e.id.clone())
                        .map(|id| (id, true))
                        .or_else(|| p.parent.clone().map(|id| (id, false)))
                });
                (e, previous)
            })
            .collect();
        let mut values = BTreeMap::new();
        let mut points = BTreeMap::new();
        let mut last: Option<(Files, Option<String>)> = None;
        rows.into_iter().rev().filter_map(move |(entry, previous)| {
            let id = entry.id;
            let branch = entry.point.as_ref().ok().map(|p| p.branch.clone());
            let mut selected = None;
            if let Some(names) = names
                && entry.point.is_ok()
            {
                let load = |id: &str| -> Result<Point> {
                    let mut p = self.disk.point(&self.dir, id)?;
                    p.files.retain(|name, _| names.contains(name));
                    Ok(p)
                };
                let current = points.remove(&id).unwrap_or_else(|| load(&id));
                if let Some((prev, _)) = &previous {
                    let older = points.entry(prev.clone()).or_insert_with(|| load(prev));
                    if let (Ok(a), Ok(b)) = (&current, &*older)
                        && a.files == b.files
                    {
                        return None;
                    }
                }
                selected = Some(current);
            }
            let mut read = |id: &str, point: Option<&Point>| -> Result<Option<String>> {
                let Some(point) = point else {
                    return Ok(split(&self.read(id, None)?)?.remove(key));
                };
                if let Some((files, value)) = &last
                    && *files == point.files
                {
                    return Ok(value.clone());
                }
                let value = split(&self.disk.contents(&self.dir, point, None)?)?.remove(key);
                last = Some((point.files.clone(), value.clone()));
                Ok(value)
            };
            let value = entry.point.and_then(|_| {
                let point = selected.transpose()?;
                values
                    .remove(&id)
                    .unwrap_or_else(|| read(&id, point.as_ref()))
            });
            if let Ok(current) = &value {
                if let Some((prev, within)) = previous {
                    let older = match points.get(&prev) {
                        Some(Ok(p)) => read(&prev, Some(p)),
                        Some(Err(_)) => Err(Error::Corrupt(prev.clone())),
                        None => read(&prev, None),
                    };
                    let same = match &older {
                        Ok(v) => v == current,
                        Err(_) => !within && current.is_none(),
                    };
                    if names.is_none() {
                        values.insert(prev, older);
                    }
                    if same {
                        return None;
                    }
                } else if current.is_none() {
                    return None;
                }
            }
            Some(ObjectEvent { id, branch, value })
        })
    }

    /// 許可した名前だけを調べる。反復子または advance で続きを読める。
    pub fn search<'a, F: FnMut(&str) -> bool>(
        &'a mut self,
        allowed: &'a BTreeSet<String>,
        matches: F,
    ) -> Search<'a, F> {
        Search {
            rows: if allowed.is_empty() {
                Vec::new()
            } else {
                self.list()
            },
            packs: self.disk.cached_packs(),
            reader: self,
            allowed,
            matches,
            groups: BTreeMap::new(),
            order: std::collections::VecDeque::new(),
            failed: BTreeSet::new(),
        }
    }
}

/// 検索の途中経過。一時停止中も書き込みを妨げない。
pub struct Search<'a, F> {
    reader: &'a Reader,
    allowed: &'a BTreeSet<String>,
    matches: F,
    rows: Vec<Entry>,
    groups: BTreeMap<String, Vec<Occurrence>>,
    order: std::collections::VecDeque<String>,
    packs: BTreeMap<String, Arc<Files>>,
    failed: BTreeSet<String>,
}

/// 一時点の収集または一つの中身の照合を終えた結果。
#[derive(Debug)]
pub enum SearchStep {
    Pending,
    Found(Hit),
    Done,
}

impl<F: FnMut(&str) -> bool> Search<'_, F> {
    /// 一時点または一つの中身だけ進める。失敗の後も次へ進める。
    /// 対象の時点や束を読めなければ Err。
    pub fn advance(&mut self) -> Result<SearchStep> {
        let dir = &self.reader.dir;
        let disk = &self.reader.disk;
        if let Some(entry) = self.rows.pop() {
            let p = disk.point(dir, &entry.id)?;
            for (name, hash) in p.files {
                if !self.allowed.contains(&name) {
                    continue;
                }
                let locations = self.groups.entry(hash.clone()).or_default();
                if locations.is_empty() {
                    self.order.push_back(hash);
                }
                locations.push(Occurrence {
                    id: p.id.clone(),
                    branch: p.branch.clone(),
                    name,
                });
            }
            return Ok(SearchStep::Pending);
        }
        let Some(hash) = self.order.pop_front() else {
            return Ok(SearchStep::Done);
        };
        let occurrences = self.groups.remove(&hash).unwrap();
        let key = disk
            .catalog
            .packs
            .get(&hash)
            .ok_or_else(|| Error::Corrupt(hash.clone()))?;
        if self.failed.contains(key) {
            return Err(Error::Corrupt(key.clone()));
        }
        if let std::collections::btree_map::Entry::Vacant(slot) = self.packs.entry(key.clone()) {
            match pack(&dir.join(format!("{key}.pack"))) {
                Ok(files) => {
                    slot.insert(Arc::new(files));
                }
                Err(e) => {
                    self.failed.insert(key.clone());
                    return Err(e);
                }
            }
        }
        let text = self.packs[key].get(&hash).ok_or(Error::Corrupt(hash))?;
        if (self.matches)(text) {
            Ok(SearchStep::Found(Hit {
                text: text.clone(),
                occurrences,
            }))
        } else {
            Ok(SearchStep::Pending)
        }
    }
}

impl<F: FnMut(&str) -> bool> Iterator for Search<'_, F> {
    type Item = Result<Hit>;

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            match self.advance() {
                Ok(SearchStep::Pending) => continue,
                Ok(SearchStep::Done) => return None,
                Ok(SearchStep::Found(hit)) => return Some(Ok(hit)),
                Err(e) => return Some(Err(e)),
            }
        }
    }
}

/// 新しい時点から順に探す検索。時点をまたいで照合結果を再利用する。
pub struct Recent<'a, W, F> {
    reader: &'a Reader,
    wanted: W,
    matches: F,
    rows: Vec<String>,
    total: usize,
    pending: std::collections::VecDeque<(String, Vec<Occurrence>)>,
    seen: BTreeSet<(String, String, String)>,
    matched: BTreeMap<String, bool>,
    packs: std::collections::VecDeque<(String, Arc<Files>)>,
    failed: BTreeSet<String>,
}

impl Reader {
    /// 名前を選び、中身・名前・案の組ごとに最新の出現箇所を返す。
    pub fn recent<W, F>(&self, wanted: W, matches: F) -> Recent<'_, W, F>
    where
        W: FnMut(&str) -> bool,
        F: FnMut(&str) -> bool,
    {
        let catalog = &self.disk.catalog;
        let rows: Vec<_> = if catalog.broken.is_empty() {
            catalog.points.iter().map(|p| p.id.clone()).collect()
        } else {
            self.list().into_iter().map(|e| e.id).collect()
        };
        Recent {
            reader: self,
            wanted,
            matches,
            total: rows.len(),
            rows,
            pending: Default::default(),
            seen: BTreeSet::new(),
            matched: BTreeMap::new(),
            packs: Default::default(),
            failed: BTreeSet::new(),
        }
    }
}

impl<W: FnMut(&str) -> bool, F: FnMut(&str) -> bool> Recent<'_, W, F> {
    /// 読めなかった時点も含め、照合まで終えた時点の数。
    pub fn read(&self) -> usize {
        self.total - self.rows.len() - usize::from(!self.pending.is_empty())
    }

    /// 検索対象の時点の総数。
    pub fn total(&self) -> usize {
        self.total
    }

    /// 一時点の収集か一つの中身の照合を行う。読めない時点や束は一度だけ Err を返す。
    pub fn advance(&mut self) -> Result<SearchStep> {
        if let Some((hash, occurrences)) = self.pending.pop_front() {
            return self.check(hash, occurrences);
        }
        let Some(id) = self.rows.pop() else {
            return Ok(SearchStep::Done);
        };
        let point = self.reader.point(&id)?;
        let mut indices = BTreeMap::new();
        for (name, hash) in &point.files {
            if !(self.wanted)(name)
                || self.matched.get(hash) == Some(&false)
                || !self
                    .seen
                    .insert((hash.clone(), name.clone(), point.branch.clone()))
            {
                continue;
            }
            let i = *indices.entry(hash).or_insert_with(|| {
                self.pending.push_back((hash.clone(), Vec::new()));
                self.pending.len() - 1
            });
            self.pending[i].1.push(Occurrence {
                id: id.clone(),
                branch: point.branch.clone(),
                name: name.clone(),
            });
        }
        Ok(SearchStep::Pending)
    }

    fn check(&mut self, hash: String, occurrences: Vec<Occurrence>) -> Result<SearchStep> {
        let disk = &self.reader.disk;
        let Some(key) = disk.catalog.packs.get(&hash) else {
            self.matched.insert(hash.clone(), false);
            return Err(Error::Corrupt(hash));
        };
        if self.failed.contains(key) {
            return Ok(SearchStep::Pending);
        }
        let files = if let Some(i) = self.packs.iter().position(|(k, _)| k == key) {
            self.packs.remove(i).unwrap().1
        } else {
            match disk.open_pack(&self.reader.dir, key) {
                Ok(files) => files,
                Err(e) => {
                    self.failed.insert(key.clone());
                    return Err(e);
                }
            }
        };
        self.packs.push_front((key.clone(), Arc::clone(&files)));
        self.packs.truncate(16);
        let Some(text) = files.get(&hash) else {
            self.failed.insert(key.clone());
            return Err(Error::Corrupt(hash));
        };
        if *self
            .matched
            .entry(hash)
            .or_insert_with(|| (self.matches)(text))
        {
            Ok(SearchStep::Found(Hit {
                text: text.clone(),
                occurrences,
            }))
        } else {
            Ok(SearchStep::Pending)
        }
    }
}

impl<W: FnMut(&str) -> bool, F: FnMut(&str) -> bool> Iterator for Recent<'_, W, F> {
    type Item = Result<Hit>;

    fn next(&mut self) -> Option<Self::Item> {
        loop {
            match self.advance() {
                Ok(SearchStep::Pending) => continue,
                Ok(SearchStep::Done) => return None,
                Ok(SearchStep::Found(hit)) => return Some(Ok(hit)),
                Err(e) => return Some(Err(e)),
            }
        }
    }
}

use super::*;
use crate::patient;

const HOUR: u64 = 3_600_000;
const DAY: u64 = 24 * HOUR;

/// 時点から間引く番号を選ぶ。地域のずれは UTC からの分数。
pub fn discard(points: &[Point], labels: &Files, now: u64, offset: i32) -> BTreeSet<String> {
    discard_except(points, labels, now, offset, BTreeSet::new())
}

fn discard_except<'a>(
    points: &'a [Point],
    labels: &Files,
    now: u64,
    offset: i32,
    mut protected: BTreeSet<&'a String>,
) -> BTreeSet<String> {
    let mut sorted: Vec<_> = points.iter().collect();
    sorted.sort_by(|a, b| chronological(a, b));
    let mut heads = BTreeMap::new();
    for &p in &sorted {
        heads.insert(&p.branch, &p.id);
        if p.id == p.branch || p.reason == Reason::Branch {
            protected.insert(&p.id);
            protected.extend(p.parent.iter());
        }
    }
    protected.extend(heads.into_values());
    let mut buckets = BTreeMap::new();
    let mut remove = BTreeSet::new();
    for p in sorted {
        let age = now.saturating_sub(p.time);
        if age < DAY || protected.contains(&p.id) || labels.contains_key(&p.id) {
            continue;
        }
        match p.reason {
            Reason::Auto | Reason::Opened => (),
            Reason::BeforeRestore
            | Reason::Restored
            | Reason::BeforeAi
            | Reason::Saved
            | Reason::External
                if age >= 30 * DAY => {}
            _ => continue,
        }
        let width = if age < 7 * DAY { HOUR } else { DAY };
        let local = i128::from(p.time) + i128::from(offset) * 60_000;
        let key = (&p.branch, width, local.div_euclid(i128::from(width)));
        if let Some(older) = buckets.insert(key, p) {
            remove.insert(older.id.clone());
        }
    }
    remove
}

fn delete(dir: &Path, name: &str) -> Result<()> {
    let path = dir.join(name);
    local(&path)?;
    step()?;
    patient::remove(&path).at(&path)?;
    #[cfg(unix)]
    sync::directory(dir).at(dir)?;
    step()
}

impl Disk {
    fn missing_pack(&self, p: &Point) -> bool {
        p.files
            .values()
            .any(|h| !self.catalog.packs.contains_key(h))
    }

    fn protect_damage(&self) -> BTreeSet<&String> {
        let c = &self.catalog;
        let mut damaged: BTreeSet<_> = c.broken.iter().collect();
        let mut keep: BTreeSet<_> = self.broken_parents.iter().collect();
        for p in &c.points {
            if self.missing_pack(p) {
                damaged.insert(&p.id);
                keep.extend(p.parent.iter());
            }
        }
        if !damaged.is_empty() {
            // 取り込んだ時点は記録日時と番号の順が異なる。
            let mut ids: Vec<_> = c.points.iter().map(|p| &p.id).chain(&c.broken).collect();
            ids.sort_by(|a, b| order(a, b));
            for pair in ids.windows(2) {
                if damaged.contains(pair[0]) || damaged.contains(pair[1]) {
                    keep.extend(pair.iter().copied());
                }
            }
            keep.extend(damaged);
        }
        keep
    }

    fn complete(&self) -> Result<()> {
        if let Some(id) = self.catalog.broken.first() {
            return Err(Error::Corrupt(id.clone()));
        }
        for p in &self.catalog.points {
            if self.missing_pack(p) {
                return Err(Error::Corrupt(p.id.clone()));
            }
        }
        Ok(())
    }
}

impl History {
    /// 今の時刻と地域のずれで時点を間引く。親の参照は残す。
    /// 名前を確認できない場合や間引きを安全に完了できない場合は Err。
    pub fn prune(&self, offset: i32) -> Result<usize> {
        let _lock = self.lock()?;
        let d = self.load(true)?;
        d.writable()?;
        if d.damaged_labels {
            return Err(Error::Corrupt("labels".into()));
        }
        let ids = discard_except(
            &d.catalog.points,
            &d.labels.points,
            (self.0.options.now)(),
            offset,
            d.protect_damage(),
        );
        let dir = &self.0.dir;
        let known = imports::read(dir);
        if !matches!(known, Err(Error::Newer(_))) {
            imports::recover(self, known, &d.catalog.points)?;
        }
        for id in &ids {
            delete(&self.0.dir, &format!("{id}.point"))?;
        }
        self.load(true)?.index(&self.0.dir)?;
        Ok(ids.len())
    }

    /// 半数以上が不要な束を詰め直し、消した束の数を返す。
    /// 全時点の参照を確認できない場合や束を更新できない場合は Err。
    pub fn compact(&self) -> Result<usize> {
        let _lock = self.lock()?;
        let mut d = self.load(true)?;
        d.writable()?;
        d.complete()?;
        let dir = &self.0.dir;
        let used: BTreeSet<_> = d
            .catalog
            .points
            .iter()
            .flat_map(|p| p.files.values().cloned())
            .collect();
        let mut count = 0;
        let mut packs = BTreeSet::new();
        for e in fs::read_dir(dir).at(dir)? {
            let e = e.at(dir)?;
            if let Ok(name) = e.file_name().into_string()
                && let Some(id) = name.strip_suffix(".pack")
                && serial(id).is_some()
            {
                packs.insert(id.to_owned());
            }
        }
        for id in packs {
            let name = format!("{id}.pack");
            let mut files = pack(&dir.join(&name))?;
            let total = files.len();
            files.retain(|h, _| used.contains(h) && d.catalog.packs.get(h) == Some(&id));
            if files.len() > total / 2 {
                continue;
            }
            if !files.is_empty() {
                let next = d.next()?;
                d.add(dir, format!("{next}.pack"), "pack", &files)?;
            }
            delete(dir, &name)?;
            count += 1;
        }
        self.load(true)?.index(dir)?;
        Ok(count)
    }

    /// 残る全時点を調べ、使用中の大きなファイル名を集める。
    /// 全時点の読み出しや参照の抽出に失敗すると Err。
    pub fn used_blobs(
        &self,
        mut references: impl FnMut(&Files) -> Result<BTreeSet<String>>,
    ) -> Result<BTreeSet<String>> {
        let mut d = self.0.verification.collect(Disk::scan(&self.0.dir, true)?);
        d.writable()?;
        d.complete()?;
        let mut names = BTreeSet::new();
        for i in 0..d.catalog.points.len() {
            let id = d.catalog.points[i].id.clone();
            names.extend(references(&d.get(&self.0.dir, &id, None)?)?);
        }
        Ok(names)
    }
}

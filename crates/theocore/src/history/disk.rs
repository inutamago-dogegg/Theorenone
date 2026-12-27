use super::*;
use crate::shared::replace_restorable;
use flate2::{Compression, read::ZlibDecoder, write::ZlibEncoder};
use serde::de::DeserializeOwned;
use std::collections::VecDeque;

pub(super) fn digest(text: impl AsRef<[u8]>) -> String {
    state::hex(Sha256::digest(text))
}

pub(super) fn serial(id: &str) -> Option<u64> {
    let (n, salt) = id.split_once('-')?;
    (n.len() >= 6
        && n.bytes().all(|b| b.is_ascii_digit())
        && salt.len() == 8
        && salt.bytes().all(|b| b.is_ascii_hexdigit()))
    .then(|| n.parse().ok())
    .flatten()
}

pub(super) fn decode<T: DeserializeOwned>(path: &Path, kind: &str) -> Result<T> {
    local(path)?;
    let data = fs::read(path).at(path)?;
    let bad = || Error::Corrupt(path.display().to_string());
    let split = data.iter().position(|&b| b == b'\n').ok_or_else(bad)?;
    let header = std::str::from_utf8(&data[..split]).map_err(|_| bad())?;
    let body = &data[split + 1..];
    let mut words = header.split_whitespace();
    if words.next() != Some("theo-history") {
        return Err(bad());
    }
    match words.next().and_then(|v| v.parse::<u64>().ok()) {
        Some(1) => (),
        Some(2..) => return Err(Error::Newer(path.display().to_string())),
        _ => return Err(bad()),
    }
    if words.next() != Some(kind)
        || words.next() != Some(format!("sha256:{}", digest(body)).as_str())
        || words.next().is_some()
    {
        return Err(bad());
    }
    let mut raw = Vec::new();
    ZlibDecoder::new(body)
        .read_to_end(&mut raw)
        .map_err(|_| bad())?;
    serde_json::from_slice(&raw).map_err(|_| bad())
}

pub(super) fn encode(kind: &str, value: &impl Serialize) -> Vec<u8> {
    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    serde_json::to_writer(&mut encoder, value).unwrap();
    let body = encoder.finish().unwrap();
    let mut data = format!("theo-history 1 {kind} sha256:{}\n", digest(&body)).into_bytes();
    data.extend(body);
    data
}

pub(super) fn put(dir: &Path, name: &str, data: &[u8]) -> Result<()> {
    let path = dir.join(name);
    let old = if local(&path)?.is_some() {
        Some(fs::read(&path).at(&path)?)
    } else {
        None
    };
    if old.as_deref() != Some(data) {
        // 写しは時点から、名前は labels.old から戻せる。
        if matches!(name, "index" | "labels" | "labels.old") {
            replace_restorable(&path, old.as_deref(), data)?
        } else {
            replace_file(&path, old.as_deref(), data)?
        }
    }
    Ok(())
}

#[derive(Default, Serialize, Deserialize)]
pub(super) struct Labels {
    format: u64,
    pub points: Files,
    pub branches: BTreeMap<String, serde_json::Value>,
    #[serde(flatten)]
    extra: BTreeMap<String, serde_json::Value>,
}

fn labels(path: &Path) -> Result<Option<Labels>> {
    if local(path)?.is_none() {
        return Ok(None);
    }
    let data = fs::read(path).at(path)?;
    let bad = || Error::Corrupt(path.display().to_string());
    let value: serde_json::Value = serde_json::from_slice(&data).map_err(|_| bad())?;
    match value["format"].as_u64() {
        Some(1) => {
            let labels: Labels = serde_json::from_value(value).map_err(|_| bad())?;
            if labels.branches.values().any(|l| {
                !l.is_object()
                    || !(l["name"].is_string() || l["name"].is_null())
                    || !(l["deleted"].is_u64() || l["deleted"].is_null())
            }) {
                return Err(bad());
            }
            Ok(Some(labels))
        }
        Some(2..) => Err(Error::Newer(path.display().to_string())),
        _ => Err(bad()),
    }
}

#[derive(Default, Serialize, Deserialize)]
pub(super) struct Catalog {
    pub points: Vec<Point>,
    #[serde(default)]
    pub stamps: Files,
    #[serde(default)]
    sources: BTreeMap<String, BTreeSet<String>>,
    pub packs: Files,
    pub broken: BTreeSet<String>,
    pub last: u64,
    #[serde(default)]
    pub intent: Option<Point>,
    inventory: BTreeMap<String, (u64, u128)>,
}

/// 時点と束の名前、大きさ、更新時刻。
fn inventory(dir: &Path) -> Result<BTreeMap<String, (u64, u128)>> {
    let mut found = BTreeMap::new();
    for e in fs::read_dir(dir).at(dir)? {
        let e = e.at(dir)?;
        let Ok(name) = e.file_name().into_string() else {
            continue;
        };
        let Some((id, "point" | "pack")) = name.rsplit_once('.') else {
            continue;
        };
        if serial(id).is_none() {
            continue;
        }
        let m = match e.path().symlink_metadata() {
            // 名前を集めた後に間引かれた。
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            m => m.at(dir)?,
        };
        let time = m
            .modified()
            .at(dir)?
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        found.insert(name, (m.len(), time));
    }
    Ok(found)
}

#[derive(Default)]
pub(super) struct Disk {
    pub catalog: Catalog,
    pub labels: Labels,
    pub warnings: Vec<(String, Error)>,
    pub newer: Option<String>,
    pub damaged_labels: bool,
    pub broken_parents: BTreeSet<String>,
    pub rebuilt: bool,
    pub damaged: BTreeSet<String>,
    cache: VecDeque<(String, Arc<Files>)>,
}

impl Disk {
    pub fn scan(dir: &Path, fresh: bool) -> Result<Self> {
        Self::scan_inner(dir, fresh, false, None)
    }

    pub(super) fn snapshot(dir: &Path) -> Result<Self> {
        Self::scan_inner(dir, false, true, None)
    }

    pub(super) fn verification_names(&self) -> Vec<String> {
        self.catalog.inventory.keys().cloned().collect()
    }

    pub(super) fn scan_inner(
        dir: &Path,
        fresh: bool,
        reading: bool,
        stop: Option<&std::sync::atomic::AtomicBool>,
    ) -> Result<Self> {
        let check = || {
            if stop.is_some_and(|s| s.load(std::sync::atomic::Ordering::Relaxed)) {
                return Err(Error::Stopped);
            }
            Ok(())
        };
        local(
            dir.parent()
                .ok_or_else(|| Error::Invalid(dir.display().to_string()))?,
        )?;
        local(dir)?;
        let mut d = Self::default();
        let inventory = inventory(dir)?;
        d.catalog.last = inventory
            .keys()
            .filter_map(|name| serial(name.rsplit_once('.')?.0))
            .max()
            .unwrap_or(0);
        let primary = labels(&dir.join("labels"));
        let backup = match labels(&dir.join("labels.old")) {
            Ok(labels) => labels,
            Err(e) => {
                d.warn("labels.old", e);
                None
            }
        };
        d.labels = match primary {
            Ok(Some(l)) => l,
            other => {
                d.damaged_labels = other.is_err();
                if let Err(e) = other {
                    d.warn("labels", e);
                }
                backup.unwrap_or(Labels {
                    format: 1,
                    ..Labels::default()
                })
            }
        };
        let index = dir.join("index");
        let cached = decode::<Catalog>(&index, "index");
        if let Err(Error::Newer(n)) = &cached {
            d.newer = Some(n.clone())
        }
        if let Ok(c) = &cached {
            d.catalog.intent = c.intent.clone();
            d.catalog.last = d.catalog.last.max(c.last);
        }
        let mut old = cached.unwrap_or_default();
        let reuse = !fresh && old.packs.values().all(|id| serial(id).is_some());
        let unchanged = |name: &str| reuse && inventory.get(name) == old.inventory.get(name);
        d.rebuilt = !reuse || inventory != old.inventory;
        let mut rows: BTreeMap<_, _> = old.points.into_iter().map(|p| (p.id.clone(), p)).collect();
        let mut retained = BTreeSet::new();
        for (hash, id) in old.packs {
            let name = format!("{id}.pack");
            if inventory.contains_key(&name) && unchanged(&name) {
                retained.insert(id.clone());
                d.catalog.packs.insert(hash, id);
            }
        }
        for name in inventory.keys().filter(|n| n.ends_with(".pack")) {
            check()?;
            let id = name.strip_suffix(".pack").unwrap();
            if retained.contains(id) {
                continue;
            }
            d.rebuilt = true;
            match pack(&dir.join(name)) {
                Ok(files) => {
                    for hash in files.keys() {
                        d.catalog.packs.insert(hash.clone(), id.into());
                    }
                    if reading {
                        d.cache.push_back((id.into(), Arc::new(files)));
                    }
                }
                Err(e) => d.warn(name, e),
            }
        }
        for name in inventory.keys().filter(|n| n.ends_with(".point")) {
            check()?;
            let id = name.strip_suffix(".point").unwrap();
            if unchanged(name) {
                if old.broken.contains(id) {
                    d.catalog.broken.insert(id.into());
                    d.warn(name, Error::Corrupt(name.clone()));
                    continue;
                }
                if let Some(mut p) = rows.remove(id)
                    && serial(&p.branch).is_some()
                    && let Some(mark) = old.stamps.remove(id)
                    && let Some(keys) = old.sources.remove(id)
                    && keys.is_subset(&retained)
                {
                    // 理由の語を知らない版が写しを書くと「その他」になる。正本の語に戻す。
                    if p.reason == Reason::Other
                        && let Ok(original) = decode::<Point>(&dir.join(name), "point")
                        && original.reason != p.reason
                    {
                        p.reason = original.reason;
                        d.rebuilt = true;
                    }
                    d.catalog.stamps.insert(id.into(), mark);
                    d.catalog.sources.insert(id.into(), keys);
                    d.catalog.points.push(p);
                    continue;
                }
            }
            d.rebuilt = true;
            match decode::<Point>(&dir.join(name), "point") {
                Ok(p) if p.id == id && serial(&p.branch).is_some() => d.insert(p),
                result => {
                    let error = match result {
                        Ok(p) => {
                            d.broken_parents.extend(p.parent);
                            Error::Corrupt(name.clone())
                        }
                        Err(e) => e,
                    };
                    d.catalog.broken.insert(id.into());
                    d.warn(name, error);
                }
            }
        }
        d.catalog.points.sort_by(chronological);
        d.catalog.inventory = inventory;
        Ok(d)
    }

    pub fn writable(&self) -> Result<()> {
        if let Some(n) = &self.newer {
            return Err(Error::Newer(n.clone()));
        }
        Ok(())
    }

    pub fn index(&self, dir: &Path) -> Result<()> {
        self.writable()?;
        let points = self
            .catalog
            .points
            .iter()
            .map(|p| Point {
                id: p.id.clone(),
                time: p.time,
                branch: p.branch.clone(),
                parent: p.parent.clone(),
                from: p.from.clone(),
                reason: p.reason,
                files: Files::new(),
                request: None,
            })
            .collect();
        let copy = Catalog {
            points,
            stamps: self.catalog.stamps.clone(),
            sources: self.catalog.sources.clone(),
            packs: self.catalog.packs.clone(),
            broken: self.catalog.broken.clone(),
            last: self.catalog.last,
            inventory: self.catalog.inventory.clone(),
            intent: self.catalog.intent.clone(),
        };
        put(dir, "index", &encode("index", &copy))
    }

    /// ロックせずに読み直した結果で写しを直す。作品のロック中に呼ぶ。
    /// 読み始めた後に時点か束が変わっていたら書かず、false を返す。
    pub(super) fn repair(&mut self, dir: &Path) -> Result<bool> {
        if inventory(dir)? != self.catalog.inventory {
            return Ok(false);
        }
        // 読んでいる間に始まった復元の印を、古い値で消さない。
        if let Ok(now) = decode::<Catalog>(&dir.join("index"), "index") {
            self.catalog.intent = now.intent;
            self.catalog.last = self.catalog.last.max(now.last);
        }
        self.index(dir)?;
        Ok(true)
    }

    fn warn(&mut self, name: &str, e: Error) {
        if let Error::Newer(n) = &e {
            self.newer = Some(n.clone());
            return;
        }
        self.warnings.push((name.into(), e));
    }

    pub(super) fn insert(&mut self, p: Point) {
        self.catalog
            .stamps
            .insert(p.id.clone(), state::mark(&p.files));
        let keys: Option<BTreeSet<_>> = p
            .files
            .values()
            .map(|h| self.catalog.packs.get(h).cloned())
            .collect();
        if let Some(keys) = keys {
            self.catalog.sources.insert(p.id.clone(), keys);
        } else {
            self.damaged.insert(p.id.clone());
        }
        self.catalog.points.push(p);
    }

    pub(super) fn point(&self, dir: &Path, id: &str) -> Result<Point> {
        if self.catalog.broken.contains(id) {
            return Err(Error::Corrupt(id.into()));
        }
        let mark = self
            .catalog
            .stamps
            .get(id)
            .ok_or_else(|| Error::Unknown(id.into()))?;
        let p: Point = decode(&dir.join(format!("{id}.point")), "point")?;
        if p.id != id || serial(&p.branch).is_none() || state::mark(&p.files) != *mark {
            return Err(Error::Corrupt(id.into()));
        }
        Ok(p)
    }

    pub(super) fn cached_packs(&mut self) -> BTreeMap<String, Arc<Files>> {
        self.cache.drain(..).collect()
    }

    pub(super) fn open_pack(&self, dir: &Path, key: &str) -> Result<Arc<Files>> {
        if let Some((_, files)) = self.cache.iter().find(|(k, _)| k == key) {
            return Ok(Arc::clone(files));
        }
        pack(&dir.join(format!("{key}.pack"))).map(Arc::new)
    }

    pub fn add(
        &mut self,
        dir: &Path,
        name: String,
        kind: &str,
        value: &impl Serialize,
    ) -> Result<()> {
        let path = dir.join(&name);
        replace_file(&path, None, &encode(kind, value))?;
        let m = fs::metadata(&path).at(&path)?;
        self.catalog.inventory.insert(
            name,
            (
                m.len(),
                m.modified()
                    .at(&path)?
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos(),
            ),
        );
        Ok(())
    }

    pub fn next(&mut self) -> Result<String> {
        use std::hash::{BuildHasher, RandomState};
        self.catalog.last = self
            .catalog
            .last
            .checked_add(1)
            .ok_or_else(|| Error::Invalid("id".into()))?;
        let salt = RandomState::new().hash_one(self.catalog.last) as u32;
        Ok(format!("{:06}-{salt:08x}", self.catalog.last))
    }

    pub fn label(&mut self, dir: &Path, id: &str, name: Option<String>) -> Result<()> {
        self.writable()?;
        if !self.catalog.inventory.contains_key(&format!("{id}.point")) {
            return Err(Error::Unknown(id.into()));
        }
        self.write_label(dir, id, name)
    }
    pub(super) fn write_label(&mut self, dir: &Path, id: &str, name: Option<String>) -> Result<()> {
        if let Some(name) = name {
            self.labels.points.insert(id.into(), name);
        } else {
            self.labels.points.remove(id);
        }
        self.write_labels(dir)
    }
    pub(super) fn write_labels(&self, dir: &Path) -> Result<()> {
        if self.damaged_labels && local(&dir.join("labels.old"))?.is_none() {
            return Err(Error::Corrupt("labels".into()));
        }
        local(&dir.join("labels"))?;
        if !self.damaged_labels
            && let Some(old) = optional(&dir.join("labels"))?
        {
            put(dir, "labels.old", old.as_bytes())?;
        }
        put(dir, "labels", json(&self.labels).as_bytes())
    }

    pub fn get(&mut self, dir: &Path, id: &str, names: Option<&BTreeSet<String>>) -> Result<Files> {
        let p = self.point(dir, id)?;
        self.contents(dir, &p, names)
    }

    pub(super) fn contents(
        &mut self,
        dir: &Path,
        p: &Point,
        names: Option<&BTreeSet<String>>,
    ) -> Result<Files> {
        let id = p.id.as_str();
        let mut groups: BTreeMap<&str, Vec<(&String, &String)>> = BTreeMap::new();
        for (name, hash) in &p.files {
            if names.is_none_or(|s| s.contains(name)) {
                let key = self
                    .catalog
                    .packs
                    .get(hash)
                    .ok_or_else(|| Error::Corrupt(id.into()))?;
                groups.entry(key).or_default().push((name, hash));
            }
        }
        let mut out = Files::new();
        for (key, entries) in groups {
            let files = if let Some(i) = self.cache.iter().position(|(k, _)| k == key) {
                self.cache.remove(i).unwrap().1
            } else {
                Arc::new(pack(&dir.join(format!("{key}.pack")))?)
            };
            for (name, hash) in entries {
                out.insert(
                    name.clone(),
                    files
                        .get(hash)
                        .ok_or_else(|| Error::Corrupt(id.into()))?
                        .clone(),
                );
            }
            self.cache.push_front((key.into(), files));
            self.cache.truncate(16);
        }
        Ok(out)
    }
}

pub(super) fn pack(path: &Path) -> Result<Files> {
    let f: Files = decode(path, "pack")?;
    if f.iter().any(|(h, v)| digest(v) != *h) {
        return Err(Error::Corrupt(path.display().to_string()));
    }
    Ok(f)
}

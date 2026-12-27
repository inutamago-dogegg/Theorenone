use super::*;
use serde::{Deserialize, Serialize};
use std::sync::atomic::AtomicU64;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Record {
    version: u8,
    pub(super) text: String,
    pub(super) time: u64,
    pub(super) reason: hc::Reason,
    pub(super) key: String,
}

fn local_dir(dir: &Path) -> io::Result<()> {
    if dir.symlink_metadata()?.file_type().is_dir() {
        Ok(())
    } else {
        Err(io::ErrorKind::InvalidInput.into())
    }
}

impl Record {
    pub(super) fn keep(dir: &Path, text: &str, reason: hc::Reason) -> io::Result<Self> {
        // Milliseconds match History. Keep finer ordering even on a coarse clock.
        static LAST: AtomicU64 = AtomicU64::new(0);
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let next = |n: u64| (now.as_nanos() as u64).max(n + 1);
        let order = next(
            LAST.fetch_update(Ordering::Relaxed, Ordering::Relaxed, |n| Some(next(n)))
                .unwrap(),
        );
        let record = Self {
            version: 1,
            text: text.into(),
            time: now.as_millis() as u64,
            reason,
            key: format!("{order:020}-{}", number::unsaved()),
        };
        local_dir(dir.parent().unwrap())?;
        match fs::create_dir(dir) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => local_dir(dir)?,
            result => result?,
        }
        let tmp = dir.join(format!("{}.tmp", record.key));
        let mut file = fs::File::create_new(&tmp)?;
        serde_json::to_writer(&mut file, &record)?;
        file.sync_all()?;
        drop(file);
        fs::rename(tmp, record.path(dir))?;
        Ok(record)
    }

    pub(super) fn path(&self, dir: &Path) -> PathBuf {
        dir.join(format!("{}.json", self.key))
    }

    pub(super) fn publish(&self, h: &Adapter) -> hc::Result<()> {
        h.0.import(&files(&self.text), self.time, self.reason, None, &self.key)?;
        let _ = fs::remove_file(self.path(&h.2));
        Ok(())
    }

    fn read(path: &Path) -> Option<Self> {
        if path.extension()? != "json" || !path.symlink_metadata().ok()?.is_file() {
            return None;
        }
        let data: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
        let reason = data["reason"].clone();
        let record: Self = serde_json::from_value(data).ok()?;
        let (order, id) = record.key.split_once('-')?;
        // Reason maps unknown strings to Other. Never consume a future spelling.
        (record.version == 1
            && reason == json!(record.reason)
            && order.len() == 20
            && order.parse::<u64>().is_ok()
            && number::valid(id)
            && path.file_stem()?.to_str()? == record.key)
            .then_some(record)
    }
}

pub(super) fn recover(h: &Adapter) {
    if local_dir(&h.2).is_err() || h.occupied() {
        return;
    }
    let Ok(entries) = fs::read_dir(&h.2) else {
        return;
    };
    let mut records: Vec<_> = entries
        .flatten()
        .filter_map(|e| Record::read(&e.path()))
        .collect();
    records.sort_by(|a, b| (a.time, &a.key).cmp(&(b.time, &b.key)));
    for record in records {
        if record.publish(h).is_err() {
            break;
        }
    }
}

//! 直前の控え。全体の写し(previous.json)と、その後の変更の並び(previous.log)で持つ。
//!
//! 一文字ごとの保存で作品全体を書き直さないため、変わったファイルだけを足していく。
//! 並びの一行目には写しの照合値を置く。写しだけを書き換える前の版が触れても、合わない並びは使わない。
use super::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::time::SystemTime;

const LOG: &str = "previous.log";
/// 並びがこの長さと写しの二倍の大きい方を超えたら、写しを作り直す。
const LIMIT: u64 = 512 * 1024;

#[derive(Serialize, Deserialize)]
struct Entry {
    /// 前の行から今回の確定までに、控えずに変わった物。
    #[serde(default, skip_serializing_if = "Patch::is_empty")]
    before: Patch,
    /// 今回の確定で変わる物。
    after: Patch,
    /// 状態も一緒に確定する時の、確定する前の状態。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    state: Option<String>,
}
type Mark = Option<(u64, Option<SystemTime>)>;
/// 続けて足せることを確かめた並び。
pub(super) struct Tail {
    base: Mark,
    log: Mark,
}
struct Kept {
    files: Files,
    state: Option<String>,
    size: u64,
    hash: String,
    entries: Vec<Entry>,
    /// 読めた行までの長さ。写しと合わなければ0。
    valid: u64,
}
fn digest(data: &[u8]) -> String {
    crate::state::hex(Sha256::digest(data))
}
fn mark(path: &Path) -> Mark {
    let m = path.metadata().ok()?;
    Some((m.len(), m.modified().ok()))
}
fn bytes(path: &Path) -> Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        r => r.at(path).map(Some),
    }
}
fn header(hash: &str) -> String {
    format!("1 {hash}\n")
}
fn line(entry: &Entry) -> String {
    let text = serde_json::to_string(entry).expect("文字列の表");
    format!("{} {text}\n", digest(text.as_bytes()))
}
/// 書きかけや壊れた行から後は使わない。
fn parse(data: &[u8], hash: &str) -> (Vec<Entry>, u64) {
    let head = header(hash);
    let Some(mut rest) = data.strip_prefix(head.as_bytes()) else {
        return (Vec::new(), 0);
    };
    let mut entries = Vec::new();
    while let Some(end) = rest.iter().position(|b| *b == b'\n')
        && let Some((sum, text)) = rest[..end].split_at_checked(64)
        && let Some(text) = text.strip_prefix(b" ")
        && digest(text).as_bytes() == sum
        && let Ok(entry) = serde_json::from_slice(text)
    {
        entries.push(entry);
        rest = &rest[end + 1..];
    }
    (entries, (data.len() - rest.len()) as u64)
}
fn apply(files: &mut Files, patch: &Patch) {
    for (k, v) in patch {
        match v {
            Some(v) => files.insert(k.clone(), v.clone()),
            None => files.remove(k),
        };
    }
}
impl Kept {
    fn replay(&self, entries: &[Entry]) -> Files {
        let mut files = self.files.clone();
        for e in entries {
            apply(&mut files, &e.before);
            apply(&mut files, &e.after);
        }
        files
    }
    /// 最後の行まで進めた形。
    fn latest(&self) -> Files {
        self.replay(&self.entries)
    }
    /// 最後の行を確定する前の形。
    fn previous(self) -> (Files, Option<String>) {
        let Some((last, rest)) = self.entries.split_last() else {
            return (self.files, self.state);
        };
        let mut files = self.replay(rest);
        apply(&mut files, &last.before);
        (files, last.state.clone())
    }
}
impl Store {
    fn log_path(&self) -> Result<PathBuf> {
        self.path(&self.internal(LOG))
    }
    fn kept(&self) -> Result<Option<Kept>> {
        let name = self.previous_name();
        let Some(base) = bytes(&self.path(&name)?)? else {
            return Ok(None);
        };
        let mut files: Files = serde_json::from_slice(&base).map_err(|_| Error::Corrupt(name))?;
        let state = files.remove(&self.internal("state.json"));
        let hash = digest(&base);
        let (entries, valid) = match bytes(&self.log_path()?)? {
            Some(data) => parse(&data, &hash),
            None => (Vec::new(), 0),
        };
        Ok(Some(Kept {
            files,
            state,
            size: base.len() as u64,
            hash,
            entries,
            valid,
        }))
    }
    /// 直前の形と、一緒に確定した状態。
    pub(super) fn kept_previous(&self) -> Result<Option<(Files, Option<String>)>> {
        let Some((files, state)) = self.kept()?.map(Kept::previous) else {
            return Ok(None);
        };
        self.validate(&files)?;
        Ok(Some((files, state)))
    }
    /// 控えが知っている、確定の前と後の形。読めなければ空。
    pub(super) fn known(&self) -> Vec<Files> {
        let Ok(Some(kept)) = self.kept() else {
            return Vec::new();
        };
        let latest = kept.latest();
        vec![kept.previous().0, latest]
    }
    fn place(&self, path: &Path, data: &str) -> Result<()> {
        let tmp = self.root.join(self.internal("staging"));
        if local(&tmp)?.is_some() {
            remove(&tmp)?;
        }
        stage(&tmp, data)?;
        patient::replace(&tmp, path, || Ok(())).at(path)?;
        #[cfg(unix)]
        sync::directory(path.parent().unwrap()).at(path)?;
        Ok(())
    }
    /// 直前の形を previous.json 一つにまとめる。戻す前に、使う版をそのまま写せるようにする。
    pub(super) fn settle_previous(&self) -> Result<()> {
        let Some(kept) = self.kept()?.filter(|k| !k.entries.is_empty()) else {
            return Ok(());
        };
        let (mut files, state) = kept.previous();
        self.validate(&files)?;
        files.extend(state.map(|v| (self.internal("state.json"), v)));
        self.place(&self.path(&self.previous_name())?, &json(&files))?;
        self.drop_journal()
    }
    pub(super) fn drop_journal(&self) -> Result<()> {
        remove(&self.log_path()?)
    }
    /// 確定の直前に、今の形を控えとして読み出せるようにする。書くのは変わったファイルの分だけ。
    /// ここで落ちても作品は変わらず、控えは今の形になる。
    pub(super) fn keep_previous(&mut self, patch: &Patch) -> Result<()> {
        let state = self.internal("state.json");
        let after: Patch = patch
            .iter()
            .filter(|(k, _)| **k != state)
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        if self.raw.is_empty() || after.keys().all(|k| (self.layout.ephemeral)(k)) {
            return Ok(());
        }
        let before_state = if patch.contains_key(&state) {
            Some(
                optional(&self.path(&state)?)?
                    .unwrap_or_else(|| json(&crate::state::State::new_record())),
            )
        } else {
            None
        };
        let base = self.path(&self.previous_name())?;
        let log = self.log_path()?;
        let tail = self
            .tail
            .take()
            .filter(|t| t.base == mark(&base) && t.log == mark(&log));
        let (size, valid, hash) = match tail {
            Some(Tail {
                base: Some((size, _)),
                log: Some((valid, _)),
            }) => (size, valid, None),
            _ => match self.kept() {
                Ok(Some(kept)) => {
                    let known = kept.latest();
                    self.drift = known
                        .keys()
                        .chain(self.raw.keys())
                        .filter(|k| known.get(*k) != self.raw.get(*k))
                        .cloned()
                        .collect();
                    (kept.size, kept.valid, Some(kept.hash))
                }
                Ok(None) | Err(Error::Corrupt(_)) => (0, 0, None),
                Err(e) => return Err(e),
            },
        };
        let mut entry = Entry {
            before: self
                .drift
                .iter()
                .map(|k| (k.clone(), self.raw.get(k).cloned()))
                .collect(),
            after,
            state: before_state,
        };
        let text = line(&entry);
        if size == 0 || valid + text.len() as u64 > LIMIT.max(size * 2) {
            let mut files = self.raw.clone();
            files.extend(entry.state.clone().map(|v| (state, v)));
            let data = json(&files);
            self.place(&base, &data)?;
            entry.before.clear();
            self.place(&log, &(header(&digest(data.as_bytes())) + &line(&entry)))?;
        } else if valid == 0 {
            let hash = hash.expect("並びがない時は写しを読んでいる");
            self.place(&log, &(header(&hash) + &text))?;
        } else {
            let mut file = patient::open(&log).at(&log)?;
            #[cfg(test)]
            WRITTEN.set(WRITTEN.get() + text.len());
            // 書きかけの行が残っていれば、そこから置き直す。
            file.set_len(valid).at(&log)?;
            file.seek(io::SeekFrom::Start(valid)).at(&log)?;
            file.write_all(text.as_bytes()).at(&log)?;
            file.sync_all().at(&log)?;
        }
        self.drift.clear();
        self.tail = Some(Tail {
            base: mark(&base),
            log: mark(&log),
        });
        Ok(())
    }
}

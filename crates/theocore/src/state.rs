//! 作品と同時に確定する案と依頼の記録。
use crate::shared::{Error, Files, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
#[cfg(any(feature = "history", feature = "store"))]
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fmt::Write as _,
    time::{SystemTime, UNIX_EPOCH},
};
const LIMIT: usize = 256 * 1024;
const AGE: u64 = 30 * 86_400_000;

pub(super) fn hex(bytes: impl IntoIterator<Item = u8>) -> String {
    let mut out = String::with_capacity(64);
    for byte in bytes {
        write!(out, "{byte:02x}").unwrap();
    }
    out
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(any(feature = "history", feature = "store"))]
pub(crate) fn mark(hashes: &Files) -> String {
    let mut hash = Sha256::new();
    for (name, digest) in hashes {
        hash.update(digest);
        hash.update(b" ");
        hash.update(name);
        hash.update(b"\n");
    }
    format!("1:{}", hex(hash.finalize()))
}

/// 案の記録を読み取れたか。時点との照合は履歴側で行う。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BranchStatus {
    Unknown,
    Recorded,
    Newer,
}

/// 確定時の印とツールが返した原文。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Confirmation {
    pub stamp: String,
    pub result: String,
}

/// 番号を問い合わせた結果。
#[derive(Debug, PartialEq, Eq)]
pub enum RequestStatus {
    Confirmed(Confirmation),
    NotConfirmed,
    Unknown,
}

#[derive(Serialize, Deserialize)]
struct Record {
    id: String,
    time: u64,
    body: String,
    stamp: String,
    result: String,
    #[serde(flatten)]
    extra: BTreeMap<String, Value>,
}

impl Record {
    fn confirmation(&self) -> Confirmation {
        Confirmation {
            stamp: self.stamp.clone(),
            result: self.result.clone(),
        }
    }
}

/// 履歴が作品と同時に保存する案と視点。
#[derive(Serialize, Deserialize)]
pub struct State {
    format: u64,
    pub(crate) branch: Option<String>,
    pub(crate) views: BTreeMap<String, Files>,
    requests: Vec<Record>,
    #[serde(skip_serializing_if = "Option::is_none")]
    forgotten: Option<u64>,
    #[serde(flatten)]
    extra: BTreeMap<String, Value>,
}

impl State {
    fn empty() -> Self {
        Self {
            format: 1,
            branch: None,
            views: BTreeMap::new(),
            requests: Vec::new(),
            forgotten: None,
            extra: BTreeMap::new(),
        }
    }

    /// 記録がなかった所から始める。失われた番号を「確定していない」と答えないよう、今より前は分からないとする。
    pub fn new_record() -> Self {
        Self {
            forgotten: Some(now()),
            ..Self::empty()
        }
    }

    fn find(&self, id: &str) -> Option<&Record> {
        self.requests.iter().find(|r| r.id == id)
    }

    fn status(&self, id: &str, time: Option<u64>) -> RequestStatus {
        if let Some(r) = self.find(id) {
            RequestStatus::Confirmed(r.confirmation())
        } else if self
            .forgotten
            .is_some_and(|t| time.is_none_or(|v| v.min(now()) <= t))
        {
            RequestStatus::Unknown
        } else {
            RequestStatus::NotConfirmed
        }
    }

    fn append(&mut self, record: Record, now: u64) -> Result<()> {
        let size = |r: &Record| serde_json::to_vec(r).unwrap().len() + 1;
        if size(&record) + 1 > LIMIT {
            return Err(Error::RequestTooLarge);
        }
        let time = record.time;
        self.requests.push(record);
        self.requests.sort_by_key(|r| r.time);
        let mut bytes = 1;
        let mut keep = 0;
        for r in self.requests.iter().rev().take(256) {
            bytes += size(r);
            if bytes > LIMIT || now.saturating_sub(r.time) > AGE {
                break;
            }
            keep += 1;
        }
        let discard = self.requests.len() - keep;
        if discard > 0 {
            let last = self.requests[discard - 1].time;
            // 同時刻では後から追加した記録が最後に並ぶ。
            if last >= time && self.requests.get(discard).is_none_or(|r| r.time > time) {
                return Err(Error::RequestExpired);
            }
            self.forgotten = Some(self.forgotten.unwrap_or(0).max(last));
            self.requests.drain(..discard);
        }
        Ok(())
    }
}

impl State {
    /// 保存した文字から案と依頼を読む。
    pub fn parse(text: &str) -> Result<Self> {
        let bad = || Error::Corrupt("state.json".into());
        let value: Value = serde_json::from_str(text).map_err(|_| bad())?;
        match value.get("format").and_then(Value::as_u64) {
            Some(1) => serde_json::from_value(value).map_err(|_| bad()),
            Some(2..) => Err(Error::Newer("state.json".into())),
            _ => Err(bad()),
        }
    }
    /// 下書きとともに保存する文字を返す。
    pub fn text(&self) -> String {
        serde_json::to_string(self).unwrap()
    }
    /// 記録された案の番号を返す。
    pub fn branch(&self) -> Option<&str> {
        self.branch.as_deref()
    }
    /// 記録を読めない場合や案が不明な場合は未確定と断定しない。
    pub fn request_status(
        state: Result<Option<Self>>,
        known: impl FnOnce(&str) -> bool,
        id: &str,
        time: Option<u64>,
    ) -> Result<RequestStatus> {
        match state {
            Ok(Some(s)) => {
                let status = s.status(id, time);
                if status == RequestStatus::NotConfirmed && s.branch().is_some_and(|b| !known(b)) {
                    Ok(RequestStatus::Unknown)
                } else {
                    Ok(status)
                }
            }
            Ok(None) | Err(Error::Newer(_) | Error::Corrupt(_)) => Ok(RequestStatus::Unknown),
            Err(e) => Err(e),
        }
    }
    /// 番号と照合値が一致する確定結果を返す。
    pub fn previous(&self, id: &str, body: &str) -> Result<Option<Confirmation>> {
        match self.find(id) {
            Some(r) if r.body != body => Err(Error::RequestMismatch),
            r => Ok(r.map(Record::confirmation)),
        }
    }
    /// 番号と確定結果を追加した次の記録を返す。同じ番号の再送なら前の結果を返す。
    pub fn confirm(
        mut self,
        id: &str,
        body: &str,
        time: Option<u64>,
        stamp: String,
        result: String,
    ) -> Result<(Self, Confirmation)> {
        if let Some(reply) = self.previous(id, body)? {
            return Ok((self, reply));
        }
        let now = now();
        let record = Record {
            id: id.into(),
            body: body.into(),
            time: time.unwrap_or(now).min(now),
            stamp,
            result,
            extra: BTreeMap::new(),
        };
        let reply = record.confirmation();
        self.append(record, now)?;
        Ok((self, reply))
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    fn record(time: u64, result: String) -> Record {
        Record {
            id: time.to_string(),
            body: String::new(),
            time,
            stamp: String::new(),
            result,
            extra: BTreeMap::new(),
        }
    }

    #[test]
    fn future_time() {
        let (mut state, _) = State::empty()
            .confirm("a", "b", Some(u64::MAX), "s".into(), "r".into())
            .unwrap();
        assert!(state.requests[0].time <= now());
        state.forgotten = Some(now() + 60_000);
        assert_eq!(state.status("b", Some(u64::MAX)), RequestStatus::Unknown);
        state.forgotten = Some(1);
        assert_eq!(state.status("b", None), RequestStatus::Unknown);
        assert_eq!(
            state.status("b", Some(u64::MAX)),
            RequestStatus::NotConfirmed
        );
    }

    #[test]
    fn retention_and_lookup() {
        let mut state = State::empty();
        assert_eq!(state.status("?", None), RequestStatus::NotConfirmed);
        state.append(record(1, String::new()), 1).unwrap();
        state.append(record(2, String::new()), AGE + 1).unwrap();
        assert_eq!(state.requests.len(), 2);
        state
            .append(record(AGE + 2, String::new()), AGE + 2)
            .unwrap();
        assert_eq!(state.forgotten, Some(1));
        assert_eq!(state.status("1", None), RequestStatus::Unknown);
        assert_eq!(state.status("1", Some(1)), RequestStatus::Unknown);
        assert_eq!(state.status("?", Some(2)), RequestStatus::NotConfirmed);
        assert!(matches!(
            state.status("2", None),
            RequestStatus::Confirmed(_)
        ));
        let mut state = State::empty();
        for t in 0..257 {
            state.append(record(t, String::new()), t).unwrap();
        }
        assert_eq!(state.requests.len(), 256);
        assert_eq!(state.forgotten, Some(0));
        for t in [257, 258] {
            state.append(record(t, "\n".repeat(LIMIT / 4)), t).unwrap();
        }
        assert_eq!(state.requests.len(), 1);
        assert_eq!(state.forgotten, Some(257));
        assert!(serde_json::to_vec(&state.requests).unwrap().len() <= LIMIT);
    }
}

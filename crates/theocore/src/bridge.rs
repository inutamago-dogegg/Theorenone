//! 作品ごとに一つの編集状態を使う外部操作。
mod ipc;
mod protocol;
use crate::state::{Confirmation, RequestStatus};
pub use ipc::{Lock, Owner, route};
pub use protocol::cli;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::Path;
/// 操作が作品を変えるか。
#[derive(Clone, Copy, Serialize, PartialEq, Eq)]
pub enum Kind {
    Read,
    Change,
}
/// CLI と MCP に共通の操作定義。入力の検証はツールが行う。
#[derive(Clone, Serialize)]
pub struct Operation {
    pub name: String,
    pub description: String,
    pub input: Value,
    pub kind: Kind,
    pub undoable: bool,
    pub destructive: bool,
    /// 所有者が処理を始めてから待つ時間。未指定なら5秒。
    pub timeout: Option<std::time::Duration>,
}
/// 後ろほど慎重。別案は履歴を使えるツールだけが許可する。
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Auto,
    Alternative,
    Diff,
}
/// 一つの操作と専門データ。
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Call {
    pub name: String,
    pub input: Value,
}
/// 同じ作品に対する一回の依頼。
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Read {
        call: Call,
    },
    Change {
        base: String,
        request: String,
        time: Option<u64>,
        mode: Option<Mode>,
        calls: Vec<Call>,
    },
    Status {
        request: String,
        time: Option<u64>,
    },
}
/// 通信と操作の失敗。位置は一番から数える。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Error {
    Invalid {
        field: String,
    },
    Unknown {
        name: String,
    },
    Stale {
        current: String,
        changed: Option<Vec<String>>,
    },
    Reused,
    Missing,
    /// 対象作品をアプリで開く必要がある。
    AppRequired,
    Busy,
    Denied,
    Unsupported,
    Tool {
        code: String,
        message: String,
    },
    Disconnected,
    Timeout,
    /// 変更を開始したが結果は未着。番号で照会できる。
    Pending {
        request: String,
    },
    Failed {
        index: usize,
        reason: Box<Error>,
    },
}
impl Error {
    fn invalid(field: &str) -> Self {
        Self::Invalid {
            field: field.into(),
        }
    }
    fn info(&self) -> (i32, &str) {
        match self {
            Self::Invalid { .. } => (2, "入力を確認してください"),
            Self::Unknown { .. } => (3, "操作がありません"),
            Self::Stale { .. } => (4, "作品が変更されています"),
            Self::Reused => (5, "操作番号が使われています"),
            Self::Missing => (6, "作品がありません"),
            Self::Busy => (7, "使用中です"),
            Self::Denied => (8, "許可されていません"),
            Self::Unsupported => (9, "この反映方法は使えません"),
            Self::Tool { message, .. } => (10, message),
            Self::Disconnected => (11, "接続が切れました"),
            Self::Timeout => (12, "応答がありません"),
            Self::Pending { .. } => (13, "変更の結果を操作番号で確認してください"),
            Self::AppRequired => (14, "アプリで作品を開いてください"),
            Self::Failed { reason, .. } => reason.info(),
        }
    }
}
/// 成功した値または失敗の種類。
pub type Result<T> = std::result::Result<T, Error>;

impl From<crate::shared::Error> for Error {
    fn from(error: crate::shared::Error) -> Self {
        use crate::shared::Error as E;
        let (code, message) = match error {
            E::RequestMismatch => return Self::Reused,
            E::Busy(..) => return Self::Busy,
            E::Missing(..) => return Self::Missing,
            E::Stale { current, changed } => return Self::Stale { current, changed },
            E::RequestTooLarge => ("too_large", "依頼の記録が大きすぎます"),
            E::RequestExpired => ("expired", "依頼の期限が切れています"),
            E::Changed(_) => ("changed", "保存先が変更されています"),
            E::Invalid(_) => ("invalid", "保存内容が正しくありません"),
            E::Unknown(_) => ("unknown", "保存先を特定できません"),
            E::Link(_) => ("link", "リンクは使えません"),
            E::Corrupt(_) => ("corrupt", "記録が壊れています"),
            E::Newer(_) => ("newer", "新しい形式の記録です"),
            E::Full(..) => ("full", "空き容量が足りません"),
            E::Denied(..) => ("denied", "保存先にアクセスできません"),
            E::Io(..) => ("io", "読み書きできません"),
            E::Stopped => ("stopped", "保存が停止しました"),
        };
        Self::Tool {
            code: code.into(),
            message: message.into(),
        }
    }
}

/// 記録に残す結果の上限。
const RESULT: usize = 8 * 1024;

/// 作品と同時に確定する依頼。結果は JSON の文字列。
pub struct Record {
    pub id: String,
    pub body: String,
    pub time: Option<u64>,
    pub result: String,
}

fn answer(reply: Confirmation) -> Result<Value> {
    let result: Value = serde_json::from_str(&reply.result)
        .map_err(|_| Error::from(crate::shared::Error::Corrupt(String::new())))?;
    Ok(json!({"stamp":reply.stamp,"result":result}))
}
/// 一回の通信の上限の既定。
pub const LIMIT: usize = 4 * 1024 * 1024;

/// 開いている作品。未保存版が読めない場合は失敗を返し、保存版に戻さない。
/// 作業用の複製だけを編集し、確定時に番号と結果を作品と同じトランザクションで保存する。
/// 別々に書くと異常終了時に片方だけ残る。結果不明なら再読込まで次の変更を拒むこと。
/// 外部出力は仮置きし、既存ファイルの置換は独立した戻せない操作にする。
pub trait Tool: Sized {
    /// 対象作品を開いているアプリにだけ実行を任せる場合は true。
    const APP_ONLY: bool = false;
    /// 鍵を持つ相手だけを受け付ける場合は true。照会も含む全部の依頼で確かめる。
    const LOCKED: bool = false;
    /// 依頼と返事それぞれの、一回の通信の上限。呼ぶ側と受ける側で同じ値を使う。
    const LIMIT: usize = LIMIT;

    /// 呼ぶ側が添える鍵。引数はほかのプログラムから見えるので、環境変数などから読む。
    fn key() -> Option<String> {
        None
    }

    /// 副作用なしで一覧を返す。
    fn operations() -> Vec<Operation>;
    /// 所有権の取得後に作品と記録を復元する。
    fn open(work: &Path) -> Result<Self>;
    /// 現在の設定を読み、案件外への送信などを許さない場合は拒否する。
    fn policy(&self, request: &Request) -> Result<Mode>;
    /// 番号と依頼時刻から確定状況を調べる。
    fn status(&mut self, id: &str, time: Option<u64>) -> Result<RequestStatus>;
    /// 同じ依頼の結果を返す。番号だけが同じなら Reused。
    fn previous(&mut self, id: &str, body: &str) -> Result<Option<Confirmation>>;
    /// 現在の編集状態を読む。絵は `"image":{"mimeType":"image/png","data":Base64}` で返すと、
    /// MCP の相手には見られる絵として届く。
    fn read(&self, call: &Call) -> Result<Value>;
    /// 版を照合し、統合できない場合は Stale を返す。
    fn check(&self, base: &str) -> Result<()>;
    /// 作品に影響しない作業用の状態。
    type Draft;
    /// 変更の準備を始める。
    fn draft(&self) -> Result<Self::Draft>;
    /// 仮の状態だけに操作を適用する。
    fn stage(&self, draft: &mut Self::Draft, call: &Call) -> Result<()>;
    /// 差分または確定時の結果を作る。未対応なら Unsupported。
    fn preview(&self, draft: &Self::Draft, mode: Mode) -> Result<Value>;
    /// 一度で取り消せる単位で確定する。Diff では記録だけを保存する。
    fn commit(&mut self, draft: Self::Draft, mode: Mode, record: Record) -> Result<Confirmation>;
    /// 外向けの文を必要に応じて差し替える。
    fn message(error: &Error) -> String {
        error.info().1.into()
    }
}
fn operation<T: Tool>(name: &str) -> Result<Operation> {
    T::operations()
        .into_iter()
        .find(|o| o.name == name)
        .ok_or_else(|| Error::Unknown { name: name.into() })
}
fn number(id: &str) -> Result<()> {
    if id.trim().is_empty() {
        Err(Error::invalid("request"))
    } else {
        Ok(())
    }
}
fn execute<T: Tool>(tool: &mut T, r: &Request) -> Result<Value> {
    let initial = tool.policy(r)?;
    let result = match r {
        Request::Status { request, time } => {
            number(request)?;
            let unknown = json!({"status":"unknown"});
            match tool.status(request, *time) {
                Ok(RequestStatus::Confirmed(reply)) => match answer(reply) {
                    Ok(mut value) => {
                        value["status"] = json!("applied");
                        value
                    }
                    Err(_) => unknown,
                },
                Ok(RequestStatus::NotConfirmed) => json!({"status":"not_applied"}),
                Ok(RequestStatus::Unknown) | Err(_) => unknown,
            }
        }
        Request::Read { call } => {
            if operation::<T>(&call.name)?.kind != Kind::Read {
                return Err(Error::invalid("base"));
            }
            tool.read(call)?
        }
        Request::Change {
            base,
            request,
            time,
            mode,
            calls,
        } => {
            number(request)?;
            if calls.is_empty() {
                return Err(Error::invalid("calls"));
            }
            let bytes =
                serde_json::to_vec(&(base, mode, calls)).map_err(|_| Error::invalid("input"))?;
            let body = format!("sha256:{}", crate::state::hex(Sha256::digest(bytes)));
            if let Some(reply) = tool.previous(request, &body)? {
                answer(reply)?
            } else {
                tool.check(base)?;
                let mut draft = tool.draft()?;
                for (i, c) in calls.iter().enumerate() {
                    let mut step = || {
                        let op = operation::<T>(&c.name)?;
                        if op.kind != Kind::Change || (calls.len() > 1 && !op.undoable) {
                            return Err(Error::invalid("calls"));
                        }
                        tool.stage(&mut draft, c)
                    };

                    step().map_err(|reason| Error::Failed {
                        index: i + 1,
                        reason: Box::new(reason),
                    })?;
                }
                let chosen = initial.max(mode.unwrap_or(initial)).max(tool.policy(r)?);
                let value = tool.preview(&draft, chosen)?;
                // 大きい結果が古い依頼の記録を押し出さないよう、記録では省く。
                let mut result = value.to_string();
                if result.len() > RESULT {
                    result = json!({"omitted":true}).to_string();
                }
                let record = Record {
                    id: request.clone(),
                    body,
                    time: *time,
                    result: result.clone(),
                };
                tool.check(base)?;
                if tool.policy(r)? > chosen {
                    return Err(Error::Denied);
                }
                let reply = tool.commit(draft, chosen, record)?;
                if reply.result == result {
                    json!({"stamp":reply.stamp,"result":value})
                } else {
                    answer(reply)?
                }
            }
        }
    };
    tool.policy(r)?;
    Ok(result)
}

#[cfg(all(test, feature = "store"))]
mod tests;

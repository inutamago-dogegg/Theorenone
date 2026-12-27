# 「前の形」を Theocore につなぐとき

Windows 検証後に ORIGIN.json と一緒に写しを置き、Cargo.toml の [dependencies] に次を追加する。

```toml
theocore = { path = "crates/theocore", default-features = false, features = ["history"] }
```

次は src/takes/core.rs 一つ分の見本。今はコンパイル対象外。接続時は takes.rs に mod core; を追加し、BACKEND を Some(serve::<core::Adapter>) にする。takes.rs と song_number.rs の #![allow(dead_code)] は外す。restore の引数数に対する allow は別件。画面の earlierTakesEnabled は接続検証後に切り替える。

```rust
use super::*;
use std::{collections::HashMap, path::PathBuf, sync::{LazyLock, Mutex}};
use theocore::history as hc;

pub(super) struct Adapter(hc::History);
static SESSIONS: LazyLock<Mutex<HashMap<PathBuf, hc::History>>> =
    LazyLock::new(Default::default);
const SCORE: &str = "project.music";
fn files(score: &str) -> hc::Files {
    hc::Files::from([(SCORE.into(), score.into())])
}
fn score(raw: &hc::Files) -> Result<String> {
    raw.get(SCORE).cloned().ok_or(Failure::Broken)
}
fn error(e: hc::Error) -> Failure {
    use hc::Error::*;
    match e {
        Busy(..) => Failure::Busy,
        Stale { .. } | Changed(_) | RequestMismatch | RequestExpired => Failure::Changed,
        Invalid(_) | Unknown(_) | Missing(..) | Corrupt(_) | Newer(_) | Link(_) =>
            Failure::Broken,
        Full(..) | Denied(..) | Io(..) | Stopped | RequestTooLarge => Failure::Failed,
    }
}
impl History for Adapter {
    type Ticket = hc::Prepared;
    fn at(dir: &Path) -> Self {
        // root は起動時に固定した絶対パス。子は検証済み曲番号だけ。
        let mut sessions = SESSIONS.lock().unwrap();
        Self(sessions.entry(dir.to_owned()).or_insert_with(||
            hc::History::new(dir, |_| false, hc::Options::default())
        ).clone()) // Arc を共有。以降の I/O 中は表の鍵を持たない。
    }
    fn open(&self, text: &str, state: Option<&str>) -> Result<()> {
        self.0.open(&files(text), state).map(drop).map_err(error)
    }
    fn take_warning(&self) -> bool {
        let mut found = false;
        while self.0.take_warning().is_some() { found = true; }
        found
    }
    fn auto(&self, text: &str) -> Result<String> {
        self.0.auto(&files(text)).map_err(error)
    }
    fn save(&self, text: &str, reason: Reason) -> Result<String> {
        let why = match reason {
            Reason::Saved => hc::Reason::Saved,
            Reason::BeforeAi => hc::Reason::BeforeAi,
            Reason::Other => hc::Reason::Other,
            Reason::BeforeRestore => hc::Reason::BeforeRestore,
            Reason::Restored => hc::Reason::Restored,
        };
        self.0.save(&files(text), why, None).map_err(error)
    }
    fn list(&self) -> Result<Vec<Entry>> {
        Ok(self.0.reader().map_err(error)?.list().into_iter().map(|e| Entry {
            id: e.id, time: e.point.ok().map(|p| p.time),
            label: e.label, stamp: e.stamp,
        }).collect()) // 反転は dispatch の一回だけ
    }
    fn read(&self, id: &str) -> Result<String> {
        let mut reader = self.0.reader().map_err(error)?;
        score(&reader.read(id, None).map_err(error)?)
    }
    fn label(&self, id: &str, name: Option<String>) -> Result<()> {
        self.0.label(id, name).map_err(error)
    }
    fn prepare(&self, current: &str, state: Option<&str>, id: &str)
        -> Result<Prepared<Self::Ticket>> {
        let ticket = self.0.prepare(&files(current), state, id).map_err(error)?;
        Ok(Prepared {
            before: ticket.restored.before.clone(),
            after: ticket.restored.after.clone(),
            score: score(&ticket.restored.raw)?,
            state: ticket.state.clone(), ticket,
        })
    }
    fn done(ticket: Self::Ticket) -> Result<()> {
        ticket.done().map_err(error)
    }
    fn import(&self, text: &str, time: u64, name: Option<String>, key: &str)
        -> Result<String> {
        let why = if name.is_some() { hc::Reason::Named } else { hc::Reason::Auto };
        self.0.import(&files(text), time, why, name, key).map_err(error)
    }
    fn prune(&self, offset: i32) -> Result<usize> {
        self.0.prune(offset).map_err(error)
    }
}

// 終了処理で未処理の書き込みを順に再送した後、保留のある各曲で呼ぶ。
// 最新の確定本文を使う。AI 比較中の案や別の曲の本文を渡さない。
pub(super) fn finish(dir: &Path, committed: &str) -> Result<()> {
    Adapter::at(dir).0.save(&files(committed), hc::Reason::Auto, None)
        .map(drop).map_err(error)
}
```

## 呼ぶ順と鍵

- 曲番号の台帳の鍵は番号決定で解放する。各曲の書き込みは受信順に直列化する。open は同じ takeOwner の takeState だけを渡す。open、save、auto、label、import、prune は内部で必要な履歴の鍵を取る。外から lock ファイルを二重に取らない。reader のスナップショット、list、read、take_warning に呼び手の書き込み鍵は不要。
- open 後と記録後に警告を取り、遅れて終わる検証は warning で確認する。同じ History は同じ破損名を再通知しない。画面でも一回の open につき一文にまとめる。点ごとの Err は一覧のその行に残す。stamp は project.music の比較用で、素材込みの保存バイト列を照合する曲番号には使わない。
- 同じ曲の全体復元は prepare → 本文照合 → 同じ ticket を保持して songs::draft で版を照合し本文と state を一括交換 → done。ticket が履歴のファイル鍵とプロセス内予約を持つ。失敗時は交換前なら drop。交換後の done 失敗は巻き戻さず次の記録または再起動の open で回収する。下書きの鍵を持ったまま履歴の鍵を待たない。
- 別番号は元の reader で照合する。小節抜粋と別番号は現在の曲で save(BeforeRestore) → 成功時のみ下書き交換 → save(Restored)。各 save の鍵は呼び出し内だけ。交換後に Busy なら最後の save だけを再試行する。
- 起動後は画面の初回 open を待ち、ブラウザーの theorenone-takes ロック内で固定済みの edits:id と named:id を import。ロック解放後に prune を一度送り、dispatch が各曲を現地の UTC 差（分）で間引く。音声素材は消さない。
- 終了フックは接続時に追加する。新規編集を止め、画面の記録キューと取り込みを待ち、サーバーの処理中の要求を完了させる。History に公開 flush はない。保留曲の finish は間隔判定のない save で deferred と pending を処理する。Busy は順を保って再送し、書き切れなければ終了成功とせず下書きを保持して知らせる。全件成功後に SESSIONS を clear する。Drop やブラウザーの unload だけに任せない。

use super::{Failure, State};

/// 起きたこと、次の行動、残った分の案内。
#[derive(Debug, PartialEq, Eq)]
pub struct Words {
    pub what: String,
    pub next: Option<String>,
    pub kept: Option<String>,
}

fn words(what: &str, next: Option<&str>, kept: bool) -> Words {
    Words {
        what: what.into(),
        next: next.map(Into::into),
        kept: kept.then(|| "届いた分は残っています。".into()),
    }
}

impl State {
    /// 今していることを短く伝える。
    pub fn words(&self) -> String {
        match self {
            Self::Connecting => "接続しています。",
            Self::Accepted => "依頼を受け取りました。",
            Self::Thinking => "考えています。",
            Self::Searching => "出典を探しています。",
            Self::Opening(host) => return format!("{host}を開いています。"),
            Self::Writing => "返事を書いています。",
            Self::Waiting => "返事がまとまって届くのを待っています。",
        }
        .into()
    }
}

impl Failure {
    /// 戻る時刻には、本人の地域に合わせた表示を渡す。
    pub fn words(&self, kept: bool, returns: Option<&str>) -> Words {
        let retry = "もう一度頼んでください。";
        let (what, next) = match self {
            Self::Missing => (
                "Codexが見つかりません。",
                "Codexをインストールしてください。",
            ),
            Self::Outdated => (
                "Codexの版が古くて使えません。",
                "Codexを更新してから、もう一度頼んでください。",
            ),
            Self::Login => (
                "Codexへのログインが必要です。",
                "ログインしてから、もう一度頼んでください。",
            ),
            Self::Limit(_) => {
                let next = returns.map_or_else(
                    || "上限が戻ってから、もう一度頼んでください。".into(),
                    |t| format!("{t}以降に、もう一度頼んでください。"),
                );
                return words("Codexの利用上限に達しました。", Some(&next), kept);
            }
            Self::Offline => (
                "Codexに接続できませんでした。",
                "インターネットの接続を確認して、もう一度頼んでください。",
            ),
            Self::Timeout => (
                "制限時間の中で返事が終わりませんでした。",
                "もう一度頼むか、依頼を分けてください。",
            ),
            Self::Interrupted => ("返事が途中で切れました。", retry),
            Self::InvalidReply => ("使える返事が届きませんでした。", retry),
            Self::Isolation { .. } => (
                "ほかの道具を外せませんでした。",
                "Codexの道具の設定を確認してください。",
            ),
            Self::Storage => (
                "作業用のファイルを作れませんでした。",
                "空き容量を確認して、もう一度頼んでください。",
            ),
            Self::Busy => (
                "前の依頼がまだ終わっていません。",
                "終わってから、もう一度頼んでください。",
            ),
            Self::Settings => (
                "今の設定では使えません。",
                "Codexの設定を確認してください。",
            ),
        };
        words(what, Some(next), kept)
    }
}

/// 取りやめたときの案内。
pub fn cancelled_words(kept: bool) -> Words {
    words("依頼を取りやめました。", None, kept)
}

/// 保存できなくなったときの案内。
pub fn not_kept_words() -> Words {
    words(
        "この返事は保存されません。",
        Some("閉じる前に、必要な部分をコピーしてください。"),
        false,
    )
}

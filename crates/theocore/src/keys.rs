//! 操作の一覧とキー。
mod file;
mod press;
pub use file::place;
pub use press::{Chord, InvalidChord, Platform, Press, Reserved, legacy};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// 全体の操作を探す場面。
pub const GLOBAL: &str = "global";

/// キーを受け取る場所。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Focus {
    /// 通常の画面。
    Open,
    /// ボタンや選択欄など。
    Control,
    /// 文字を編集できる欄。
    Text,
}

/// 操作の定義。場面が空なら全体。
#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
pub struct Action {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub words: Vec<String>,
    #[serde(default)]
    pub keys: Vec<Chord>,
    #[serde(default)]
    pub scopes: Vec<String>,
}

/// 共通の操作を一つ取り出す。
pub fn common(id: &str) -> Option<Action> {
    let (name, words, keys) = match id {
        "undo" => (
            "元に戻す",
            "アンドゥ 取り消し もとにもどす とりけし 戻す undo",
            "Mod+Z",
        ),
        "redo" => (
            "やり直す",
            "リドゥ 再実行 やりなおす redo",
            "Mod+Y Mod+Shift+Z",
        ),
        "save" => ("保存", "上書き セーブ ほぞん save", "Mod+S"),
        "save-as" => (
            "別名で保存",
            "名前を付けて保存 保存先 べつめいでほぞん なまえをつけてほぞん save-as",
            "Mod+Shift+S",
        ),
        "new" => (
            "新しい作品",
            "新規 作る あたらしいさくひん しんき new",
            "Mod+N",
        ),
        "open" => ("開く", "読み込み ロード ひらく open", "Mod+O"),
        "find" => ("検索", "探す けんさく さがす find search", "Mod+F"),
        "commands" => (
            "操作を検索",
            "コマンド ショートカット そうさをけんさく command shortcut",
            "Mod+K",
        ),
        "cut" => ("切り取り", "カット きりとり cut", "Mod+X"),
        "copy" => ("コピー", "写す こぴー copy", "Mod+C"),
        "paste" => ("貼り付け", "ペースト 貼る はりつけ paste", "Mod+V"),
        "duplicate" => ("複製", "複写 増やす ふくせい duplicate", "Mod+D"),
        "delete" => (
            "削除",
            "消す デリート さくじょ けす delete",
            "Delete Backspace",
        ),
        "select-all" => (
            "すべて選択",
            "全選択 全部 すべてせんたく ぜんせんたく select-all",
            "Mod+A",
        ),
        "play" => (
            "再生・一時停止",
            "止める ポーズ さいせい いちじていし とめる play pause stop",
            "Space",
        ),
        "fit" => (
            "全体を表示",
            "全景 フィット ぜんたいをひょうじ fit",
            "Shift+1",
        ),
        "fit-selection" => (
            "選択範囲を表示",
            "選択に合わせる 拡大 せんたくはんいをひょうじ fit-selection",
            "Shift+2",
        ),
        _ => return None,
    };
    Some(Action {
        id: id.into(),
        name: name.into(),
        words: words.split_whitespace().map(String::from).collect(),
        keys: keys
            .split_whitespace()
            .map(|s| s.parse().unwrap())
            .collect(),
        scopes: vec![],
    })
}

/// 操作と手前に重なる窓の場面。
#[derive(Default, Deserialize)]
pub struct Table {
    pub actions: Vec<Action>,
    #[serde(default)]
    pub overlays: Vec<String>,
}
/// 表を受け取れない理由。
#[derive(Debug, PartialEq, Eq)]
pub enum TableError {
    Global,
    Duplicate,
    /// 共通の既定のキーか、その順が違う。
    Common,
    Conflict,
    Reserved,
}
/// 設定ファイルの状態。kept は退避先。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Health {
    Good,
    Broken { kept: Option<PathBuf> },
    Newer,
    Unreadable,
}
/// 重なったキーを取るか。
#[derive(PartialEq, Eq, Clone, Copy)]
pub enum Replace {
    Ask,
    Take,
}
/// キーを変更できない理由。
#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    Taken { key: Chord, by: String },
    Reserved(Reserved),
    Unknown,
    Duplicate,
    Busy,
    Newer,
    Write,
}

/// 有効なキーと画面での表記。
#[derive(Serialize, Debug)]
pub struct Binding {
    pub key: Chord,
    pub label: String,
}
/// 他の操作が先に使ったキー。
#[derive(Serialize, Debug)]
pub struct Lost {
    pub key: Chord,
    pub by: String,
}
/// 一覧の一行。
#[derive(Serialize, Debug)]
pub struct Row {
    pub id: String,
    pub name: String,
    pub words: Vec<String>,
    pub scopes: Vec<String>,
    pub keys: Vec<Binding>,
    pub lost: Vec<Lost>,
    pub changed: bool,
}

fn duplicate(keys: &[Chord]) -> bool {
    keys.iter().enumerate().any(|(i, k)| keys[..i].contains(k))
}
impl Table {
    fn overlaps(&self, a: &Action, b: &Action) -> bool {
        if a.scopes.is_empty() {
            return b.scopes.is_empty() || b.scopes.iter().any(|s| !self.overlays.contains(s));
        }
        if b.scopes.is_empty() {
            return self.overlaps(b, a);
        }
        a.scopes.iter().any(|s| b.scopes.contains(s))
    }
    fn validate(&self, p: Platform) -> Result<(), TableError> {
        if self
            .overlays
            .iter()
            .chain(self.actions.iter().flat_map(|a| &a.scopes))
            .any(|s| s == GLOBAL)
        {
            return Err(TableError::Global);
        }
        for (i, a) in self.actions.iter().enumerate() {
            if a.id.is_empty() || self.actions[..i].iter().any(|b| a.id == b.id) {
                return Err(TableError::Duplicate);
            }
            if common(&a.id).is_some_and(|expected| expected.keys != a.keys) {
                return Err(TableError::Common);
            }
            if duplicate(&a.keys) {
                return Err(TableError::Duplicate);
            }
            if a.keys.iter().any(|k| k.reserved(p).is_some()) {
                return Err(TableError::Reserved);
            }
            if self.actions[..i]
                .iter()
                .any(|b| self.overlaps(a, b) && a.keys.iter().any(|k| b.keys.contains(k)))
            {
                return Err(TableError::Conflict);
            }
        }
        Ok(())
    }
}

/// 一つのツールで今使える操作。
pub struct Keys {
    path: PathBuf,
    tool: String,
    table: Table,
    platform: Platform,
    delegate: bool,
    shared: Vec<bool>,
    rows: Vec<Row>,
    health: Health,
    raw: Option<Vec<u8>>,
}
impl Keys {
    /// 設定を読み、表の誤りだけを失敗にする。
    pub fn open(place: &Path, tool: &str, table: Table) -> Result<Self, TableError> {
        Self::open_for(place, tool, table, Platform::current())
    }
    /// 指定した環境で表を開く。
    pub fn open_for(
        place: &Path,
        tool: &str,
        mut table: Table,
        platform: Platform,
    ) -> Result<Self, TableError> {
        table.validate(platform)?;
        let shared = table
            .actions
            .iter_mut()
            .map(|a| {
                let base = common(&a.id);
                let shared = base.is_some();
                let mut words = std::mem::take(&mut a.words);
                if let Some(mut base) = base {
                    words.append(&mut base.words);
                    words.push(base.name);
                }
                for word in words {
                    if word != a.name && !a.words.contains(&word) {
                        a.words.push(word);
                    }
                }
                shared
            })
            .collect();
        let mut keys = Self {
            path: place.join("keys.json"),
            tool: tool.into(),
            table,
            platform,
            delegate: true,
            shared,
            rows: vec![],
            health: Health::Good,
            raw: None,
        };
        keys.refresh();
        Ok(keys)
    }
    /// ファイルの状態。
    pub fn health(&self) -> &Health {
        &self.health
    }
    /// 表と同じ順の一覧。
    pub fn all(&self) -> &[Row] {
        &self.rows
    }
    /// 文字編集のキーを欄に任せるか。既定は任せる。
    pub fn delegate_editing(&mut self, on: bool) {
        self.delegate = on
    }
    /// 指定された場面だけを手前から探す。
    pub fn find(&self, chord: &Chord, scopes: &[&str], focus: Focus) -> Option<&str> {
        if !chord.allowed(focus, self.platform, self.delegate) {
            return None;
        }
        scopes.iter().find_map(|&s| {
            self.rows
                .iter()
                .find(|r| {
                    (if s == GLOBAL {
                        r.scopes.is_empty()
                    } else {
                        r.scopes.iter().any(|x| x == s)
                    }) && r.keys.iter().any(|k| &k.key == chord)
                })
                .map(|r| r.id.as_str())
        })
    }

    fn configured(&self, v: &Value, i: usize) -> Option<Vec<Chord>> {
        let group = if self.shared[i] {
            &v["common"]
        } else {
            &v["tools"][&self.tool]
        };
        let keys: Vec<Chord> =
            serde_json::from_value(group.get(&self.table.actions[i].id)?.clone()).ok()?;
        (!duplicate(&keys) && keys.iter().all(|k| k.reserved(self.platform).is_none()))
            .then_some(keys)
    }
    fn resolve(&self, v: &Value) -> Vec<Row> {
        let actions = &self.table.actions;
        let mut order = vec![];
        let mut rows: Vec<_> = actions
            .iter()
            .enumerate()
            .map(|(i, a)| {
                let custom = self.configured(v, i);
                let changed = custom.is_some();
                let rank = if changed { u8::from(self.shared[i]) } else { 2 };
                order.push((rank, i, custom.unwrap_or_else(|| a.keys.clone())));
                Row {
                    id: a.id.clone(),
                    name: a.name.clone(),
                    words: a.words.clone(),
                    scopes: a.scopes.clone(),
                    keys: vec![],
                    lost: vec![],
                    changed,
                }
            })
            .collect();
        order.sort_by_key(|x| x.0);
        let mut owners: std::collections::HashMap<Chord, Vec<usize>> = Default::default();
        for (_, i, keys) in order {
            for key in keys {
                let list = owners.entry(key.clone()).or_default();
                if let Some(&j) = list
                    .iter()
                    .find(|&&j| self.table.overlaps(&actions[i], &actions[j]))
                {
                    rows[i].lost.push(Lost {
                        key,
                        by: actions[j].id.clone(),
                    })
                } else {
                    list.push(i);
                    rows[i].keys.push(Binding {
                        label: key.label(self.platform),
                        key,
                    })
                }
            }
        }
        rows
    }

    fn put(&self, v: &mut Value, i: usize, keys: Option<&[Chord]>) -> Result<(), Error> {
        let group = if self.shared[i] {
            &mut v["common"]
        } else {
            let tools = &mut v["tools"];
            if keys.is_none() && tools.get(&self.tool).is_none() {
                return Ok(());
            }
            &mut tools[&self.tool]
        };
        let id = &self.table.actions[i].id;
        if let Some(keys) = keys {
            if !group.is_object() && !group.is_null() {
                return Err(Error::Write);
            }
            group[id] = serde_json::json!(keys);
        } else if let Some(map) = group.as_object_mut() {
            map.remove(id);
        }
        Ok(())
    }
    fn index(&self, id: &str) -> Result<usize, Error> {
        self.table
            .actions
            .iter()
            .position(|a| a.id == id)
            .ok_or(Error::Unknown)
    }
    /// 重なる時、Ask は書かずに相手を返し、Take は重なったキーだけを移して保存する。
    pub fn assign(&mut self, id: &str, keys: Vec<Chord>, replace: Replace) -> Result<(), Error> {
        let i = self.index(id)?;
        if duplicate(&keys) {
            return Err(Error::Duplicate);
        }
        if let Some(reason) = keys.iter().find_map(|k| k.reserved(self.platform)) {
            return Err(Error::Reserved(reason));
        }
        self.edit(|this, v| {
            let a = &this.table.actions[i];
            loop {
                let rows = this.resolve(v);
                for (j, row) in rows.into_iter().enumerate() {
                    let b = &this.table.actions[j];
                    if i == j || !this.table.overlaps(a, b) {
                        continue;
                    }
                    let taken: Vec<_> = row
                        .keys
                        .into_iter()
                        .map(|k| k.key)
                        .filter(|k| keys.contains(k))
                        .collect();
                    let Some(key) = taken.first() else { continue };
                    if replace == Replace::Ask {
                        return Err(Error::Taken {
                            key: key.clone(),
                            by: row.id,
                        });
                    }
                    if this.shared[j] && !this.shared[i] {
                        continue;
                    }
                    let mut old = this.configured(v, j).unwrap_or_else(|| b.keys.clone());
                    old.retain(|k| !taken.contains(k));
                    this.put(v, j, Some(&old))?;
                }
                if keys == a.keys {
                    this.put(v, i, None)?;
                    if this.resolve(v)[i].lost.is_empty() {
                        return Ok(());
                    }
                }
                this.put(v, i, Some(&keys))?;
                if this.resolve(v)[i].lost.is_empty() {
                    return Ok(());
                }
            }
        })
    }
    /// 一つの操作を既定に戻す。
    pub fn reset(&mut self, id: &str) -> Result<(), Error> {
        let i = self.index(id)?;
        self.edit(|this, v| this.put(v, i, None))
    }
    /// この表だけを戻す。共通の操作は他のツールにも効く。
    pub fn reset_all(&mut self) -> Result<(), Error> {
        self.edit(|this, v| {
            for i in 0..this.shared.len() {
                this.put(v, i, None)?
            }
            Ok(())
        })
    }
}

//! 続きを頼むために Codex に残した会話の番号を控え、使い終わった物だけを消す。
//! 控えに無い会話(使う人が自分で始めた物、ほかのアプリの物)には触れない。
use super::*;
use std::time::SystemTime;

/// 最後に使ってから、続きを頼めるまま残しておく時間。
const REST: Duration = Duration::from_secs(24 * 60 * 60);
/// 一度に消す数と、消し終わるのを待つ時間。次の依頼や終了を待たせない。
const ONCE: usize = 8;
const PATIENCE: Duration = Duration::from_secs(1);
const OPEN: &str = "open";
const DONE: &str = "done";

/// この起動の間に使った会話。
#[derive(Default)]
pub(super) struct Talks {
    running: Vec<String>,
    own: Vec<String>,
}

/// 会話の控えを置く、使う人ごとの場所。
pub(super) fn place() -> Option<PathBuf> {
    let dir = |key| env::var_os(key).map(PathBuf::from);
    let base = if cfg!(windows) {
        dir("LOCALAPPDATA")
    } else if cfg!(target_os = "macos") {
        dir("HOME").map(|d| d.join("Library/Application Support"))
    } else {
        dir("XDG_STATE_HOME")
            .filter(|d| d.is_absolute())
            .or_else(|| dir("HOME").map(|d| d.join(".local/state")))
    };
    base.filter(|d| d.is_absolute())
        .map(|d| d.join("Theo/codex"))
}

impl Settings {
    fn note(&self, id: &str) -> Option<PathBuf> {
        Some(self.talks.as_ref()?.join(&self.client).join(id))
    }
    /// 残っていて、まだ続きを頼める会話か。
    fn open(&self, id: &str) -> bool {
        self.note(id).is_some_and(|path| {
            fs::read_to_string(&path).is_ok_and(|s| s == OPEN) && !rested(&path)
        })
    }
    fn mark(&self, id: &str, state: &str) {
        if let Some(path) = self.note(id) {
            let _ = fs::write(path, state);
        }
    }
    fn due(&self) -> Vec<String> {
        let Some(dir) = &self.talks else {
            return vec![];
        };
        fs::read_dir(dir.join(&self.client))
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|f| f.file_name().into_string().ok())
            .filter(|id| {
                uuid(id)
                    && self.note(id).is_some_and(|path| {
                        fs::read_to_string(&path).is_ok_and(|s| s == DONE) || rested(&path)
                    })
            })
            .collect()
    }
}
fn rested(path: &Path) -> bool {
    path.metadata()
        .and_then(|m| m.modified())
        .is_ok_and(|at| SystemTime::now().duration_since(at).is_ok_and(|d| d > REST))
}

impl Codex {
    /// 続きを頼むのは最後の会話だけ、と決める。新しい会話を始めるか shutdown すると、前の会話を消す。
    /// 指定しなければ、最後に使ってから24時間残す。
    pub fn latest_only(mut self) -> Self {
        self.latest_only = true;
        self
    }
    /// 続きを頼める会話か。使い終わって消した物と、控えを始める前の物は false。
    pub fn continues(&self, id: &str) -> bool {
        uuid(id)
            && if self.latest_only {
                self.talks.lock().unwrap().own.iter().any(|v| v == id)
            } else {
                self.settings.open(id)
            }
    }
    /// 送る前に呼ぶ。始めた会話だけを控え、前からある会話は控えに足さない。
    pub(super) fn talk_started(&self, id: &str, new: bool) {
        let s = &self.settings;
        if new && let Some(path) = s.note(id) {
            let _ = path.parent().map(fs::create_dir_all);
            let _ = fs::write(path, OPEN);
        } else if s.note(id).is_some_and(|path| path.is_file()) {
            s.mark(id, OPEN)
        }
        let mut talks = self.talks.lock().unwrap();
        talks.running.push(id.into());
        if new {
            if self.latest_only {
                let Talks { running, own } = &mut *talks;
                own.retain(|old| {
                    let busy = running.contains(old);
                    if !busy {
                        s.mark(old, DONE)
                    }
                    busy
                });
            }
            talks.own.push(id.into());
        }
    }
    pub(super) fn talk_ended(&self, id: &str) {
        let mut talks = self.talks.lock().unwrap();
        if let Some(i) = talks.running.iter().position(|v| v == id) {
            talks.running.swap_remove(i);
        }
        if !self.settings.note(id).is_some_and(|path| path.is_file()) {
            return;
        }
        let old = self.latest_only && talks.own.last().is_none_or(|v| v != id);
        if old && !talks.running.iter().any(|v| v == id) {
            talks.own.retain(|v| v != id);
            self.settings.mark(id, DONE)
        } else {
            self.settings.mark(id, OPEN)
        }
    }
    /// shutdown の時に、この起動で始めた会話を使い終わりにする。
    pub(super) fn talks_closed(&self) {
        if self.latest_only {
            for id in self.talks.lock().unwrap().own.drain(..) {
                self.settings.mark(&id, DONE)
            }
        }
    }
    /// 使い終わった会話を消す。接続をそのまま次に使えるなら true。
    pub(super) fn sweep(&self, server: &mut Server) -> bool {
        if !server.plan.delete {
            return true;
        }
        let ids: Vec<_> = {
            let talks = self.talks.lock().unwrap();
            let due = self.settings.due().into_iter();
            due.filter(|id| !talks.running.contains(id))
                .take(ONCE)
                .collect()
        };
        let w = Wait {
            cancelled: &|| false,
            start: Instant::now(),
            limit: PATIENCE,
        };
        ids.iter()
            .enumerate()
            .all(|(i, id)| match server.delete(100 + i as u64, id, &w) {
                Some(true) => {
                    if let Some(path) = self.settings.note(id) {
                        let _ = fs::remove_file(path);
                    }
                    true
                }
                // ほかで開いているなどで消せない物は、一日おいてまた試す。
                Some(false) => {
                    self.settings.mark(id, OPEN);
                    true
                }
                None => false,
            })
    }
}
impl Server {
    /// 消えたか、もう無ければ Some(true)。返事が来なければ None。
    fn delete(&mut self, id: u64, talk: &str, w: &Wait) -> Option<bool> {
        self.process
            .send(json!({"id":id,"method":"thread/delete","params":{"threadId":talk}}))
            .ok()?;
        loop {
            let line = self.process.line(w).ok()??;
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if v["id"] == id && v["method"].is_null() {
                return Some(
                    v["error"].is_null()
                        || v["error"]["message"]
                            .as_str()
                            .is_some_and(|s| s.contains("no rollout found")),
                );
            }
        }
    }
}

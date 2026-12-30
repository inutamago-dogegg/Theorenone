//! 取り消した番の通知を、依頼の送り先を持たずに読み切る。
use super::*;
use std::collections::HashSet;

const SETTLE_LIMIT: Duration = Duration::from_millis(1500);
// 新規接続は2秒以上かかる。並行接続で二つの処理と片付けが絡むのを避け、損失を最大0.5秒に抑える。
pub(super) const REUSE_WAIT: Duration = Duration::from_millis(500);

#[derive(Default)]
pub(super) struct Progress {
    turn: Option<String>,
    start_reply: bool,
    completed: bool,
    tools: HashSet<String>,
    invalid: bool,
}

impl Progress {
    pub(super) fn stale(&self, p: &Value, cancelled: &HashSet<String>) -> bool {
        [p["turnId"].as_str(), p["turn"]["id"].as_str()]
            .into_iter()
            .flatten()
            .any(|id| cancelled.contains(id) || self.turn.as_deref().is_some_and(|own| own != id))
    }

    pub(super) fn observe(&mut self, v: &Value, thread: &Value) {
        let p = &v["params"];
        let method = v["method"].as_str();
        let id = if v["id"] == 3 && method.is_none() {
            self.start_reply = !v["result"].is_null() && v["error"].is_null();
            self.invalid |= !self.start_reply;
            v["result"]["turn"]["id"].as_str()
        } else if method == Some("turn/started") {
            p["turn"]["id"].as_str()
        } else {
            None
        };
        if let Some(id) = id.filter(|id| !id.is_empty()) {
            self.invalid |= self.turn.get_or_insert_with(|| id.to_owned()).as_str() != id;
        }
        if method == Some("turn/completed")
            && &p["threadId"] == thread
            && self.turn.is_some()
            && p["turn"]["id"].as_str() == self.turn.as_deref()
        {
            self.completed = true;
        }
        let item = &p["item"];
        if matches!(method, Some("item/started" | "item/completed"))
            && tool("item/started", &item["type"])
        {
            let Some(id) = item["id"].as_str().filter(|id| !id.is_empty()) else {
                self.invalid = true;
                return;
            };
            if method == Some("item/started") {
                self.invalid |= !self.tools.insert(id.into());
            } else {
                self.tools.remove(id);
            }
        }
    }
}

impl Codex {
    pub(super) fn patience(&self, limit: Duration) -> Duration {
        #[cfg(test)]
        if tests::settle_tests::reuses(self.case) {
            return Duration::from_secs(20);
        }
        limit
    }

    pub(super) fn settle(&self, mut server: Server, generation: u64, cleanup: (Value, Progress)) {
        let mut state = self.connections.lock().unwrap();
        if state.generation != generation {
            return;
        }
        state.settling.retain(|(_, job)| !job.is_finished());
        let research = server.research;
        let c = self.clone();
        let start = Instant::now();
        let job = thread::spawn(move || {
            let w = Wait {
                cancelled: &|| c.connections.lock().unwrap().generation != generation,
                start,
                limit: c.patience(SETTLE_LIMIT),
            };
            let mut session = Session::new(&mut server, &w, None);
            (session.thread, session.progress) = cleanup;
            session.sent = true;
            let Ok(turn) = session.finish_cancelled(&w) else {
                return;
            };
            server.cancelled_turns.insert(turn);
            c.sweep(&mut server);
            let state = c.connections.lock().unwrap();
            if state.generation == generation {
                let mut idle = c.idle.lock().unwrap();
                if idle.is_none() {
                    *idle = Some(server);
                }
            }
        });
        state.settling.push((research, job));
    }
}

impl Session<'_> {
    fn finish_cancelled(&mut self, w: &Wait) -> Result<String> {
        let mut requested = false;
        let mut acknowledged = false;
        loop {
            w.tick()?;
            if self.progress.invalid {
                return Err(Failure::Interrupted);
            }
            if let Some(turn) = &self.progress.turn {
                if !requested {
                    self.server
                        .process
                        .send(json!({"id":4,"method":"turn/interrupt",
                        "params":{"threadId":self.thread,"turnId":turn}}))?;
                    requested = true;
                }
                if acknowledged
                    && self.progress.start_reply
                    && self.progress.completed
                    && self.progress.tools.is_empty()
                    && matches!(self.server.process.tree.child.try_wait(), Ok(None))
                {
                    return Ok(turn.clone());
                }
            }
            let v = self.receive(w)?;
            if requested
                && v["id"] == 4
                && v["method"].is_null()
                && (v.get("result").is_some() || !v["error"].is_null())
            {
                acknowledged = true;
            }
        }
    }
}

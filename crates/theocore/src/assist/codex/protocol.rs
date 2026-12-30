use super::*;
pub(super) fn extension(image: &Image) -> &'static str {
    match image.format {
        Format::Png => "png",
        Format::Jpeg => "jpeg",
        Format::Webp => "webp",
    }
}
pub(super) fn base64(bytes: &[u8]) -> String {
    const TABLE: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = u32::from_be_bytes([
            0,
            chunk[0],
            chunk.get(1).copied().unwrap_or_default(),
            chunk.get(2).copied().unwrap_or_default(),
        ]);
        for i in 0..4 {
            out.push(if i > chunk.len() {
                '='
            } else {
                TABLE[((n >> (18 - i * 6)) & 63) as usize] as char
            });
        }
    }
    out
}
fn inputs(r: &Request) -> Vec<Value> {
    let mut input = vec![json!({"type":"text","text":r.prompt})];
    for image in &r.images {
        input.push(json!({"type":"image","url":format!("data:image/{};base64,{}",extension(image),base64(&image.bytes))}));
    }
    input
}
fn reset(v: &Value, exhausted: bool) -> Option<u64> {
    match v {
        Value::Object(m) => {
            let direct = (!exhausted || v["usedPercent"].as_f64().is_some_and(|n| n >= 100.0))
                .then(|| {
                    ["resetsAt", "resetAt", "resets_at", "reset_at"]
                        .iter()
                        .find_map(|k| v[k].as_u64().or_else(|| v[k].as_str()?.parse().ok()))
                })
                .flatten();
            m.values()
                .filter_map(|x| reset(x, exhausted))
                .chain(direct)
                .max()
        }
        Value::Array(a) => a.iter().filter_map(|x| reset(x, exhausted)).max(),
        _ => None,
    }
}
pub(super) fn classify(e: &Value) -> Failure {
    let info = [
        e,
        &e["error"],
        &e["params"]["error"],
        &e["params"]["turn"]["error"],
        &e["turn"]["error"],
        &e["error"]["data"],
    ]
    .into_iter()
    .map(|v| &v["codexErrorInfo"])
    .find(|v| !v.is_null())
    .unwrap_or(&Value::Null);
    let name = info
        .as_str()
        .or_else(|| info.as_object()?.keys().next().map(String::as_str))
        .unwrap_or_default();
    let limit = || {
        Failure::Limit(reset(e, false).or_else(|| {
            let s = e.to_string().to_ascii_lowercase();
            [
                "resets_at",
                "reset_at",
                "resetsat",
                "resetat",
                "resets at ",
                "try again at ",
            ]
            .iter()
            .find_map(|key| {
                let (_, rest) = s.split_once(key)?;
                let n = rest
                    .trim_start_matches(['"', ':', ' ', '\\'])
                    .split(|c: char| !c.is_ascii_digit())
                    .next()?
                    .parse::<u64>()
                    .ok()?;
                (1_000_000_000..10_000_000_000).contains(&n).then_some(n)
            })
        }))
    };
    match name {
        "usageLimitExceeded" | "rateLimitExceeded" => return limit(),
        "unauthorized" => return Failure::Login,
        "modelNotFound" => return Failure::Settings,
        "httpConnectionFailed"
        | "responseStreamConnectionFailed"
        | "responseStreamDisconnected"
        | "responseTooManyFailedAttempts" => {
            return match info[name]["httpStatusCode"]
                .as_u64()
                .or_else(|| info[name]["statusCode"].as_u64())
            {
                Some(401) => Failure::Login,
                Some(429) => limit(),
                None if matches!(
                    name,
                    "responseStreamDisconnected" | "responseTooManyFailedAttempts"
                ) =>
                {
                    Failure::Interrupted
                }
                _ => Failure::Offline,
            };
        }
        _ => {}
    }
    let s = e.to_string().to_ascii_lowercase();
    let has = |keys: &[&str]| keys.iter().any(|k| s.contains(k));
    if has(&[
        "401",
        "unauthorized",
        "login",
        "authentication",
        "sign in",
        "bearer",
        "not logged",
    ]) {
        Failure::Login
    } else if has(&[
        "429",
        "rate_limit_exceeded",
        "usage_limit",
        "quota",
        "usagelimit",
        "usage limit",
        "rate limit",
    ]) {
        limit()
    } else if has(&[
        "network",
        "connection",
        "dns",
        "offline",
        "error sending request",
        "connect to",
    ]) {
        Failure::Offline
    } else {
        Failure::Interrupted
    }
}
// 0.170.0 の ServerNotification / ServerRequest。未知の名前も受信文字列は保存しない。
pub(super) fn blocked_event(k: &str, kind: &Value) -> Value {
    let method = match k {
        "item/started"
        | "item.started"
        | "item/completed"
        | "item.completed"
        | "hook/started"
        | "hook/completed"
        | "mcpServer/oauthLogin/completed"
        | "mcpServer/startupStatus/updated"
        | "mcpServer/event/stream/notification"
        | "item/commandExecution/requestApproval"
        | "item/fileChange/requestApproval"
        | "item/tool/requestUserInput"
        | "mcpServer/elicitation/request"
        | "item/permissions/requestApproval"
        | "item/tool/call"
        | "account/chatgptAuthTokens/refresh"
        | "attestation/generate"
        | "applyPatchApproval"
        | "execCommandApproval" => k,
        _ if k.starts_with("hook/") => "hook/unknown",
        _ if k.starts_with("mcpServer/") => "mcpServer/unknown",
        _ => "unknown",
    };
    let item = match kind.as_str() {
        Some(
            "userMessage"
            | "hookPrompt"
            | "agentMessage"
            | "functionCallOutput"
            | "plan"
            | "reasoning"
            | "commandExecution"
            | "fileChange"
            | "mcpToolCall"
            | "dynamicToolCall"
            | "collabAgentToolCall"
            | "subAgentActivity"
            | "webSearch"
            | "imageView"
            | "sleep"
            | "imageGeneration"
            | "enteredReviewMode"
            | "exitedReviewMode"
            | "contextCompaction"
            | "command_execution"
            | "file_change"
            | "mcp_tool_call"
            | "web_search",
        ) => kind.as_str(),
        None if kind.is_null() => None,
        _ => Some("unknown"),
    };
    json!({"method":method,"item":item})
}

// 0.170.0 では無効なサーバーも一覧に残る。未接続や取得失敗は無効の証明にならない。
pub(super) fn isolated(result: &Value) -> bool {
    result["nextCursor"].is_null()
        && result["data"].as_array().is_some_and(|rows| {
            rows.iter().all(|row| {
                compat::server_name(row).is_some()
                    && row["runtimeStatus"] == "disabled"
                    && row["tools"]
                        .as_object()
                        .is_some_and(|tools| tools.is_empty())
                    && row["toolsError"].is_null()
            })
        })
}

pub(super) fn web_search(research: bool, exec: bool, k: &str, kind: &Value) -> bool {
    research
        && matches!(
            (exec, k, kind.as_str()),
            (false, "item/started" | "item/completed", Some("webSearch"))
                | (true, "item.started" | "item.completed", Some("web_search"))
        )
}

/// 開いたページ。0.170.0 は、検索結果から番号で開くと action に url を入れず、
/// まとめて開くと最初の一つしか入れない。終わった時の results の「turn0view1」が開いた物で、
/// 「turn0search1」は検索に出ただけの物、url の無い行は開けなかった物。
pub(super) fn opened<'a>(k: &str, item: &'a Value) -> Vec<&'a str> {
    let done = matches!(k, "item/completed" | "item.completed");
    match item["results"].as_array().filter(|_| done) {
        Some(rows) => rows
            .iter()
            .filter(|row| row["ref_id"].as_str().is_some_and(view))
            .filter_map(|row| row["url"].as_str())
            .collect(),
        None => item["action"]["url"].as_str().into_iter().collect(),
    }
}
fn view(id: &str) -> bool {
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    id.strip_prefix("turn")
        .and_then(|rest| rest.split_once("view"))
        .is_some_and(|(turn, n)| digits(turn) && digits(n))
}

pub(super) fn tool(k: &str, kind: &Value) -> bool {
    matches!(k, "item/started" | "item.started")
        && !matches!(
            kind.as_str(),
            Some(
                "userMessage"
                    | "agentMessage"
                    | "agent_message"
                    | "reasoning"
                    | "plan"
                    | "contextCompaction"
                    | "todo_list"
            )
        )
}

pub(super) fn unknown() -> Event {
    Event::Blocked {
        method: "unknown".into(),
        item: None,
        names: vec![],
    }
}
pub(super) struct Session<'a> {
    pub(super) server: &'a mut Server,
    w: &'a Wait<'a>,
    link: Option<&'a Link>,
    pub(super) thread: Value,
    pub(super) progress: settle::Progress,
    pub(super) cleanup: Option<(Value, settle::Progress)>,
    pub(super) sent: bool,
    pub(super) fallback: bool,
    pub(super) blocked: Option<Event>,
    pub(super) talk: Option<String>,
    last: Option<State>,
    writing: bool,
    part: String,
}
impl<'a> Session<'a> {
    pub(super) fn new(server: &'a mut Server, w: &'a Wait<'a>, link: Option<&'a Link>) -> Self {
        Self {
            server,
            w,
            link,
            thread: Value::Null,
            progress: Default::default(),
            cleanup: None,
            sent: false,
            fallback: false,
            blocked: None,
            talk: None,
            last: None,
            writing: false,
            part: String::new(),
        }
    }
    fn emit(&self, e: Event) {
        if let Some(l) = self.link {
            l.send(e)
        }
    }
    fn state(&mut self, state: State) {
        if self.last.as_ref() != Some(&state) {
            self.emit(Event::State(state.clone()));
            self.last = Some(state)
        }
    }
    fn write(&self, v: Value) -> Result<()> {
        self.w.tick()?;
        let line = format!("{v}\n");
        self.w.tick()?;
        self.server.process.write(line)
    }
    pub(super) fn receive(&mut self, w: &Wait) -> Result<Value> {
        let exec = !self.server.plan.server;
        loop {
            let Some(line) = self.server.process.line(w)? else {
                return Err(self.server.process.error);
            };
            let Ok(v) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if self.server.deleted(&v) {
                continue;
            }
            let p = if exec { &v } else { &v["params"] };
            let k = v[if exec { "type" } else { "method" }]
                .as_str()
                .unwrap_or_default();
            #[cfg(test)]
            eprintln!("{k:?} {} {:?}", v["id"], w.start.elapsed());
            let kind = &p["item"]["type"];
            let web = web_search(self.server.research, exec, k, kind);
            if k.starts_with("hook/")
                || k.starts_with("mcpServer/")
                || (!exec && !k.is_empty() && !v["id"].is_null())
                || (!web && tool(k, kind))
            {
                let event = blocked_event(k, kind);
                self.blocked = Some(Event::Blocked {
                    method: event["method"].as_str().unwrap().into(),
                    item: event["item"].as_str().map(String::from),
                    names: vec![],
                });
                return Err(Failure::Isolation { sent: self.sent });
            }
            if (!p["threadId"].is_null() && p["threadId"] != self.thread)
                || (exec
                    && k != "thread.started"
                    && !p["thread_id"].is_null()
                    && p["thread_id"] != self.thread)
            {
                continue;
            }
            if !exec {
                if self.progress.stale(p, &self.server.cancelled_turns) {
                    continue;
                }
                if self.sent {
                    self.progress.observe(&v, &self.thread);
                }
            }
            return Ok(v);
        }
    }
    fn next(&mut self) -> Result<Value> {
        let w = self.w;
        let v = self.receive(w)?;
        let k = v[if self.server.plan.server {
            "method"
        } else {
            "type"
        }]
        .as_str()
        .unwrap_or_default();
        if !v["error"].is_null()
            || k == "turn.failed"
            || k == "error" && v["params"]["willRetry"] != true
        {
            self.fallback = self.server.plan.server
                && !self.sent
                && matches!(v["error"]["code"].as_i64(), Some(-32601 | -32602));
            return Err(classify(&v));
        }
        Ok(v)
    }
    fn rpc(&mut self, id: u64, method: &str, params: Value) -> Result<Value> {
        self.write(json!({"id":id,"method":method,"params":params}))?;
        loop {
            let mut v = self.next()?;
            if v["id"] == id {
                return Ok(v["result"].take());
            }
        }
    }
    fn begin(&mut self, c: &Codex, r: &Request, prepare: bool) -> Result<()> {
        let s = &c.settings;
        let resume = matches!(r.conversation, Conversation::Resume(_));
        let plan = &self.server.plan;
        if resume && !plan.resume
            || r.schema.is_some() && !plan.output
            || s.model.is_some()
                && !(if resume {
                    plan.resume_model
                } else {
                    plan.model
                })
        {
            return Err(Failure::Outdated);
        }
        if !self.server.initialized {
            self.rpc(1,"initialize",json!({"clientInfo":{"name":s.client,"version":"1"},"capabilities":{"experimentalApi":true}}))?;
            self.write(json!({"method":"initialized","params":{}}))?;
            self.server.initialized = true;
        }
        if self.link.is_none() && self.server.plan.account {
            let a = self.rpc(6, "account/read", json!({"refreshToken":false}))?;
            if a["requiresOpenaiAuth"] == true && a["account"].is_null() {
                return Err(Failure::Login);
            }
        }
        if prepare {
            return Ok(());
        }
        // 使う人の設定にある道具は、起こすと待たせるので、会話を始める前に全部止める。
        // つないだままの間に設定が変わることもあるので、会話ごとに名前を読み直す。
        let read = self.rpc(
            8,
            "config/read",
            json!({"includeLayers":false,"cwd":self.server.folder.0}),
        )?;
        let config = compat::overrides(&read).ok_or(Failure::Isolation { sent: false })?;
        let mut params = json!({"config":config,"cwd":self.server.folder.0,"sandbox":"read-only","approvalPolicy":"never","developerInstructions":s.instructions[r.research as usize]});
        if let Some(model) = &s.model {
            params["model"] = json!(model)
        }
        let method = if let Conversation::Resume(id) = &r.conversation {
            params["threadId"] = json!(id);
            if self.server.plan.exclude {
                params["excludeTurns"] = json!(true)
            }
            "thread/resume"
        } else {
            params["ephemeral"] = json!(r.conversation == Conversation::Once);
            params["environments"] = json!([]);
            params["dynamicTools"] = json!([]);
            "thread/start"
        };
        self.thread = self.rpc(2, method, params)?["thread"]["id"].clone();
        if !self.thread.is_string() {
            self.fallback = !resume;
            return Err(Failure::Settings);
        }
        if matches!(r.conversation, Conversation::Resume(_)) {
            self.conversation(c, r)?;
        }
        let status = self.rpc(
            5,
            "mcpServerStatus/list",
            json!({"threadId":self.thread,"limit":u32::MAX}),
        )?;
        if !isolated(&status) {
            let names = status["data"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|row| !isolated(&json!({"data":[row]})))
                .filter_map(compat::server_name)
                .map(String::from)
                .collect();
            self.blocked = Some(Event::Blocked {
                method: "mcpServerStatus/list".into(),
                item: None,
                names,
            });
            return Err(Failure::Isolation { sent: false });
        }
        self.conversation(c, r)
    }
    fn conversation(&mut self, c: &Codex, r: &Request) -> Result<()> {
        let id = self.thread.as_str();
        let new = match &r.conversation {
            Conversation::Once => return Ok(()),
            Conversation::New => true,
            Conversation::Resume(old) if id == Some(old) => false,
            Conversation::Resume(_) => return Err(Failure::Settings),
        };
        let id = id
            .filter(|id| uuid(id))
            .ok_or(Failure::Settings)?
            .to_owned();
        if self.talk.is_none() {
            c.talk_started(&id, new);
            self.talk = Some(id.clone());
        }
        if new {
            self.emit(Event::Conversation(id))
        }
        Ok(())
    }
    pub(super) fn run(&mut self, c: &Codex, r: &Request, prepare: bool) -> Result<()> {
        let result = self.submit(c, r, prepare);
        if self.server.plan.server {
            if (self.w.cancelled)() && self.sent && self.blocked.is_none() {
                self.cleanup = Some((self.thread.take(), std::mem::take(&mut self.progress)))
            } else if result == Err(Failure::Limit(None)) && !self.fallback {
                return self.rate_limit();
            }
        }
        result
    }
    fn rate_limit(&mut self) -> Result<()> {
        let w = Wait {
            cancelled: self.w.cancelled,
            start: Instant::now(),
            limit: Duration::from_secs(1).min(self.w.limit.saturating_sub(self.w.start.elapsed())),
        };
        if self
            .write(json!({"id":7,"method":"account/rateLimits/read","params":{}}))
            .is_ok()
        {
            loop {
                match self.receive(&w) {
                    Ok(v) if v["id"] == 7 => return Err(Failure::Limit(reset(&v["result"], true))),
                    Ok(_) => {}
                    Err(e @ Failure::Isolation { .. }) => return Err(e),
                    Err(_) => break,
                }
            }
        }
        Err(Failure::Limit(None))
    }
    fn submit(&mut self, c: &Codex, r: &Request, prepare: bool) -> Result<()> {
        let exec = !self.server.plan.server;
        if !exec {
            self.begin(c, r, prepare)?
        }
        if self.link.is_none() {
            return Ok(());
        }
        if exec {
            self.w.tick()?;
            self.server.process.write(r.prompt.clone())?;
            self.server.process.input.take();
            self.state(State::Waiting);
        } else {
            let mut params = json!({"threadId":self.thread,"input":inputs(r)});
            if self.server.plan.environments {
                params["environments"] = json!([])
            }
            if let Some(schema) = &r.schema {
                params["outputSchema"] = schema.clone()
            }
            if let Some(e) = &c.settings.effort {
                params["effort"] = json!(e)
            }
            if c.priority && self.server.plan.tier {
                params["serviceTier"] = json!("priority")
            }
            self.write(json!({"id":3,"method":"turn/start","params":params}))?;
            #[cfg(test)]
            c.trace.lock().unwrap().push(json!({"submitted":true}));
            // 返事を待つ間に消せば、返事のすぐ後に閉じても残りにくい。
            c.sweep(self.server);
        }
        self.sent = true;
        loop {
            let v = self.next()?;
            let p = if exec { &v } else { &v["params"] };
            let k = v[if exec { "type" } else { "method" }]
                .as_str()
                .unwrap_or_default();
            let item = &p["item"];
            let kind = &item["type"];
            if web_search(r.research, exec, k, kind) {
                let pages = opened(k, item);
                if pages.is_empty() {
                    self.state(State::Searching)
                }
                for page in pages {
                    self.state(State::Opening(page.into()))
                }
                continue;
            }
            match k {
                "thread.started" if exec => {
                    self.thread = p["thread_id"].clone();
                    self.conversation(c, r)?
                }
                "turn/started" => self.state(State::Accepted),
                "item/started" | "item.started" if kind == "reasoning" => {
                    self.state(State::Thinking)
                }
                "item/agentMessage/delta" => {
                    if let Some(d) = p["delta"].as_str().filter(|d| !d.is_empty()) {
                        self.writing();
                        self.part.push_str(d);
                        self.emit(Event::Delta(d.into()))
                    }
                }
                "item/completed" | "item.completed"
                    if kind == "agentMessage" || kind == "agent_message" =>
                {
                    let text = item["text"].as_str().ok_or(Failure::InvalidReply)?;
                    self.writing();
                    self.emit(Event::Reply(text.into()));
                    self.part.clear();
                }
                "thread/tokenUsage/updated" => self.emit(Event::Usage(
                    p["tokenUsage"]["last"]["totalTokens"]
                        .as_u64()
                        .unwrap_or_default(),
                )),
                "turn/completed" | "turn.completed" => {
                    if !exec && p["turn"]["status"] != "completed" {
                        return Err(classify(p));
                    }
                    if exec {
                        if r.conversation != Conversation::Once && self.thread.is_null() {
                            return Err(Failure::Interrupted);
                        }
                        let usage = &p["usage"];
                        if let Some(n) = usage["input_tokens"].as_u64() {
                            self.emit(Event::Usage(n.saturating_add(
                                usage["output_tokens"].as_u64().unwrap_or_default(),
                            )))
                        }
                    }
                    if !self.part.is_empty() {
                        let text = std::mem::take(&mut self.part);
                        self.emit(Event::Reply(text))
                    }
                    return Ok(());
                }
                _ => {}
            }
        }
    }
    fn writing(&mut self) {
        if !self.writing {
            self.state(State::Writing);
            self.writing = true
        }
    }
}

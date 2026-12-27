use super::*;
pub(super) const REQUIRED: [&str; 6] = [
    "thread/start",
    "thread/resume",
    "turn/start",
    "turn/interrupt",
    "item/agentMessage/delta",
    "turn/completed",
];

#[derive(Clone, Default)]
pub(super) struct Plan {
    pub(super) args: Vec<String>,
    pub(super) server: bool,
    pub(super) config: Value,
    pub(super) account: bool,
    pub(super) exclude: bool,
    pub(super) environments: bool,
    pub(super) resume: bool,
    pub(super) output: bool,
    pub(super) model: bool,
    pub(super) resume_model: bool,
}

#[derive(PartialEq)]
struct Stamp {
    path: PathBuf,
    size: u64,
    modified: std::time::SystemTime,
    #[cfg(unix)]
    identity: (u64, u64, i64, i64),
    #[cfg(windows)]
    created: u64,
}
fn stamp(bin: &Path) -> Option<Stamp> {
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    #[cfg(windows)]
    use std::os::windows::fs::MetadataExt;
    let path = bin.canonicalize().ok()?;
    let m = path.metadata().ok()?;
    if m.len() == 0 || bin.symlink_metadata().ok()?.len() == 0 {
        return None;
    }
    Some(Stamp {
        path,
        size: m.len(),
        modified: m.modified().ok()?,
        #[cfg(unix)]
        identity: (m.dev(), m.ino(), m.ctime(), m.ctime_nsec()),
        #[cfg(windows)]
        created: m.creation_time(),
    })
}
pub(super) struct Cached {
    stamp: Stamp,
    version: String,
    shape: Plan,
}

fn rpc(schema: &Value, name: &str) -> bool {
    schema["oneOf"].as_array().is_some_and(|messages| {
        messages.iter().any(|m| {
            let method = &m["properties"]["method"];
            method["const"] == name
                || method["enum"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|s| s == name))
        })
    })
}
/// app-server を使う版か。`later` なら、形を確かめていない 1.0 以後も新しいと数える。
fn recent(version: &str, later: bool) -> bool {
    let mut parts = version.split_whitespace();
    let Some(number) = parts.next_back() else {
        return false;
    };
    let Ok(numbers) = number
        .split('-')
        .next()
        .unwrap_or_default()
        .split('.')
        .map(str::parse::<u32>)
        .collect::<std::result::Result<Vec<_>, _>>()
    else {
        return false;
    };
    matches!(numbers.as_slice(),[0,minor,_] if *minor>=170)
        || later && matches!(numbers.as_slice(), [major, _, _] if *major > 0)
}
pub(super) fn compatible(version: &str, client: &Value, events: &Value) -> bool {
    recent(version, false)
        && REQUIRED
            .iter()
            .enumerate()
            .all(|(i, name)| rpc(if i < 4 { client } else { events }, name))
}

struct Probe {
    start: Instant,
    process: Option<Process>,
    out: String,
    result: Option<Result<String>>,
}
impl Probe {
    fn start(bin: &Path, cwd: &Path, args: &[&str]) -> Self {
        let start = Instant::now();
        let child = Process::spawn(
            bin,
            &args.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
            cwd,
        );
        let (process, result) = match child {
            Ok(mut p) => {
                p.input.take();
                (Some(p), None)
            }
            Err(e) => (None, Some(Err(e))),
        };
        Self {
            start,
            process,
            out: String::new(),
            result,
        }
    }

    fn poll(&mut self) {
        let Some(p) = &mut self.process else { return };
        let result = if self.start.elapsed() >= Duration::from_secs(30) {
            Err(Failure::Interrupted)
        } else {
            // 出力が続いても、ほかの子と取りやめを定期的に見る。
            let mut disconnected = false;
            let mut drained = false;
            for _ in 0..256 {
                match p.rx.try_recv() {
                    Ok(Ok(line)) => {
                        #[cfg(test)]
                        let Some(line) = line.strip_prefix("probe:").map(String::from) else {
                            continue;
                        };
                        self.out.push_str(line.as_str());
                        self.out.push('\n');
                    }
                    Ok(Err(e)) => p.error = e,
                    Err(mpsc::TryRecvError::Empty) => {
                        drained = true;
                        break;
                    }
                    Err(mpsc::TryRecvError::Disconnected) => {
                        disconnected = true;
                        break;
                    }
                }
            }
            match p.tree.child.try_wait() {
                Ok(None) => return,
                // 孫が出力を開いたままでも、少し待ってから子の結果で決める。
                Ok(Some(_))
                    if !disconnected
                        && (!drained
                            || p.gone.get_or_insert_with(Instant::now).elapsed()
                                < Duration::from_millis(500)) =>
                {
                    return;
                }
                Ok(Some(status)) if status.success() => Ok(std::mem::take(&mut self.out)),
                _ => Err(p.error),
            }
        };
        self.process = None;
        self.result = Some(result);
    }

    fn finish(mut self, w: &Wait, others: &mut [&mut Probe]) -> Result<String> {
        loop {
            w.tick()?;
            self.poll();
            if let Some(result) = self.result.take() {
                return result;
            }
            for probe in others.iter_mut() {
                probe.poll();
            }
            thread::sleep(w.tick()?);
        }
    }
}

fn schema(cwd: &Path, version: &str, plan: &mut Plan) -> Option<bool> {
    let root = cwd.join("schema");
    let load = |name: &str| serde_json::from_slice::<Value>(&fs::read(root.join(name)).ok()?).ok();
    let client = load("ClientRequest.json")?;
    let events = load("ServerNotification.json")?;
    let start = load("v2/ThreadStartParams.json")?;
    let resume = load("v2/ThreadResumeParams.json").unwrap_or_default();
    let turn = load("v2/TurnStartParams.json")?;
    let has =
        |s: &Value, fields: &[&str]| fields.iter().all(|field| !s["properties"][field].is_null());
    plan.account = rpc(&client, "account/read");
    plan.exclude = has(&resume, &["excludeTurns"]);
    plan.environments = has(&turn, &["environments"]);
    plan.resume = has(
        &resume,
        &[
            "threadId",
            "config",
            "cwd",
            "sandbox",
            "approvalPolicy",
            "developerInstructions",
        ],
    );
    plan.output = has(&turn, &["outputSchema"]);
    plan.model = has(&start, &["model"]);
    plan.resume_model = has(&resume, &["model"]);
    Some(
        compatible(version, &client, &events)
            && rpc(&client, "mcpServerStatus/list")
            && has(
                &start,
                &[
                    "environments",
                    "dynamicTools",
                    "config",
                    "ephemeral",
                    "approvalPolicy",
                    "sandbox",
                    "cwd",
                    "developerInstructions",
                ],
            )
            && turn["definitions"]["UserInput"]["oneOf"]
                .as_array()
                .is_some_and(|items| {
                    items.iter().any(|x| {
                        x["properties"]["type"]["enum"][0] == "image"
                            && (x["properties"]["url"]["type"] == "string"
                                || x["anyOf"].as_array().is_some_and(|choices| {
                                    choices.iter().any(|option| {
                                        option["properties"]["url"]["type"] == "string"
                                    })
                                }))
                    })
                })
            && has(&turn, &["threadId", "input", "effort"]),
    )
}

pub(super) fn server_name(row: &Value) -> Option<&str> {
    row.get("name")?.as_str().filter(|name| {
        !name.is_empty()
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    })
}
pub(super) fn overrides(list: &str) -> Option<Value> {
    let rows: Vec<Value> = serde_json::from_str(list).ok()?;
    let mut servers = serde_json::Map::new();
    for row in &rows {
        let name = server_name(row)?;
        servers.insert(name.into(), serde_json::json!({"enabled":false}));
    }
    Some(serde_json::json!({"mcp_servers":servers}))
}
pub(super) fn list_args(policy: &[String]) -> Vec<&str> {
    let mut args: Vec<_> = policy.iter().skip(1).map(String::as_str).collect();
    args.extend(["mcp", "list", "--json"]);
    args
}

pub(super) fn negotiate(
    bin: &Path,
    cwd: &Path,
    codex: &Codex,
    r: &Request,
    w: &Wait,
    force_exec: bool,
) -> Result<Plan> {
    let s = &codex.settings;
    let mut args: Vec<String> = serde_json::from_str(include_str!("policy.json")).unwrap();
    if let Some(e) = &s.effort {
        args.extend(["-c".into(), format!("model_reasoning_effort={}", json!(e))]);
    }
    let isolation = Failure::Isolation { sent: false };
    let (version, mut plan) = loop {
        w.tick()?;
        let mut plan = Plan::default();
        let version;
        if force_exec {
            version = Probe::start(bin, cwd, &["--version"]).finish(w, &mut [])?;
        } else {
            let before = stamp(bin);
            let cached = {
                let mut cache = codex.cache.lock().unwrap();
                if cache.as_ref().map(|c| &c.stamp) != before.as_ref() {
                    *cache = None;
                }
                cache.as_ref().map(|c| (c.version.clone(), c.shape.clone()))
            };
            let mut list;
            let fresh = cached.is_none();
            if let Some((v, shape)) = cached {
                version = v;
                plan = shape;
                list = Probe::start(bin, cwd, &list_args(&args));
            } else {
                let v = Probe::start(bin, cwd, &["--version"]);
                w.tick()?;
                let mut generated = Probe::start(
                    bin,
                    cwd,
                    &[
                        "app-server",
                        "generate-json-schema",
                        "--experimental",
                        "--out",
                        "schema",
                    ],
                );
                w.tick()?;
                list = Probe::start(bin, cwd, &list_args(&args));
                version = v.finish(w, &mut [&mut generated, &mut list])?;
                if recent(&version, false) {
                    let result = generated.finish(w, &mut [&mut list]);
                    w.tick()?;
                    plan.server = result.is_ok() && schema(cwd, &version, &mut plan) == Some(true);
                } else {
                    drop(generated);
                }
                if cwd.join("schema").exists() {
                    fs::remove_dir_all(cwd.join("schema")).map_err(|_| Failure::Storage)?;
                }
            }
            if !plan.server {
                drop(list);
            } else {
                let result = list.finish(w, &mut []);
                w.tick()?;
                if !fresh && stamp(bin) != before {
                    *codex.cache.lock().unwrap() = None;
                    continue;
                }
                let rows = result.map_err(|e| {
                    if e == Failure::Interrupted {
                        isolation
                    } else {
                        e
                    }
                })?;
                let config = overrides(&rows).ok_or(isolation)?;
                if fresh
                    && let Some(stamp_before) = before
                    && stamp(bin).as_ref() == Some(&stamp_before)
                {
                    *codex.cache.lock().unwrap() = Some(Cached {
                        stamp: stamp_before,
                        version: version.clone(),
                        shape: plan.clone(),
                    });
                }
                plan.config = config;
            }
        }
        break (version, plan);
    };
    if r.research {
        *args
            .iter_mut()
            .find(|v| v.as_str() == r#"web_search="disabled""#)
            .ok_or(isolation)? = r#"web_search="live""#.into();
    }
    if !plan.server {
        w.tick()?;
        let help = Probe::start(bin, cwd, &["exec", "--help"]).finish(w, &mut []);
        w.tick()?;
        let unsupported = if recent(&version, true) {
            isolation
        } else {
            Failure::Outdated
        };
        let help = help.map_err(|e| {
            if e == Failure::Interrupted {
                unsupported
            } else {
                e
            }
        })?;
        let required = [
            "--image",
            "--json",
            "--ignore-user-config",
            "--ignore-rules",
            "--ephemeral",
            "--skip-git-repo-check",
        ];
        if !required.iter().all(|k| help.contains(k)) {
            return Err(unsupported);
        }
        args[0] = "exec".into();
        args.extend(
            required[1..]
                .iter()
                .filter(|k| **k != "--ephemeral")
                .map(|k| k.to_string()),
        );
        if let Some(model) = &s.model {
            if !help.contains("--model") {
                return Err(Failure::Outdated);
            }
            args.extend(["--model".into(), model.clone()]);
        }
        if let Some(schema) = &r.schema {
            if !help.contains("--output-schema") {
                return Err(Failure::Outdated);
            }
            fs::write(cwd.join("schema.json"), schema.to_string()).map_err(|_| Failure::Storage)?;
            args.extend(["--output-schema".into(), "schema.json".into()]);
        }
        args.extend([
            "-c".into(),
            format!(
                "developer_instructions={}",
                json!(s.instructions[r.research as usize])
            ),
        ]);
        match &r.conversation {
            Conversation::Once => args.push("--ephemeral".into()),
            Conversation::New => {}
            Conversation::Resume(id) => {
                if !help.contains("resume") {
                    return Err(Failure::Outdated);
                }
                args.extend(["resume".into(), id.clone()]);
            }
        }
        for (i, image) in r.images.iter().enumerate() {
            let name = format!("picture-{i}.{}", extension(image));
            fs::write(cwd.join(&name), &image.bytes).map_err(|_| Failure::Storage)?;
            args.extend(["--image".into(), name]);
        }
        args.push("-".into());
    }
    plan.args = args;
    Ok(plan)
}

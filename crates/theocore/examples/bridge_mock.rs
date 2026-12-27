//! 空の試験フォルダ専用。--grid で表、指定なしで文章を扱う。
#![cfg_attr(windows, windows_subsystem = "windows")]
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use theocore::bridge::*;
use theocore::state::{Confirmation, RequestStatus, State};

#[derive(Serialize, Deserialize)]
struct Work {
    revision: u64,
    data: Value,
    record: String,
}
struct Mock<const GRID: bool, const LIVE: bool = false, const KEY: bool = false> {
    dir: PathBuf,
    state: Work,
}
fn failed(_: impl std::fmt::Display) -> Error {
    Error::Tool {
        code: "storage".into(),
        message: "試験用の作品を読み書きできません".into(),
    }
}
fn flag(name: &str) -> bool {
    std::env::args().any(|s| s == name)
}
impl<const GRID: bool, const LIVE: bool, const KEY: bool> Tool for Mock<GRID, LIVE, KEY> {
    const APP_ONLY: bool = LIVE;
    const LOCKED: bool = KEY;
    const LIMIT: usize = if KEY { 16 * 1024 * 1024 } else { LIMIT };
    fn key() -> Option<String> {
        std::env::var("BRIDGE_MOCK_KEY").ok()
    }
    type Draft = Value;
    fn operations() -> Vec<Operation> {
        vec![
            Operation {
                name: "read_word".into(),
                description: "作品と版を読む".into(),
                input: json!({"type":"object","properties":{}}),
                kind: Kind::Read,
                timeout: if flag("--long-read") {
                    Some(Duration::from_secs(9))
                } else if flag("--short") {
                    Some(Duration::from_millis(100))
                } else {
                    None
                },
                undoable: false,
                destructive: false,
            },
            Operation {
                name: "edit".into(),
                description: if GRID {
                    "表の左上の数を変える"
                } else {
                    "文章を追記する"
                }
                .into(),
                input: json!({"type":"object","properties":{"value":{"type":if GRID{"integer"}else{"string"}}},"required":["value"]}),
                kind: Kind::Change,
                timeout: flag("--short").then(|| Duration::from_millis(100)),
                undoable: true,
                destructive: false,
            },
        ]
    }
    fn open(dir: &Path) -> Result<Self> {
        let state = match fs::read(dir.join("bridge-mock.json")) {
            Ok(data) => serde_json::from_slice(&data).map_err(failed)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Work {
                revision: 0,
                data: if GRID {
                    json!([[0, 0], [0, 0]])
                } else {
                    json!({"text":""})
                },
                record: State::new_record().text(),
            },
            Err(e) => return Err(failed(e)),
        };
        Ok(Self {
            dir: dir.to_owned(),
            state,
        })
    }
    fn policy(&self, _: &Request) -> Result<Mode> {
        if flag("--deny") {
            return Err(Error::Denied);
        }
        Ok(if flag("--diff") {
            Mode::Diff
        } else {
            Mode::Auto
        })
    }
    fn status(&mut self, id: &str, time: Option<u64>) -> Result<RequestStatus> {
        Ok(State::request_status(
            State::parse(&self.state.record).map(Some),
            |_| false,
            id,
            time,
        )?)
    }
    fn previous(&mut self, id: &str, body: &str) -> Result<Option<Confirmation>> {
        Ok(State::parse(&self.state.record)?.previous(id, body)?)
    }
    fn read(&self, _: &Call) -> Result<Value> {
        if flag("--long-read") {
            std::thread::sleep(Duration::from_millis(5200));
        } else if flag("--short") {
            std::thread::sleep(Duration::from_millis(300));
        }
        Ok(
            json!({"base":self.state.revision.to_string(),"data":self.state.data,"pid":std::process::id()}),
        )
    }
    fn check(&self, base: &str) -> Result<()> {
        let current = self.state.revision.to_string();
        if current != base {
            return Err(Error::Stale {
                current,
                changed: Some(vec![if GRID { "cell" } else { "text" }.into()]),
            });
        }
        Ok(())
    }
    fn draft(&self) -> Result<Value> {
        Ok(self.state.data.clone())
    }
    fn stage(&self, d: &mut Value, c: &Call) -> Result<()> {
        let bad = || Error::Invalid {
            field: "value".into(),
        };
        if GRID {
            d[0][0] = json!(c.input["value"].as_i64().ok_or_else(bad)?)
        } else {
            d["text"] = json!(format!(
                "{}{}",
                d["text"].as_str().ok_or_else(bad)?,
                c.input["value"].as_str().ok_or_else(bad)?
            ))
        }
        Ok(())
    }
    fn preview(&self, d: &Value, m: Mode) -> Result<Value> {
        if m == Mode::Alternative {
            return Err(Error::Unsupported);
        }
        Ok(
            json!({"before":self.state.data,"after":d,"mode":m,"base":(self.state.revision+u64::from(m!=Mode::Diff)).to_string()}),
        )
    }
    fn commit(&mut self, d: Value, m: Mode, record: Record) -> Result<Confirmation> {
        if flag("--slow") {
            std::thread::sleep(Duration::from_millis(600))
        }
        // 試験が目印を消すまで確定を待つ。
        while self.dir.join("hold").exists() {
            std::thread::sleep(Duration::from_millis(5))
        }
        let revision = self.state.revision + u64::from(m != Mode::Diff);
        let (state, reply) = State::parse(&self.state.record)?.confirm(
            &record.id,
            &record.body,
            record.time,
            revision.to_string(),
            record.result,
        )?;
        let next = Work {
            revision,
            data: if m == Mode::Diff {
                self.state.data.clone()
            } else {
                d
            },
            record: state.text(),
        };
        let tmp = self.dir.join(format!("bridge-{}.tmp", std::process::id()));
        let file = fs::File::create_new(&tmp).map_err(failed)?;
        serde_json::to_writer(&file, &next).map_err(failed)?;
        file.sync_all().map_err(failed)?;
        drop(file);
        if flag("--before") {
            std::process::exit(81)
        }
        fs::rename(tmp, self.dir.join("bridge-mock.json")).map_err(failed)?;
        if flag("--after") {
            std::process::exit(82)
        }
        self.state = next;
        Ok(reply)
    }
}
fn run<T: Tool>() -> Result<()> {
    let args: Vec<_> = std::env::args()
        .skip(1)
        .filter(|a| {
            !matches!(
                a.as_str(),
                "--grid"
                    | "--app-only"
                    | "--locked"
                    | "--diff"
                    | "--deny"
                    | "--before"
                    | "--after"
                    | "--slow"
                    | "--short"
                    | "--long-read"
                    | "--paused"
            )
        })
        .collect();
    if let Some(code) = cli::<T>(&args) {
        std::process::exit(code)
    }
    if let [cmd, dir] = args.as_slice()
        && cmd == "serve"
    {
        let path = Path::new(dir);
        let (tx, rx) = std::sync::mpsc::channel();
        let signal = flag("--paused").then(|| path.join("queued"));
        let lock = Lock::new();
        lock.allow("試験の鍵");
        let given = flag("--locked").then(|| lock.clone());
        let owner = Owner::acquire_for::<T>(path, Duration::from_secs(5), given, move || {
            if let Some(p) = &signal {
                let _ = fs::write(p, []);
            }
            let _ = tx.send(());
        })?;
        let mut tool = T::open(path)?;
        println!("ready");
        if flag("--paused") {
            let start = std::time::Instant::now();
            while start.elapsed() < Duration::from_secs(6) && !path.join("resume").exists() {
                std::thread::sleep(Duration::from_millis(5));
            }
            if path.join("revoke").exists() {
                lock.deny();
            }
        }
        while rx.recv_timeout(Duration::from_secs(60)).is_ok() {
            owner.poll(&mut tool, Duration::ZERO);
        }
        return Ok(());
    }
    Err(Error::Invalid {
        field: "command".into(),
    })
}
fn main() -> Result<()> {
    if flag("--locked") {
        run::<Mock<false, true, true>>()
    } else if flag("--app-only") {
        run::<Mock<false, true>>()
    } else if flag("--grid") {
        run::<Mock<true>>()
    } else {
        run::<Mock<false>>()
    }
}

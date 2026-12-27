use super::{Event, Progress, Request};
use serde_json::Value;
use std::{
    fs::File,
    io::{self, BufRead, BufReader, Read, Write},
    path::{Component, Path},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::Sender,
    },
    time::{Duration, Instant},
};

/// ファイルに残った終了の種類。
#[derive(Debug, PartialEq, Eq)]
pub enum End {
    Finished,
    Cancelled,
    Failed,
}

/// 読み戻せた全文と、その後に届いた文字。
#[derive(Default, Debug, PartialEq, Eq)]
pub struct Kept {
    pub replies: Vec<String>,
    pub part: String,
    pub conversation: Option<String>,
    /// 依頼した側が付けた文字列。
    pub note: Option<String>,
    pub end: Option<End>,
    pub damaged: bool,
}

/// 返事の記録を開けなかった理由。
#[derive(Debug, PartialEq, Eq)]
pub enum KeptError {
    Missing,
    Newer,
    Corrupt,
    Io,
}

fn plain(path: &Path) -> io::Result<()> {
    if path.symlink_metadata()?.is_symlink() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(())
}

/// 完結した行だけを順に読み、壊れた行の直前までを返す。
pub fn reopen(path: &Path) -> Result<Kept, KeptError> {
    let file = plain(path)
        .and_then(|()| File::open(path))
        .map_err(|e| match e.kind() {
            io::ErrorKind::NotFound => KeptError::Missing,
            _ => KeptError::Io,
        })?;
    let mut reader = BufReader::new(file);
    let mut line = Vec::new();
    let mut kept = Kept::default();
    let mut header = false;
    loop {
        line.clear();
        reader
            .read_until(b'\n', &mut line)
            .map_err(|_| KeptError::Io)?;
        if !line.ends_with(b"\n") {
            break;
        }
        let row = serde_json::from_slice::<Value>(&line);
        if !header {
            let row = row.unwrap_or_default();
            match row["theo-reply"].as_u64() {
                Some(1) => {
                    header = true;
                    kept.note = row["note"].as_str().map(Into::into);
                }
                Some(2..) => return Err(KeptError::Newer),
                _ => return Err(KeptError::Corrupt),
            }
        } else if !row.is_ok_and(|v| kept.read_row(v).is_some()) {
            kept.damaged = true;
            break;
        }
    }
    if header {
        Ok(kept)
    } else {
        Err(KeptError::Corrupt)
    }
}

/// フォルダの中の控えを一件消す。すでにない時は成功とする。
/// 控えでない物、リンク、フォルダの外を指す名前は、消さずに Corrupt を返す。
pub fn forget(dir: &Path, name: &str) -> Result<(), KeptError> {
    let mut parts = Path::new(name).components();
    // Windows の `名前:別の中身` も、ファイル名としては受け取らない。
    if !matches!(parts.next(), Some(Component::Normal(v)) if v == name)
        || parts.next().is_some()
        || name.contains(':')
    {
        return Err(KeptError::Corrupt);
    }
    let path = dir.join(name);
    let gone = |e: io::Error| match e.kind() {
        io::ErrorKind::NotFound => Ok(()),
        _ => Err(KeptError::Io),
    };
    match path.symlink_metadata() {
        Ok(m) if m.is_file() => {}
        Ok(_) => return Err(KeptError::Corrupt),
        Err(e) => return gone(e),
    }
    const HEAD: &[u8] = b"{\"theo-reply\":";
    let mut head = Vec::new();
    match File::open(&path).and_then(|f| f.take(HEAD.len() as u64).read_to_end(&mut head)) {
        // 最初の行を書く途中で落ちた控えも消せるようにする。
        Ok(_) if HEAD.starts_with(&head) => {}
        Ok(_) => return Err(KeptError::Corrupt),
        Err(e) => return gone(e),
    }
    if let Err(e) = std::fs::remove_file(&path) {
        return gone(e);
    }
    #[cfg(unix)]
    crate::sync::directory(dir).map_err(|_| KeptError::Io)?;
    Ok(())
}

impl Kept {
    fn read_row(&mut self, row: Value) -> Option<()> {
        let obj = row.as_object()?;
        if let Some(v) = obj.get("reply") {
            self.replies.push(v.as_str()?.to_owned());
            self.part.clear();
        } else if let Some(v) = obj.get("part") {
            self.part.push_str(v.as_str()?);
        } else if let Some(v) = obj.get("conversation") {
            self.conversation = Some(v.as_str()?.to_owned());
        } else if let Some(v) = obj.get("end") {
            self.end = Some(match v.as_str()? {
                "finished" => End::Finished,
                "cancelled" => End::Cancelled,
                "failed" => End::Failed,
                _ => return None,
            });
        }
        Some(())
    }
}

pub(super) trait Sink: Write {
    fn sync(&self) -> io::Result<()>;
}

impl Sink for File {
    fn sync(&self) -> io::Result<()> {
        self.sync_all()
    }
}

pub(super) type Open = fn(&Path) -> io::Result<Box<dyn Sink>>;

pub(super) fn create(path: &Path) -> io::Result<Box<dyn Sink>> {
    // create_new は、同じ名前のリンクがあっても、たどらずに断る。
    let file = File::create_new(path)?;
    #[cfg(unix)]
    if let Some(parent) = path.parent() {
        crate::sync::directory(parent)?;
    }
    Ok(Box::new(file))
}

pub(super) struct Log<'a> {
    sink: Option<Box<dyn Sink>>,
    out: &'a Sender<Event>,
    kept: &'a AtomicBool,
    part: String,
    last: Instant,
}

impl<'a> Log<'a> {
    pub(super) fn new(
        request: &Request,
        open: Open,
        out: &'a Sender<Event>,
        progress: &'a Progress,
    ) -> Self {
        let mut log = Self {
            sink: None,
            out,
            kept: &progress.kept,
            part: String::new(),
            last: Instant::now(),
        };
        if let Some(path) = request.keep.as_deref() {
            match open(path) {
                Ok(file) => {
                    log.sink = Some(file);
                    progress.created.store(true, Ordering::Release);
                    let note = request.note.as_ref().map_or(String::new(), |n| {
                        format!(",\"note\":{}", Value::from(n.as_str()))
                    });
                    // 消す時の見分けに使うので、版の印を必ず先頭に置く。
                    log.write(
                        format!("{{\"theo-reply\":1{note}}}\n").as_bytes(),
                        false,
                        false,
                    );
                }
                Err(_) => log.disable(),
            }
        }
        log
    }

    fn disable(&mut self) {
        self.sink = None;
        let _ = self.out.send(Event::NotKept);
    }

    fn write(&mut self, bytes: &[u8], sync: bool, content: bool) {
        let Some(file) = &mut self.sink else { return };
        if file.write_all(bytes).is_err() || (sync && file.sync().is_err()) {
            self.disable();
        } else if content {
            self.kept.store(true, Ordering::Release);
        }
    }

    fn row(&mut self, key: &str, value: &str) {
        let mut bytes = format!("{{\"{key}\":").into_bytes();
        serde_json::to_writer(&mut bytes, value).expect("文字列をメモリへ書き込む");
        bytes.extend_from_slice(b"}\n");
        self.write(
            &bytes,
            key == "reply",
            matches!(key, "part" | "reply") && !value.is_empty(),
        );
    }

    fn flush_part(&mut self, now: Instant) {
        if !self.part.is_empty() {
            let part = std::mem::take(&mut self.part);
            self.row("part", &part);
            self.last = now;
        }
    }

    pub(super) fn tick(&mut self, now: Instant) {
        if now.duration_since(self.last) >= Duration::from_secs(1) {
            self.flush_part(now);
        }
    }

    pub(super) fn record(&mut self, event: &Event, now: Instant) {
        if self.sink.is_none() {
            return;
        }
        match event {
            Event::Delta(s) => {
                self.part.push_str(s);
                self.tick(now);
            }
            Event::Conversation(id) => self.row("conversation", id),
            Event::Reply(s) => {
                self.flush_part(now);
                self.row("reply", s);
            }
            Event::Finished | Event::Cancelled | Event::Failed(_) => {
                self.flush_part(now);
                self.row(
                    "end",
                    match event {
                        Event::Finished => "finished",
                        Event::Cancelled => "cancelled",
                        _ => "failed",
                    },
                );
            }
            _ => {}
        }
    }
}

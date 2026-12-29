//! 作品の資料と、複数のツールから使う棚。
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
mod place;
pub use place::default_dir;
#[cfg(test)]
mod checks;
mod frames;
#[cfg(test)]
mod frames_tests;
pub(crate) mod stage;
/// 作品側の資料の分割転送。
pub mod stream;
#[cfg(test)]
mod tests;
mod update;
#[cfg(test)]
pub(crate) mod update_tests;

type Result<T> = std::result::Result<T, Error>;
pub(crate) const LIMIT: usize = 8 * 1024 * 1024;

/// 棚の操作ができなかった理由。本文や題は含めない。
#[derive(Debug, PartialEq, Eq)]
pub enum Error {
    /// 読んだ後に情報が変わった。
    Changed(PathBuf),
    /// ほかの書き込みが終わらなかった。
    Busy(PathBuf),
    Unfinished(PathBuf),
    Exists(PathBuf),
    Missing(PathBuf),
    Corrupt(PathBuf),
    Newer(PathBuf),
    Private,
    /// 写している途中で取りやめた。書きかけは消してある。
    Cancelled,
    TooLarge(PathBuf),
    Link(PathBuf),
    Full(PathBuf),
    Denied(PathBuf),
    Place(PathBuf),
    Invalid,
    Io(PathBuf),
}
impl Error {
    fn at(p: &Path, e: io::Error) -> Self {
        use io::ErrorKind::*;
        match e.kind() {
            NotFound => Self::Missing(p.into()),
            AlreadyExists => Self::Exists(p.into()),
            StorageFull | QuotaExceeded => Self::Full(p.into()),
            PermissionDenied => Self::Denied(p.into()),
            NotADirectory | IsADirectory => Self::Place(p.into()),
            _ => Self::Io(p.into()),
        }
    }
    fn reason(&self) -> &'static str {
        match self {
            Self::Unfinished(_) => "Unfinished",
            Self::Changed(_) => "Changed",
            Self::Busy(_) => "Busy",
            Self::Exists(_) => "Exists",
            Self::Missing(_) => "Missing",
            Self::Corrupt(_) => "Corrupt",
            Self::Newer(_) => "Newer",
            Self::Private => "Private",
            Self::Cancelled => "Cancelled",
            Self::TooLarge(_) => "TooLarge",
            Self::Link(_) => "Link",
            Self::Full(_) => "Full",
            Self::Denied(_) => "Denied",
            Self::Place(_) => "Place",
            Self::Invalid => "Invalid",
            Self::Io(_) => "Io",
        }
    }
}
impl From<Error> for io::Error {
    fn from(e: Error) -> Self {
        use io::ErrorKind;
        match e {
            Error::Missing(_) => ErrorKind::NotFound,
            Error::Changed(_) => ErrorKind::InvalidData,
            Error::Busy(_) => ErrorKind::WouldBlock,
            Error::Full(_) => ErrorKind::StorageFull,
            Error::Denied(_) => ErrorKind::PermissionDenied,
            Error::Cancelled => ErrorKind::Interrupted,
            Error::Io(_) | Error::Place(_) => ErrorKind::Other,
            _ => ErrorKind::InvalidData,
        }
        .into()
    }
}
/// 写した量と全体の量(バイト)を受け取り、続けるなら true を返す。
///
/// 途中は多くても0.1秒に一度。写し終えて名前を付ける直前に、全体の量で必ず一度呼ぶ。
/// 写す物がなければ、その一度だけ (0, 0) で呼ぶ。
pub type Progress<'a> = &'a mut dyn FnMut(u64, u64) -> bool;

pub(crate) struct Watch<'a> {
    tell: Option<Progress<'a>>,
    done: u64,
    pub(crate) total: u64,
    last: std::time::Instant,
}
impl<'a> Watch<'a> {
    pub(crate) fn new(tell: Option<Progress<'a>>) -> Self {
        Self {
            tell,
            done: 0,
            total: 0,
            last: std::time::Instant::now(),
        }
    }
    pub(crate) fn call(&mut self) -> Result<()> {
        self.last = std::time::Instant::now();
        if let Some(tell) = &mut self.tell
            && !tell(self.done, self.total)
        {
            return Err(Error::Cancelled);
        }
        Ok(())
    }
    pub(crate) fn step(&mut self, n: u64) -> Result<()> {
        self.done += n;
        if self.done < self.total && self.last.elapsed() >= std::time::Duration::from_millis(100) {
            self.call()?;
        }
        Ok(())
    }
}
pub(crate) trait At<T> {
    fn at(self, p: &Path) -> Result<T>;
}
impl<T> At<T> for io::Result<T> {
    fn at(self, p: &Path) -> Result<T> {
        self.map_err(|e| Error::at(p, e))
    }
}

fn valid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
}

/// 依頼の条件を確かめる。
pub fn check(ok: bool) -> Result<()> {
    ok.then_some(()).ok_or(Error::Invalid)
}
/// リンクをたどらずに存在を確かめる。
pub fn safe(path: &Path) -> Result<()> {
    if path.symlink_metadata().at(path)?.is_symlink() {
        return Err(Error::Link(path.into()));
    }
    Ok(())
}
fn directory(p: &Path) -> Result<()> {
    match fs::create_dir(p).at(p) {
        Ok(()) => Ok(()),
        Err(Error::Exists(_)) => {
            safe(p)?;
            if p.is_dir() {
                Ok(())
            } else {
                Err(Error::Place(p.into()))
            }
        }
        // 親のフォルダがない。
        Err(Error::Missing(_)) => Err(Error::Place(p.into())),
        Err(e) => Err(e),
    }
}
fn names(clip: bool) -> &'static str {
    if clip { "clip.json" } else { "info.json" }
}
pub(crate) fn original(ext: &str) -> Result<String> {
    check(matches!(
        ext,
        "txt"
            | "md"
            | "png"
            | "jpg"
            | "jpeg"
            | "webp"
            | "gif"
            | "mov"
            | "pdf"
            | "mp4"
            | "webm"
            | "mp3"
            | "wav"
            | "ogg"
            | "flac"
            | "m4a"
            | "aac"
            | "opus"
            | "avif"
            | "bmp"
    ))?;
    Ok(format!("original.{ext}"))
}

fn metadata(root: &Path, id: &str, clip: bool) -> Result<Value> {
    check(valid(id))?;
    safe(root)?;
    entry_info(&root.join(id), id, clip)
}
pub(crate) fn entry_info(folder: &Path, id: &str, clip: bool) -> Result<Value> {
    Ok(read_entry(folder, id, clip)?.0)
}
fn read_entry(folder: &Path, id: &str, clip: bool) -> Result<(Value, Vec<u8>)> {
    safe(folder)?;
    let path = folder.join(names(clip));
    safe(&path)?;
    let mut bytes = Vec::new();
    if !path.symlink_metadata().at(&path)?.is_file() {
        return Err(Error::Corrupt(path));
    }
    let file = fs::File::open(&path).at(&path)?;
    file.take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .at(&path)?;
    if bytes.len() > LIMIT {
        return Err(Error::TooLarge(path));
    }
    let info: Value = serde_json::from_slice(&bytes).map_err(|_| Error::Corrupt(path.clone()))?;
    if clip && newer(&info) {
        return Err(Error::Newer(path));
    }
    if info["version"] != 1 || info["id"] != id {
        return Err(Error::Corrupt(path));
    }
    frames::validate(&info).map_err(|_| Error::Corrupt(path))?;
    Ok((info, bytes))
}
fn newer(v: &Value) -> bool {
    v["version"].as_u64().is_some_and(|n| n >= 2)
}
fn load(root: &Path, id: &str, clip: bool) -> Result<(Value, Vec<u8>)> {
    read_frame(root, id, clip, 0)
}
fn read_frame(root: &Path, id: &str, clip: bool, index: usize) -> Result<(Value, Vec<u8>)> {
    let (info, f) = stream::open_frame(root, id, clip, index)?;
    let size = if index == 0 {
        &info["size"]
    } else {
        &info["frames"][index]["size"]
    };
    let size = size.as_u64().ok_or(Error::Invalid)?;
    let path = root.join(id);
    const MAX: u64 = 256 * 1024 * 1024;
    if size > MAX {
        return Err(Error::TooLarge(path));
    }
    let mut bytes = vec![];
    f.take(MAX + 1).read_to_end(&mut bytes).at(&path)?;
    if bytes.len() as u64 != size {
        return Err(Error::Corrupt(path));
    }
    Ok((info, bytes))
}
/// 出典を開くための番号。
#[derive(Debug, Clone)]
pub struct Origin {
    pub tool: String,
    pub work: Option<String>,
    pub item: Option<String>,
    pub version: Option<String>,
}
impl Origin {
    fn parse(v: &Value) -> Result<Self> {
        let field = |k: &str| match v.get(k) {
            None => Ok(None),
            Some(Value::String(s)) => Ok(Some(s.clone())),
            _ => Err(Error::Invalid),
        };
        Ok(Self {
            tool: field("tool")?.ok_or(Error::Invalid)?,
            work: field("work")?,
            item: field("item")?,
            version: field("version")?,
        })
    }
    fn put(&self, v: &mut Value) {
        let mut origin = json!({"tool":self.tool});
        for (k, s) in [
            ("work", &self.work),
            ("item", &self.item),
            ("version", &self.version),
        ] {
            if let Some(s) = s {
                origin[k] = json!(s)
            }
        }
        // 資料には、取り込み元を書いた文字列の origin がすでにある。別の名前にする。
        v["cameFrom"] = origin;
    }
}
/// 本文とメモを除いた一件。
#[derive(Debug)]
pub struct Item {
    pub id: String,
    pub title: Option<String>,
    pub tool: Option<String>,
    pub created: Option<Value>,
    pub removed: bool,
    pub structure_clip: bool,
    pub work: Option<String>,
    pub kind: Option<String>,
    pub tags: Vec<String>,
    pub count: usize,
    pub links: Vec<[usize; 2]>,
}
impl Item {
    fn new(id: &str, removed: bool, v: &Value) -> Self {
        let s = &v["snapshot"];
        let nodes = s["nodes"].as_array().map(Vec::as_slice).unwrap_or_default();
        let pos = |id: &Value| {
            nodes
                .iter()
                .take(12)
                .position(|n| n["id"].is_string() && &n["id"] == id)
        };
        let links = s["edges"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|e| Some([pos(&e["from"])?, pos(&e["to"])?]))
            .take(36)
            .collect();
        let string = |x: &Value| x.as_str().map(str::to_owned);
        Self {
            id: id.into(),
            removed,
            title: string(&v["title"]),
            tool: string(&v["tool"]),
            created: v.get("created").cloned(),
            structure_clip: s.is_object(),
            work: string(&s["work"]["title"]),
            kind: string(&s["work"]["kind"]),
            tags: v["tags"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(string)
                .collect(),
            count: nodes.len(),
            links,
        }
    }
    fn json(&self) -> Value {
        let mut v = json!({"id":self.id,"removed":self.removed,"version":1});
        if let Some(title) = &self.title {
            v["title"] = json!(title)
        }
        if let Some(tool) = &self.tool {
            v["tool"] = json!(tool)
        }
        if let Some(created) = &self.created {
            v["created"] = created.clone()
        }
        if self.structure_clip {
            v["structureClip"] = json!(true);
            v["catalog"] = json!({"work":self.work,"kind":self.kind,"tags":self.tags,"count":self.count,"links":self.links})
        }
        v
    }
}
/// 読めなかった番号と理由。
#[derive(Debug)]
pub struct Unreadable {
    pub id: String,
    pub removed: bool,
    pub reason: Error,
}
/// 隠した物を含む棚の一覧。
#[derive(Debug, Default)]
pub struct Listing {
    pub items: Vec<Item>,
    pub unreadable: Vec<Unreadable>,
}
/// 棚の置き場所と書き込むツール。
pub struct Shelf {
    pub(crate) dir: PathBuf,
    pub(crate) tool: String,
}
impl Shelf {
    /// 場所を指定する。初回の追加まで作らない。
    pub fn open(dir: impl AsRef<Path>, tool: &str) -> Result<Self> {
        let p = dir.as_ref();
        if p.as_os_str().is_empty() {
            return Err(Error::Place(p.into()));
        }
        match safe(p) {
            Ok(()) if !p.is_dir() => return Err(Error::Place(p.into())),
            Ok(()) | Err(Error::Missing(_)) => (),
            Err(e) => return Err(e),
        }
        Ok(Self {
            dir: p.into(),
            tool: tool.into(),
        })
    }
    pub(crate) fn entries(&self) -> Result<Vec<(String, bool, PathBuf)>> {
        match safe(&self.dir) {
            Err(Error::Missing(_)) => return Ok(Vec::new()),
            r => r?,
        }
        let mut found = vec![];
        for entry in fs::read_dir(&self.dir).at(&self.dir)? {
            let entry = entry.at(&self.dir)?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            let hidden = name
                .strip_prefix('.')
                .and_then(|n| n.strip_suffix(".removed"));
            let id = hidden.unwrap_or(name);
            if !valid(id) {
                continue;
            }
            found.push((id.to_owned(), hidden.is_some(), entry.path()));
        }
        Ok(found)
    }
    /// 読めない件は理由を添えて分ける。
    pub fn list(&self) -> Result<Listing> {
        let mut out = Listing::default();
        let found = self.entries()?;
        let read = |(id, removed, path): &(String, bool, PathBuf)| {
            let (id, removed) = (id.clone(), *removed);
            match entry_info(path, &id, true) {
                Ok(v) => Ok(Item::new(&id, removed, &v)),
                Err(reason) => Err(Unreadable {
                    id,
                    removed,
                    reason,
                }),
            }
        };
        // 時間のほとんどは一件ごとにファイルを開く待ちなので、並べて読む。
        for result in crate::abreast::abreast(&found, read) {
            match result {
                Ok(item) => out.items.push(item),
                Err(bad) => out.unreadable.push(bad),
            }
        }
        Ok(out)
    }
    /// 一件の情報を開く。
    pub fn info(&self, id: &str) -> Result<Value> {
        metadata(&self.dir, id, true)
    }
    /// 原文をファイルのまま開く。
    pub fn source(&self, id: &str) -> Result<fs::File> {
        Ok(stream::source(&self.dir, id, true)?.1)
    }
    /// 構造と引用した資料をまとめて保存する。
    pub fn snapshot(
        &self,
        root: &Path,
        id: &str,
        item: Value,
        origin: Option<&Origin>,
    ) -> Result<()> {
        self.save(root, id, item, origin, Watch::new(None))
    }
    /// 進み具合を知らせながら、構造と引用した資料を保存する。
    pub fn snapshot_with(
        &self,
        root: &Path,
        id: &str,
        item: Value,
        origin: Option<&Origin>,
        progress: Progress<'_>,
    ) -> Result<()> {
        self.save(root, id, item, origin, Watch::new(Some(progress)))
    }
    fn save(
        &self,
        root: &Path,
        id: &str,
        mut item: Value,
        origin: Option<&Origin>,
        mut watch: Watch<'_>,
    ) -> Result<()> {
        check(valid(id) && item.is_object())?;
        stage::clean(&self.dir);
        public(&item)?;
        check(item.get("frames").is_none())?;
        item["id"] = json!(id);
        item["tool"] = json!(self.tool);
        item["version"] = json!(1);
        if let Some(o) = origin {
            o.put(&mut item)
        }
        let path = self.dir.join(id).join(names(true));
        let files = assets(&item["snapshot"], &path)?;
        let bytes = encode(&item)?;
        if bytes.len() > LIMIT {
            return Err(Error::TooLarge(path));
        }
        stage::publish(&self.dir, id, |temp| {
            use sha2::{Digest, Sha256};
            // 引用ごとに最大8 MiBの情報を抱えず、数えた時と同じ内容か確かめる。
            let mut plans = Vec::new();
            for key in files {
                let seq = frames::Sequence::read(root, key, false)?;
                watch.total += seq.bytes();
                plans.push((key, Sha256::digest(encode(&seq.info)?), seq.missing));
            }
            for (key, mark, missing) in plans {
                let info = metadata(root, key, false)?;
                if Sha256::digest(encode(&info)?) != mark {
                    return Err(Error::Changed(root.join(key)));
                }
                let rows = frames::parse(&info)?;
                let seq = frames::Sequence {
                    info,
                    rows,
                    missing,
                };
                seq.write(
                    &root.join(key),
                    &temp.join("assets"),
                    key,
                    Some((&self.tool, None)),
                    &mut watch,
                    false,
                )?;
            }
            #[cfg(test)]
            tests::interrupt(&self.dir, "assets");
            stage::record(temp, true, &bytes)?;
            #[cfg(test)]
            tests::interrupt(&self.dir, "snapshot");
            watch.call()
        })?;
        stage::keep_local(&self.dir);
        Ok(())
    }
    /// 作品の資料を棚へ写す。
    pub fn add(&self, root: &Path, id: &str, new: &str, origin: Option<&Origin>) -> Result<()> {
        self.put(root, id, new, origin, None)
    }
    /// 進み具合を知らせながら、作品の資料を棚へ写す。
    pub fn add_with(
        &self,
        root: &Path,
        id: &str,
        new: &str,
        origin: Option<&Origin>,
        progress: Progress<'_>,
    ) -> Result<()> {
        self.put(root, id, new, origin, Some(progress))
    }
    fn put(
        &self,
        root: &Path,
        id: &str,
        new: &str,
        origin: Option<&Origin>,
        progress: Option<Progress<'_>>,
    ) -> Result<()> {
        stage::clean(&self.dir);
        let extra = Some((self.tool.as_str(), origin));
        let mut watch = Watch::new(progress);
        stream::copy(root, &self.dir, id, new, extra, &mut watch, true)
    }
    /// 棚の資料を作品へ写す。
    pub fn copy(&self, root: &Path, id: &str, new: &str) -> Result<()> {
        stream::copy(&self.dir, root, id, new, None, &mut Watch::new(None), true)
    }
    /// 進み具合を知らせながら、棚の資料を作品へ写す。
    pub fn copy_with(
        &self,
        root: &Path,
        id: &str,
        new: &str,
        progress: Progress<'_>,
    ) -> Result<()> {
        let mut watch = Watch::new(Some(progress));
        stream::copy(&self.dir, root, id, new, None, &mut watch, true)
    }
    /// 構造が引用した資料を作品へ写す。
    pub fn restore_asset(&self, root: &Path, id: &str, source: &str, new: &str) -> Result<()> {
        self.take(root, id, source, new, None)
    }
    /// 進み具合を知らせながら、構造が引用した資料を作品へ写す。
    pub fn restore_asset_with(
        &self,
        root: &Path,
        id: &str,
        source: &str,
        new: &str,
        progress: Progress<'_>,
    ) -> Result<()> {
        self.take(root, id, source, new, Some(progress))
    }
    fn take(
        &self,
        root: &Path,
        id: &str,
        source: &str,
        new: &str,
        progress: Option<Progress<'_>>,
    ) -> Result<()> {
        let info = self.info(id)?;
        let dir = self.dir.join(id);
        check(assets(&info["snapshot"], &dir.join(names(true)))?.contains(source))?;
        let from = dir.join("assets");
        safe(&from)?;
        let mut watch = Watch::new(progress);
        stream::copy(&from, root, source, new, None, &mut watch, true)
    }
    /// 一件を隠す。
    pub fn hide(&self, id: &str) -> Result<()> {
        self.move_item(id, true)
    }
    /// 隠した一件を戻す。
    pub fn show(&self, id: &str) -> Result<()> {
        self.move_item(id, false)
    }
    fn move_item(&self, id: &str, hide: bool) -> Result<()> {
        let _lock = self.lock(id)?;
        let visible = self.dir.join(id);
        let hidden = self.dir.join(format!(".{id}.removed"));
        let (from, to) = if hide {
            (visible, hidden)
        } else {
            (hidden, visible)
        };
        safe(&from)?;
        stage::rename(&from, &to)
    }
}
pub(crate) fn public(v: &Value) -> Result<()> {
    if v["private"] == true || v["scope"] == "private" {
        Err(Error::Private)
    } else {
        Ok(())
    }
}
fn assets<'a>(s: &'a Value, path: &Path) -> Result<std::collections::BTreeSet<&'a str>> {
    if newer(s) {
        return Err(Error::Newer(path.into()));
    }
    public(s)?;
    public(&s["work"])?;
    check(s["format"] == "theo-structure" && s["version"] == 1)?;
    let nodes = s["nodes"].as_array().ok_or(Error::Invalid)?;
    check(!nodes.is_empty())?;
    if nodes.len() > 10000 {
        return Err(Error::TooLarge(path.into()));
    }
    let mut ids = std::collections::BTreeSet::new();
    for n in nodes {
        public(n)?;
        if let Some(id) = n["citation"]["sourceId"].as_str() {
            check(valid(id))?;
            ids.insert(id);
        }
    }
    Ok(ids)
}
fn encode(v: &Value) -> Result<Vec<u8>> {
    serde_json::to_vec(v).map_err(|_| Error::Invalid)
}

/// 従来の資料転送と棚の一覧を JSON で扱う。
pub fn transfer(
    root: &Path,
    clips: &Path,
    req: Value,
    bytes: Vec<u8>,
    tool: &str,
) -> Result<Vec<u8>> {
    transfer_with(root, clips, req, bytes, tool, &mut |_, _| true)
}

/// `transfer` と同じ。写す操作(snapshot、restoreAsset、copy)だけ、進み具合を知らせる。
pub fn transfer_with(
    root: &Path,
    clips: &Path,
    req: Value,
    bytes: Vec<u8>,
    tool: &str,
    progress: Progress<'_>,
) -> Result<Vec<u8>> {
    let id = req["id"].as_str().unwrap_or_default();
    let new = req["newId"].as_str().unwrap_or_default();
    let clip = req["clip"] == true;
    let from = if clip { clips } else { root };
    let shelf = || Shelf::open(clips, tool);
    let origin = || req.get("cameFrom").map(Origin::parse).transpose();
    match req["op"].as_str() {
        Some("snapshot") => {
            let item = req["item"].clone();
            shelf()?.snapshot_with(root, id, item, origin()?.as_ref(), progress)?
        }
        Some("restoreAsset") => {
            let source = req["source"].as_str().unwrap_or_default();
            shelf()?.restore_asset_with(root, id, source, new, progress)?
        }
        Some("chunk") => stream::chunk(root, &req, &bytes)?,
        Some("finish") => return stream::finish(root, &req),
        Some("cancel") => stream::abort(root, id)?,
        Some("list" | "shelf") => {
            let list = shelf()?.list()?;
            let items = Value::Array(list.items.iter().map(Item::json).collect());
            if req["op"] == "list" {
                return encode(&items);
            }
            let unreadable: Vec<_> = list
                .unreadable
                .iter()
                .map(|u| json!({"id":u.id,"removed":u.removed,"reason":u.reason.reason()}))
                .collect();
            return encode(&json!({"items":items,"unreadable":unreadable}));
        }
        Some("frames") => return encode(&frames::Sequence::read(from, id, clip)?.summary()),
        Some("readFrame") => {
            return Ok(read_frame(from, id, clip, stream::index(&req["index"])?)?.1);
        }
        Some("read") => return Ok(load(from, id, clip)?.1),
        Some("info") => return encode(&metadata(from, id, clip)?),
        Some("inspect") => {
            let (info, mark) = shelf()?.inspect(id)?;
            return encode(&json!({"info":info,"mark":mark}));
        }
        Some("update") => {
            let seen = req["seen"].as_str().ok_or(Error::Invalid)?;
            let mark = shelf()?.update(id, seen, req["info"].clone())?;
            return encode(&json!({"mark":mark}));
        }
        Some("copy") if clip => shelf()?.copy_with(root, id, new, progress)?,
        Some("copy") => shelf()?.add_with(root, id, new, origin()?.as_ref(), progress)?,
        Some("hide") => shelf()?.hide(id)?,
        Some("show") => shelf()?.show(id)?,
        _ => return Err(Error::Invalid),
    }
    Ok(vec![])
}

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::SystemTime,
};
use theocore::shelf::{self, Error, Shelf};
use uuid::Uuid;
#[cfg(test)]
mod tests;
mod wave;

const TOOL: &str = "theorenone";
const WRITE: &str = "書き込めません。保存先を確認してもう一度お試しください";
const FULL: &str = "空きが足りません。空きを増やしてもう一度お試しください";
const BUSY: &str = "使用中です。少し待ってもう一度お試しください";
const MISSING: &str = "見つかりません。一覧を開き直してください";
const NEWER: &str = "新しい版の記録です。新しい版で開いてください";
const LARGE: &str = "記録が大きすぎます。範囲を短くしてください";
const CUT: &str = "音を切り出せません。元の音声と範囲を確認してください";
type Result<T> = std::result::Result<T, &'static str>;
fn reason(e: Error) -> &'static str {
    match e {
        Error::Full(_) => FULL,
        Error::Busy(_) | Error::Changed(_) | Error::Unfinished(_) => BUSY,
        Error::TooLarge(_) => LARGE,
        Error::Missing(_) => MISSING,
        Error::Newer(_) => NEWER,
        _ => WRITE,
    }
}
fn io_reason(e: io::Error) -> &'static str {
    match e.kind() {
        io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded => FULL,
        _ => WRITE,
    }
}
fn valid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}
fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn title(row: &Value) -> String {
    let stamp = |v: &Value| {
        let s = v.as_u64().unwrap_or_default() / 44100;
        format!("{}:{:02}", s / 60, s % 60)
    };
    format!(
        "{} {}〜{}",
        text(&row["name"]),
        stamp(&row["a"]),
        stamp(&row["b"])
    )
}
fn light(row: &Value) -> Value {
    let mut out = json!({});
    for k in [
        "uuid",
        "key",
        "name",
        "a",
        "b",
        "rangeName",
        "impression",
        "bpm",
        "rms",
        "width",
        "profile",
    ] {
        if let Some(v) = row.get(k) {
            out[k] = v.clone()
        }
    }
    out
}
fn restore(info: &Value, mark: &str, brief: bool) -> Result<Value> {
    let t = &info[TOOL];
    let s = &t["source"];
    if info["tool"] != TOOL
        || !s.is_object()
        || !t["record"].is_object()
        || !t["excerpt"].is_object()
    {
        return Err(MISSING);
    }
    let mut row = if brief {
        light(&t["record"])
    } else {
        t["record"].clone()
    };
    row["uuid"] = info["id"].clone();
    row["key"] = s["asset"].clone();
    for k in ["name", "a", "b"] {
        if let Some(v) = s.get(k) {
            row[k] = v.clone()
        }
    }
    if let Some(name) = info["title"]
        .as_str()
        .filter(|n| !n.is_empty() && *n != title(&row))
    {
        row["rangeName"] = json!(name)
    }
    row["mark"] = json!(mark);
    if !brief {
        row["excerpt"] = t["excerpt"].clone()
    }
    Ok(row)
}
fn fit(info: &mut Value) -> Result<Vec<u8>> {
    for field in ["", "estimates", "estimated", "profile"] {
        if !field.is_empty() {
            info[TOOL]["record"]
                .as_object_mut()
                .ok_or(MISSING)?
                .remove(field);
        }
        let bytes = serde_json::to_vec(info).map_err(|_| LARGE)?;
        if bytes.len() <= 8 * 1024 * 1024 {
            return Ok(bytes);
        }
    }
    Err(LARGE)
}

struct State {
    path: PathBuf,
    old: Option<Vec<u8>>,
    value: Value,
}
impl State {
    fn load(root: &Path) -> Result<Self> {
        let path = root.join("moments.json");
        let mut value = json!({"version":1,"moved":[],"kept":{}});
        let mut old = None;
        match fs::read(&path) {
            Ok(bytes) => {
                let v: Value = serde_json::from_slice(&bytes).unwrap_or_default();
                if v["version"].as_u64().is_some_and(|n| n >= 2) {
                    return Err(NEWER);
                }
                if v["version"] == 1 && v["moved"].is_array() && v["kept"].is_object() {
                    value = v;
                    old = Some(bytes)
                } else {
                    fs::rename(
                        &path,
                        root.join(format!("moments-{}.broken", Uuid::new_v4())),
                    )
                    .map_err(io_reason)?;
                }
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(_) => return Err(WRITE),
        }
        Ok(Self { path, old, value })
    }
    fn save(&mut self) -> Result<()> {
        fs::create_dir_all(self.path.parent().ok_or(WRITE)?).map_err(io_reason)?;
        let bytes = serde_json::to_vec(&self.value).map_err(|_| WRITE)?;
        use theocore::history::Error as StateError;
        theocore::history::replace_file(&self.path, self.old.as_deref(), &bytes).map_err(|e| {
            match e {
                StateError::Full(..) => FULL,
                StateError::Busy(..) | StateError::Changed(_) => BUSY,
                _ => WRITE,
            }
        })?;
        self.old = Some(bytes);
        Ok(())
    }
    fn moved(&self, id: &str) -> bool {
        self.value["moved"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == id)
    }
    fn remember(&mut self, id: &str) -> bool {
        if self.moved(id) {
            return false;
        }
        self.value["moved"].as_array_mut().unwrap().push(json!(id));
        true
    }
}
struct Temp(PathBuf);
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct Moments {
    dir: PathBuf,
    root: PathBuf,
}
struct Entry {
    source: Value,
    row: Option<Value>,
    created: String,
    order: u64,
}
type Catalog = HashMap<String, Option<Entry>>;
fn matches_source(row: &Value, s: &Value) -> bool {
    s.is_object() && row["key"] == s["asset"] && row["a"] == s["a"] && row["b"] == s["b"]
}
fn legacy(raw: &str, catalog: &Catalog, state: &Value) -> Vec<Value> {
    let rows: Vec<Value> = serde_json::from_str(raw).unwrap_or_default();
    let mut used = HashSet::new();
    let mut counts = HashMap::new();
    let mut out = Vec::new();
    for mut row in rows {
        let hash = Sha256::digest(serde_json::to_vec(&row).unwrap());
        let n = counts.entry(hash.to_vec()).or_insert(0u64);
        *n += 1;
        if !row.is_object() {
            row = json!({"original":row})
        }
        let mut id = text(&row["uuid"]).to_owned();
        let mut attempt = 0u64;
        while !valid(&id)
            || used.contains(&id.to_ascii_lowercase())
            || catalog
                .get(&id)
                .is_some_and(|e| e.as_ref().is_some_and(|e| !matches_source(&row, &e.source)))
        {
            let digest = Sha256::new()
                .chain_update(&hash[..])
                .chain_update(n.to_le_bytes())
                .chain_update(attempt.to_le_bytes())
                .finalize();
            id = Uuid::from_slice(&digest[..16]).unwrap().to_string();
            attempt += 1;
        }
        used.insert(id.to_ascii_lowercase());
        let kept = &state["kept"][id.as_str()];

        if let Some(name) = kept["rangeName"].as_str() {
            if name.is_empty() {
                row.as_object_mut().unwrap().remove("rangeName");
            } else {
                row["rangeName"] = json!(name)
            }
        }
        row["uuid"] = json!(id);
        out.push(row);
    }
    out
}
impl Moments {
    fn shelf(&self) -> Result<Shelf> {
        Shelf::open(&self.dir, TOOL).map_err(reason)
    }
    fn hidden(&self, id: &str) -> PathBuf {
        self.dir.join(format!(".{id}.removed"))
    }
    fn entry(&self, shelf: &Shelf, id: &str, hidden: bool) -> Option<Entry> {
        let (info, mark) = if hidden {
            let dir = self.hidden(id);
            let path = dir.join("clip.json");
            shelf::safe(&dir).ok()?;
            let meta = path.symlink_metadata().ok()?;
            if !meta.is_file() || meta.len() > 8 * 1024 * 1024 {
                return None;
            }
            let v: Value = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
            if v["version"] != 1 || v["id"] != id {
                return None;
            }
            (v, String::new())
        } else {
            shelf.inspect(id).ok()?
        };
        let ours = info["tool"] == TOOL;
        let row = if ours && !hidden {
            Some(restore(&info, &mark, true).ok()?)
        } else {
            None
        };
        Some(Entry {
            source: if ours {
                info[TOOL]["source"].clone()
            } else {
                Value::Null
            },
            row,
            created: text(&info["created"]).to_owned(),
            order: info[TOOL]["order"].as_u64().unwrap_or(u64::MAX),
        })
    }
    fn catalog(&self) -> Result<Catalog> {
        let shelf = self.shelf()?;
        let mut ids = Vec::new();
        if !self.dir.try_exists().map_err(io_reason)? {
            return Ok(Catalog::new());
        }
        for file in fs::read_dir(&self.dir).map_err(io_reason)? {
            let name = file.map_err(io_reason)?.file_name();
            let Some(name) = name.to_str() else { continue };
            let hidden = name
                .strip_prefix('.')
                .and_then(|v| v.strip_suffix(".removed"));
            let id = hidden.unwrap_or(name);
            if valid(id) {
                ids.push((id.to_owned(), hidden.is_some()))
            }
        }
        std::thread::scope(|scope| {
            let mut jobs = Vec::new();
            for chunk in ids.chunks(ids.len().div_ceil(8).max(1)) {
                let shelf = &shelf;
                jobs.push(scope.spawn(move || {
                    chunk
                        .iter()
                        .map(|(id, h)| (id.clone(), self.entry(shelf, id, *h)))
                        .collect::<Vec<_>>()
                }));
            }
            let mut catalog = Catalog::new();
            for job in jobs {
                catalog.extend(job.join().map_err(|_| WRITE)?)
            }
            Ok(catalog)
        })
    }
    fn clean(&self, now: SystemTime) {
        let Ok(files) = fs::read_dir(&self.root) else {
            return;
        };
        for file in files.flatten() {
            if file
                .file_name()
                .to_str()
                .and_then(|n| n.strip_prefix(".moment-"))
                .is_some_and(valid)
                && let Ok(meta) = file.path().symlink_metadata()
                && meta.is_dir()
                && let Ok(time) = meta.modified()
                && now.duration_since(time).is_ok_and(|t| t.as_secs() >= 86400)
            {
                let _ = fs::remove_dir_all(file.path());
            }
        }
    }
    fn list(&self, raw: &str) -> Value {
        self.clean(SystemTime::now());
        let state = State::load(&self.root);
        let catalog = self.catalog();
        let mut problem = state.as_ref().err().or(catalog.as_ref().err()).copied();
        let offline = catalog.is_err();
        let mut catalog = catalog.unwrap_or_default();
        let mut state = state.ok();
        let mut pending = vec![];
        let mut items = vec![];
        let mut dirty = false;
        let unreadable = catalog.values().filter(|v| v.is_none()).count();
        let rows = legacy(
            raw,
            &catalog,
            state.as_ref().map_or(&Value::Null, |s| &s.value),
        );
        for (i, row) in rows.iter().enumerate() {
            let id = text(&row["uuid"]);
            if state
                .as_ref()
                .is_some_and(|s| s.value["kept"][id]["removed"] == true)
            {
                continue;
            }
            match catalog.get_mut(id) {
                Some(Some(e)) => {
                    if let Some(s) = &mut state {
                        dirty |= s.remember(id)
                    }
                    e.order = i as u64;
                    continue;
                }
                None if !offline && state.as_ref().is_some_and(|s| s.moved(id)) => continue,
                None if problem.is_none() => pending.push(id),
                _ => {}
            }
            items.push((String::new(), i as u64, light(row)));
        }
        if dirty
            && let Some(s) = &mut state
            && let Err(e) = s.save()
        {
            problem = Some(e);
            pending.clear()
        }
        for e in catalog.into_values().flatten() {
            if let Some(row) = e.row {
                items.push((e.created, e.order, row))
            }
        }
        items.sort_by(|(a, i, _), (b, j, _)| b.cmp(a).then(i.cmp(j)));
        let mut result = json!({
            "legacy": rows.iter().map(|r| &r["uuid"]).collect::<Vec<_>>(),
            "items": items.into_iter().map(|(_,_,row)|row).collect::<Vec<_>>(),
            "pending":pending, "unreadable":unreadable
        });
        if let Some(msg) = problem {
            result["problem"] = json!(msg)
        }
        result
    }
    fn prepare(
        &self,
        row: &Value,
        order: Option<usize>,
        created: &Value,
    ) -> Result<(wave::Cut, Value, u64)> {
        let cut = wave::Cut::plan(&self.root, row).ok_or(CUT)?;
        let mut record = row.clone();
        let obj = record.as_object_mut().ok_or(CUT)?;
        for k in ["key", "name", "a", "b", "uuid"] {
            obj.remove(k);
        }
        if row["rangeName"].is_string() {
            obj.remove("rangeName");
        }
        let mut source = json!({"asset":row["key"],"a":row["a"],"b":row["b"]});
        if let Some(name) = row.get("name") {
            source["name"] = name.clone()
        }
        let mut info = json!({"version":1,"id":row["uuid"],"ext":"wav","size":cut.size(),
            "title":row["rangeName"].as_str().filter(|s|!s.is_empty()).map(str::to_owned).unwrap_or_else(||title(row)),
            "theorenone":{"source":source,"excerpt":{"a":row["a"],"b":cut.end},"record":record}});
        if let Some(i) = order {
            info[TOOL]["order"] = json!(i)
        } else {
            // ほかのツールと同じ、画面が作るISO 8601の時刻。
            info["created"] = created.clone()
        }
        // 公開時に Shelf が加える tool も、容量の計算に含める。
        info["tool"] = json!(TOOL);
        let size = fit(&mut info)?.len() as u64;
        info.as_object_mut().ok_or(WRITE)?.remove("tool");
        Ok((cut, info, size))
    }
    fn publish(&self, row: &Value, order: Option<usize>, created: &Value) -> Result<()> {
        let shelf = self.shelf()?;
        let id = text(&row["uuid"]);
        if !valid(id) {
            return Err(MISSING);
        }
        let (cut, info, _) = self.prepare(row, order, created)?;
        let path = self.root.join(format!(".moment-{}", Uuid::new_v4()));
        fs::create_dir(&path).map_err(io_reason)?;
        let temp = Temp(path);
        let folder = temp.0.join(id);
        fs::create_dir(&folder).map_err(io_reason)?;
        cut.write(&folder.join("original.wav")).map_err(io_reason)?;
        let mut file = File::create_new(folder.join("info.json")).map_err(io_reason)?;
        let bytes = serde_json::to_vec(&info).map_err(|_| WRITE)?;
        file.write_all(&bytes)
            .and_then(|_| file.sync_all())
            .map_err(io_reason)?;
        drop(file);
        // 強制終了で残った作業用の音は、既存のファイルを消さず退けて再開する。
        let part = self.dir.join(format!(".{id}.part"));
        if order.is_some()
            && !self.dir.join(id).exists()
            && part.symlink_metadata().is_ok_and(|meta| meta.is_dir())
        {
            // 別のツールが同じ番号で転送している可能性がある。
            let ours = fs::read_dir(&self.root)
                .map_err(io_reason)?
                .flatten()
                .any(|entry| {
                    let prior = entry.path();
                    prior != temp.0
                        && entry
                            .file_name()
                            .to_str()
                            .and_then(|s| s.strip_prefix(".moment-"))
                            .is_some_and(valid)
                        && entry.file_type().is_ok_and(|t| t.is_dir())
                        && prior.join(id).join("info.json").is_file()
                });
            for entry in fs::read_dir(&part).map_err(io_reason)? {
                if !ours {
                    return Err(BUSY);
                }
                let entry = entry.map_err(io_reason)?;
                if !entry.file_type().map_err(io_reason)?.is_file()
                    || !matches!(
                        entry.file_name().to_str(),
                        Some("original.wav" | "clip.json")
                    )
                {
                    return Err(BUSY);
                }
            }
            let old = self.dir.join(format!(
                ".{id}.{}-{}.old",
                std::process::id(),
                Uuid::new_v4().as_u128()
            ));
            fs::rename(part, old).map_err(|_| BUSY)?;
        }
        shelf.add(&temp.0, id, id, None).map_err(reason)
    }
    fn inspect(&self, id: &str, brief: bool) -> Result<Value> {
        let (info, mark) = self.shelf()?.inspect(id).map_err(reason)?;
        restore(&info, &mark, brief)
    }
    fn rename(&self, id: &str, q: &Value) -> Result<Value> {
        let shelf = self.shelf()?;
        for _ in 0..=3 {
            let (mut info, mark) = shelf.inspect(id).map_err(reason)?;
            let row = restore(&info, &mark, true)?;
            let current = text(&row["rangeName"]);
            if q["seen"] != mark && current != text(&q["before"]) {
                return Ok(json!({"conflict":current,"mark":mark}));
            }
            let name = text(&q["name"]);
            info["title"] = if name.is_empty() {
                json!(title(&row))
            } else {
                json!(name)
            };
            fit(&mut info)?;
            match shelf.update(id, &mark, info.clone()) {
                Err(Error::Changed(_)) => continue,
                Ok(next) => return restore(&info, &next, true),
                Err(e) => return Err(reason(e)),
            }
        }
        Err(BUSY)
    }
    fn available(&self) -> Result<u64> {
        self.shelf()?;
        let parent = self.dir.ancestors().find(|p| p.is_dir()).ok_or(WRITE)?;
        wave::free(parent).ok_or(WRITE)
    }
    fn migrate(
        &self,
        state: &mut State,
        rows: &[Value],
        ids: &Value,
        check: bool,
        free: u64,
    ) -> Result<Value> {
        let ids: HashSet<_> = ids
            .as_array()
            .ok_or(MISSING)?
            .iter()
            .filter_map(Value::as_str)
            .collect();
        let mut todo = vec![];
        let mut total = 0u64;
        let mut stuck = vec![];
        let mut moved = vec![];
        for (i, row) in rows.iter().enumerate() {
            let id = text(&row["uuid"]);
            if !ids.contains(id) || state.value["kept"][id]["removed"] == true {
                continue;
            }
            let exists = self.dir.join(id).try_exists().map_err(io_reason)?
                || self.hidden(id).try_exists().map_err(io_reason)?;
            if !exists && !state.moved(id) {
                let Ok((cut, _, size)) = self.prepare(row, Some(i), &Value::Null) else {
                    stuck.push(id);
                    continue;
                };
                total = total.saturating_add(cut.size() + size);
            }
            todo.push((i, row, exists));
        }
        if total > free {
            return Ok(json!({"full":true}));
        }
        let mut full = false;
        if !check {
            for (i, row, exists) in todo {
                let id = text(&row["uuid"]);
                if !state.moved(id) {
                    if exists {
                        if !self
                            .entry(&self.shelf()?, id, self.hidden(id).exists())
                            .is_some_and(|e| matches_source(row, &e.source))
                        {
                            stuck.push(id);
                            continue;
                        }
                    } else if let Err(e) = self.publish(row, Some(i), &Value::Null) {
                        if e == FULL {
                            full = true;
                            break;
                        }
                        stuck.push(id);
                        continue;
                    }
                    state.remember(id);
                    if let Err(e) = state.save() {
                        if e == FULL {
                            full = true;
                            break;
                        }
                        stuck.push(id);
                        continue;
                    }
                }
                moved.push(id);
            }
        }
        Ok(json!({"moved":moved,"stuck":stuck,"full":full}))
    }
    fn run(&self, action: &str, q: &Value) -> Result<Value> {
        let raw = text(&q["raw"]);
        let id = text(&q["id"]);
        if action == "list" {
            return Ok(self.list(raw));
        }
        if action == "keep" {
            let mut row = q["row"].clone();
            if !row.is_object() || !q["created"].is_string() {
                return Err(CUT);
            }
            let new = Uuid::new_v4().to_string();
            row["uuid"] = json!(new);
            self.publish(&row, None, &q["created"])?;
            return self.inspect(&new, true);
        }
        if matches!(action, "rename" | "hide" | "open") {
            if !valid(id) {
                return Err(MISSING);
            }
            if self.dir.join(id).is_dir()
                && let Ok(row) = self.inspect(id, action != "open")
            {
                return match action {
                    "open" => Ok(row),
                    "rename" => self.rename(id, q),
                    _ => self.hide(id),
                };
            }
        }
        if action == "open" {
            let state = State::load(&self.root).ok();
            return legacy(
                raw,
                &self.catalog().unwrap_or_default(),
                state.as_ref().map_or(&Value::Null, |s| &s.value),
            )
            .into_iter()
            .find(|r| r["uuid"] == id)
            .ok_or(MISSING);
        }
        let mut state = State::load(&self.root)?;
        if state.value["kept"][id]["removed"] == true && action == "hide" {
            return Ok(json!({}));
        }
        if matches!(action, "check" | "move") {
            // 一件ずつの移行で、毎回すべての音の情報を読み直さない。
            struct Batch {
                dir: PathBuf,
                raw: String,
                token: String,
                rows: Vec<Value>,
            }
            static CACHE: Mutex<Option<Batch>> = Mutex::new(None);
            let mut cache = CACHE.lock().map_err(|_| BUSY)?;
            let ticket = q["batch"].as_str();
            if let Some(ticket) = ticket {
                if !cache
                    .as_ref()
                    .is_some_and(|b| b.dir == self.dir && b.token == ticket)
                {
                    return Ok(json!({"expired":true}));
                }
            } else if action == "check"
                || !cache
                    .as_ref()
                    .is_some_and(|b| b.dir == self.dir && b.raw == raw)
            {
                *cache = Some(Batch {
                    dir: self.dir.clone(),
                    raw: raw.to_owned(),
                    token: Uuid::new_v4().to_string(),
                    rows: legacy(raw, &self.catalog()?, &state.value),
                });
            }
            let batch = cache.as_mut().ok_or(WRITE)?;
            let rows = &mut batch.rows;
            for row in rows.iter_mut() {
                let id = text(&row["uuid"]);
                if let Some(name) = state.value["kept"][id]["rangeName"].as_str() {
                    row["rangeName"] = json!(name);
                }
            }
            let mut result = self.migrate(
                &mut state,
                rows,
                &q["ids"],
                action == "check",
                self.available()?,
            )?;
            if action == "check" {
                result["batch"] = json!(batch.token)
            }
            return Ok(result);
        }
        if !matches!(action, "rename" | "hide") {
            return Err(MISSING);
        }
        let catalog = match self.catalog() {
            Ok(catalog) => catalog,
            Err(e) if q["seen"].is_string() || state.moved(id) => return Err(e),
            Err(_) => Catalog::new(),
        };
        if catalog.get(id).is_some_and(Option::is_none) {
            return Err(WRITE);
        }
        if catalog.contains_key(id) || state.moved(id) {
            return if action == "hide" {
                self.hide(id)
            } else {
                Err(MISSING)
            };
        }
        let rows = legacy(raw, &catalog, &state.value);
        let Some((i, row)) = rows.iter().enumerate().find(|(_, r)| r["uuid"] == id) else {
            return if action == "hide" {
                Ok(json!({}))
            } else {
                Err(MISSING)
            };
        };
        match self.publish(row, Some(i), &Value::Null) {
            Ok(()) => {
                state.remember(id);
                state.save()?;
                if action == "hide" {
                    self.hide(id)
                } else {
                    self.rename(id, q)
                }
            }
            Err(CUT | LARGE | FULL | WRITE) => {
                let mut result = light(row);
                let kept = &mut state.value["kept"][id];
                if !kept.is_null() && !kept.is_object() {
                    return Err(WRITE);
                }
                if action == "hide" {
                    kept["removed"] = json!(true)
                } else {
                    if text(&q["before"]) != text(&row["rangeName"]) {
                        return Ok(json!({"conflict":text(&row["rangeName"]),"mark":null}));
                    }
                    kept["rangeName"] = q["name"].clone();
                    result["rangeName"] = q["name"].clone();
                }
                state.save()?;
                Ok(result)
            }
            Err(e) => Err(e),
        }
    }
    fn hide(&self, id: &str) -> Result<Value> {
        let shelf = self.shelf()?;
        if self.dir.join(id).try_exists().map_err(io_reason)? {
            self.inspect(id, true)?;
            match shelf.hide(id) {
                Ok(()) | Err(Error::Missing(_)) => {}
                Err(e) => return Err(reason(e)),
            }
        }
        Ok(json!({}))
    }
}

pub(crate) fn locations() -> Result<(PathBuf, PathBuf)> {
    let (root, dir) = match std::env::var_os("THEORENONE_TEST_DIR") {
        Some(dir) => {
            let base = PathBuf::from(dir);
            if !base.is_absolute() {
                return Err(WRITE.into());
            }
            let root = if cfg!(target_os = "macos") {
                base.join("Library/Application Support")
            } else {
                base.clone()
            };
            (root.join("Theorenone"), base.join("Theo Clips"))
        }
        None => (
            crate::library::root().parent().ok_or(WRITE)?.to_owned(),
            shelf::default_dir().unwrap_or_default(),
        ),
    };
    Ok((root, dir))
}

pub fn handle(action: &str, data: &[u8]) -> std::result::Result<Vec<u8>, String> {
    static WRITE_LOCK: Mutex<()> = Mutex::new(());
    let (root, dir) = locations()?;
    let moments = Moments { dir, root };
    let q: Value = serde_json::from_slice(data).map_err(|_| MISSING)?;
    if moments.dir.as_os_str().is_empty() && action != "list" {
        return Err(WRITE.into());
    }
    if action == "audio" {
        let id = text(&q["id"]);
        let (info, file) = shelf::stream::source(&moments.dir, id, true).map_err(reason)?;
        if info["tool"] != TOOL || info["ext"] != "wav" {
            return Err(MISSING.into());
        }
        let mut bytes = vec![];
        file.take(256 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map_err(io_reason)?;
        if bytes.len() > 256 * 1024 * 1024 {
            return Err(LARGE.into());
        }
        return Ok(bytes);
    }
    let _guard = WRITE_LOCK.lock().map_err(|_| BUSY)?;
    serde_json::to_vec(&moments.run(action, &q)?).map_err(|_| WRITE.into())
}

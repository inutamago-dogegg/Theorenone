use super::ORIGIN;
#[cfg(windows)]
use super::registry;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    path::{Path, PathBuf},
    time::SystemTime,
};

const HOST: &str = "com.theo.references";
const MANIFEST: &[u8] = include_bytes!("extension/manifest.json");
const WORKER: &str = include_str!("extension/worker.js");
const FILES: &[(&str, &[u8])] = &[
    ("message.js", include_bytes!("extension/message.js")),
    ("16.png", include_bytes!("extension/16.png")),
    ("32.png", include_bytes!("extension/32.png")),
    ("48.png", include_bytes!("extension/48.png")),
    ("128.png", include_bytes!("extension/128.png")),
];

#[cfg(windows)]
const BROWSERS: [&str; 4] = [
    r"Google\Chrome",
    r"Microsoft\Edge",
    r"BraveSoftware\Brave-Browser",
    "Vivaldi",
];
#[cfg(target_os = "macos")]
const BROWSERS: [&str; 4] = [
    "Google/Chrome",
    "Microsoft Edge",
    "BraveSoftware/Brave-Browser",
    "Vivaldi",
];
#[cfg(not(any(windows, target_os = "macos")))]
const BROWSERS: [&str; 4] = [
    "google-chrome",
    "microsoft-edge",
    "BraveSoftware/Brave-Browser",
    "vivaldi",
];

/// HKCU の下の根（通常 Software）、または各ブラウザーの設定フォルダの親。
pub struct Place {
    pub root: PathBuf,
    pub name: String,
}
impl Place {
    /// 全ツールで共通の受け手を、指定の根の下に登録する。
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            name: HOST.into(),
        }
    }
    fn validate(&self) -> io::Result<()> {
        if self.root.as_os_str().is_empty()
            || self.name.split('.').any(|s| {
                s.is_empty()
                    || !s
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
            })
        {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        Ok(())
    }
    fn locations(&self, index: usize) -> Vec<PathBuf> {
        let path = |browser: &str| self.root.join(browser).join("NativeMessagingHosts");
        #[cfg(windows)]
        {
            // Vivaldi の版によって参照先を特定できないため両方を扱う。
            if index == 3 {
                return vec![
                    path("Chromium").join(&self.name),
                    path(BROWSERS[0]).join(&self.name),
                ];
            }
            vec![path(BROWSERS[index]).join(&self.name)]
        }
        #[cfg(not(windows))]
        {
            let file = |i: usize| path(BROWSERS[i]).join(format!("{}.json", self.name));
            #[cfg(target_os = "macos")]
            if index == 2 {
                return vec![file(2), file(0)];
            }
            vec![file(index)]
        }
    }
}

/// ブラウザーの登録と、書き出した拡張機能の状態。
#[derive(Debug)]
pub struct State {
    pub browser: &'static str,
    pub installed: bool,
    pub registered: bool,
    pub ours: bool,
    pub current: bool,
    pub last_called: Option<SystemTime>,
}

fn installed(path: &Path) -> io::Result<bool> {
    #[cfg(windows)]
    {
        registry::exists(path)
    }
    #[cfg(not(windows))]
    {
        Ok(path.is_dir())
    }
}

fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let old = match fs::read(path) {
        Ok(data) => Some(data),
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    crate::shared::replace_file(path, old.as_deref(), bytes).map_err(io::Error::other)
}

pub(super) fn mark(dir: &Path) -> io::Result<()> {
    write(&dir.join("last-called"), b"1")
}

fn manifest(exe: &Path, place: &Place) -> io::Result<Value> {
    place.validate()?;
    if !exe.is_absolute() || exe.to_str().is_none() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(
        json!({"name":place.name,"description":"Theo 資料の棚","path":exe,
        "type":"stdio","allowed_origins":[ORIGIN]}),
    )
}

/// 拡張機能の中身から決まる版。中身を変えれば必ず変わる。
pub(super) fn version() -> String {
    let mut hash = Sha256::new();
    for bytes in FILES
        .iter()
        .map(|f| f.1)
        .chain([MANIFEST, WORKER.as_bytes()])
    {
        hash.update((bytes.len() as u64).to_le_bytes());
        hash.update(bytes);
    }
    hash.finalize()[..6]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn worker(place: &Place) -> String {
    WORKER
        .replace(HOST, &place.name)
        .replace("theo-version", &version())
}

/// 書き出した中身が今の版か。worker.js は最後に書くので、これだけで分かる。
pub(super) fn exported(dir: &Path) -> bool {
    fs::read_to_string(dir.join("worker.js")).is_ok_and(|js| js.contains(&version()))
}

fn current(dir: &Path, place: &Place) -> bool {
    FILES
        .iter()
        .chain([&("manifest.json", MANIFEST)])
        .all(|(name, bytes)| fs::read(dir.join(name)).is_ok_and(|b| b == *bytes))
        && fs::read_to_string(dir.join("worker.js")).is_ok_and(|js| js == worker(place))
}

fn export(dir: &Path, place: &Place) -> io::Result<()> {
    for (name, bytes) in FILES {
        write(&dir.join(name), bytes)?
    }
    write(&dir.join("manifest.json"), MANIFEST)?;
    write(&dir.join("worker.js"), worker(place).as_bytes())
}

/// dir を拡張機能として読み込める形にし、導入済みのブラウザーに登録する。
pub fn install(exe: &Path, dir: &Path, place: &Place) -> io::Result<()> {
    let host = serde_json::to_vec(&manifest(exe, place)?)?;
    let dir = std::path::absolute(dir)?;
    fs::create_dir_all(&dir)?;
    export(&dir, place)?;
    let file = dir.join(format!("{}.host.json", place.name));
    write(&file, &host)?;
    for (i, browser) in BROWSERS.iter().enumerate() {
        if !installed(&place.root.join(browser))? {
            continue;
        }
        for location in place.locations(i) {
            #[cfg(windows)]
            registry::set(&location, &file)?;
            #[cfg(not(windows))]
            {
                fs::create_dir_all(location.parent().unwrap())?;
                write(&location, &host)?;
            }
        }
    }
    Ok(())
}

/// ツールの起動時に呼ぶ。前に入れた物だけを、今の版と今の exe の場所に合わせる。
/// 入れていない時、外した後、ほかのツールの登録には触らない。直した時に true。
pub fn refresh(exe: &Path, dir: &Path, place: &Place) -> io::Result<bool> {
    let ours = manifest(exe, place)?;
    let dir = std::path::absolute(dir)?;
    let file = dir.join(format!("{}.host.json", place.name));
    let Ok(old) = fs::read(&file) else {
        return Ok(false);
    };
    let mut mine = Vec::new();
    for i in 0..BROWSERS.len() {
        for location in place.locations(i) {
            #[cfg(windows)]
            let same = registry::get(&location)?.is_some_and(|p| p == file);
            #[cfg(not(windows))]
            let same = fs::read(&location).is_ok_and(|b| b == old);
            if same && !mine.contains(&location) {
                mine.push(location);
            }
        }
    }
    if mine.is_empty() {
        return Ok(false);
    }
    let files = !current(&dir, place);
    if files {
        export(&dir, place)?;
    }
    let host = serde_json::from_slice::<Value>(&old).ok().as_ref() != Some(&ours);
    if host {
        let host = serde_json::to_vec(&ours)?;
        // 途中で止まっても次の起動で見分けられるよう、手元の控えは最後に書く。
        #[cfg(not(windows))]
        for location in &mine {
            write(location, &host)?;
        }
        write(&file, &host)?;
    }
    Ok(files || host)
}

fn registration(location: &Path) -> io::Result<Option<Value>> {
    #[cfg(windows)]
    let Some(path) = registry::get(location)? else {
        return Ok(None);
    };
    #[cfg(not(windows))]
    let path = location;
    #[cfg(windows)]
    if !path.is_absolute()
        || !matches!(path.components().next(),Some(std::path::Component::Prefix(p)) if matches!(p.kind(),std::path::Prefix::Disk(_) | std::path::Prefix::VerbatimDisk(_)))
    {
        return Ok(Some(Value::Null));
    }
    if !path.is_file() {
        return Ok(cfg!(windows).then_some(Value::Null));
    }
    Ok(Some(
        serde_json::from_slice(&fs::read(path)?).unwrap_or(Value::Null),
    ))
}

/// 自分を指す既知の登録だけを外す。拡張機能のファイルは残す。
pub fn remove(exe: &Path, place: &Place) -> io::Result<()> {
    let ours = manifest(exe, place)?;
    for i in 0..BROWSERS.len() {
        for location in place.locations(i) {
            if registration(&location)?.as_ref() != Some(&ours) {
                continue;
            }
            #[cfg(windows)]
            registry::clear(&location)?;
            #[cfg(not(windows))]
            fs::remove_file(location)?;
        }
    }
    Ok(())
}

/// ブラウザーごとの登録と、共通の拡張機能の版・最終呼び出しを調べる。
pub fn state(exe: &Path, dir: &Path, place: &Place) -> io::Result<Vec<State>> {
    let ours = manifest(exe, place)?;
    let current = current(dir, place);
    let last_called = fs::metadata(dir.join("last-called"))
        .and_then(|m| m.modified())
        .ok();
    let mut states = Vec::new();
    for (i, browser) in ["Chrome", "Edge", "Brave", "Vivaldi"]
        .into_iter()
        .enumerate()
    {
        let installed = installed(&place.root.join(BROWSERS[i]))?;
        let mut registered = false;
        let mut matches = true;
        let mut locations = place.locations(i);
        if !installed {
            locations.truncate(1);
        }
        for location in locations {
            if let Some(value) = registration(&location)? {
                registered = true;
                matches &= value == ours;
            }
        }
        states.push(State {
            browser,
            installed,
            registered,
            ours: registered && matches,
            current,
            last_called,
        });
    }
    Ok(states)
}

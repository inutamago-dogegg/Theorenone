#![allow(dead_code)] // 曲を開く・保存する処理につないだら外す。

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{
    collections::HashSet,
    fs,
    io::{self, ErrorKind, Write},
    path::{Component, Path, PathBuf},
};
use uuid::Uuid;

#[derive(Default, Serialize, Deserialize)]
struct Index {
    songs: Vec<Song>,
    #[serde(flatten)]
    extra: Map<String, Value>,
}

#[derive(Serialize, Deserialize)]
struct Song {
    id: String,
    path: PathBuf,
    hash: String,
    len: u64,
    original: Option<String>,
    // 上書き前の曲も最後の場所ごと残す。以後の照合には使わない。
    replaced_by: Option<String>,
    #[serde(flatten)]
    extra: Map<String, Value>,
}

pub fn unsaved() -> String {
    Uuid::new_v4().simple().to_string()
}

pub(crate) fn valid(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn fingerprint(bytes: &[u8]) -> String {
    // FNV-1a 64
    let hash = bytes.iter().fold(0xcbf29ce484222325_u64, |h, &b| {
        (h ^ u64::from(b)).wrapping_mul(0x100000001b3)
    });
    format!("{hash:016x}")
}

fn normalize(path: &Path) -> io::Result<PathBuf> {
    let mut out = PathBuf::new();
    for part in std::path::absolute(path)?.components() {
        match part {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            _ => out.push(part),
        }
    }
    Ok(out)
}

fn key(path: &Path) -> PathBuf {
    #[cfg(windows)]
    if let Some(s) = path.to_str() {
        return PathBuf::from(s.to_lowercase());
    }
    path.to_owned()
}

fn missing(path: &Path) -> bool {
    // 親まで見えない場合は、ドライブが外れただけかもしれない。
    matches!(fs::symlink_metadata(path), Err(e) if e.kind() == ErrorKind::NotFound)
        && path.parent().is_some_and(Path::is_dir)
}

fn read(path: &Path) -> io::Result<Option<Vec<u8>>> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == ErrorKind::NotFound && missing(path) => Ok(None),
        Err(e) => Err(e),
    }
}

// OSの鍵なので、途中で落ちても残らず、次の起動で書ける。
fn lock(root: &Path) -> io::Result<fs::File> {
    let file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join("songs.lock"))?;
    for _ in 0..20 {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(fs::TryLockError::WouldBlock) => {
                std::thread::sleep(std::time::Duration::from_millis(25));
            }
            Err(fs::TryLockError::Error(e)) => return Err(e),
        }
    }
    Err(io::Error::new(
        ErrorKind::WouldBlock,
        "曲の控えをほかで書いています",
    ))
}

fn update(
    root: &Path,
    change: impl FnOnce(&mut Vec<Song>) -> io::Result<String>,
) -> io::Result<String> {
    update_index(root, |index| change(&mut index.songs))
}

fn update_index(
    root: &Path,
    change: impl FnOnce(&mut Index) -> io::Result<String>,
) -> io::Result<String> {
    fs::create_dir_all(root)?;
    let _lock = lock(root)?;
    let path = root.join("songs.json");
    // 鍵を持っている間だけ書く。前に途中で止まった分は上書きしてよい。
    let tmp = root.join("songs.json.tmp");
    let result = (|| {
        let old = read(&path)?;
        let mut index: Index = match &old {
            Some(bytes) => serde_json::from_slice(bytes)?,
            None => Index::default(),
        };
        let mut ids = HashSet::new();
        let mut paths = HashSet::new();
        for song in &index.songs {
            if !valid(&song.id)
                || !ids.insert(song.id.clone())
                || !song.path.is_absolute()
                || song.hash.len() != 16
                || !song.hash.bytes().all(|b| b.is_ascii_hexdigit())
                || (song.replaced_by.is_none() && !paths.insert(key(&normalize(&song.path)?)))
            {
                return Err(io::Error::new(ErrorKind::InvalidData, "曲の控えが不正です"));
            }
        }
        for song in &index.songs {
            for link in [&song.original, &song.replaced_by].into_iter().flatten() {
                if !ids.contains(link) || link == &song.id {
                    return Err(io::Error::new(ErrorKind::InvalidData, "曲の参照が不正です"));
                }
            }
        }
        let id = change(&mut index)?;
        let mut file = fs::File::create(&tmp)?;
        file.write_all(&serde_json::to_vec(&index)?)?;
        file.sync_all()?;
        drop(file);
        if read(&path)? != old {
            return Err(io::Error::other("曲の控えがほかで変更されました"));
        }
        fs::rename(&tmp, &path)?;
        Ok(id)
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

pub fn draft(root: &Path, key: &str) -> io::Result<String> {
    if root.is_dir()
        && let Some(data) = read(&root.join("songs.json"))?
    {
        let index: Index = serde_json::from_slice(&data)?;
        if let Some(id) = index
            .extra
            .get("drafts")
            .and_then(|d| d.get(key))
            .and_then(Value::as_str)
            && valid(id)
        {
            return Ok(id.to_owned());
        }
    }
    update_index(root, |index| {
        let drafts = index
            .extra
            .entry("drafts")
            .or_insert_with(|| Value::Object(Map::new()));
        let drafts = drafts
            .as_object_mut()
            .ok_or_else(|| io::Error::other("下書きの控えが不正です"))?;
        let id = drafts
            .entry(key)
            .or_insert_with(|| Value::String(unsaved()));
        id.as_str()
            .filter(|s| valid(s))
            .map(str::to_owned)
            .ok_or_else(|| io::Error::other("下書きの番号が不正です"))
    })
}

pub fn originals(root: &Path, id: &str) -> io::Result<Vec<String>> {
    let mut chain = vec![id.to_owned()];
    if let Some(data) = read(&root.join("songs.json"))? {
        let index: Index = serde_json::from_slice(&data)?;
        while let Some(parent) = index
            .songs
            .iter()
            .find(|s| Some(&s.id) == chain.last())
            .and_then(|s| s.original.as_ref())
        {
            if !valid(parent) || chain.contains(parent) {
                return Err(io::Error::other("元の曲の番号が不正です"));
            }
            chain.push(parent.clone());
        }
    }
    Ok(chain)
}

pub fn at_path(root: &Path, path: &Path) -> io::Result<Option<String>> {
    fs::create_dir_all(root)?;
    let Some(data) = read(&root.join("songs.json"))? else {
        return Ok(None);
    };
    let index: Index = serde_json::from_slice(&data)?;
    let target = key(&normalize(path)?);
    Ok(index
        .songs
        .into_iter()
        .find(|s| s.replaced_by.is_none() && key(&s.path) == target)
        .map(|s| s.id))
}

pub fn open(root: &Path, path: &Path, bytes: &[u8]) -> io::Result<String> {
    identify(root, None, path, bytes)
}

pub fn saved(root: &Path, current: &str, path: &Path, bytes: &[u8]) -> io::Result<String> {
    if !valid(current) {
        return Err(io::Error::new(
            ErrorKind::InvalidInput,
            "曲の番号が不正です",
        ));
    }
    identify(root, Some(current), path, bytes)
}

fn identify(root: &Path, current: Option<&str>, path: &Path, bytes: &[u8]) -> io::Result<String> {
    let path = normalize(path)?;
    let target = key(&path);
    let hash = fingerprint(bytes);
    let len = bytes.len() as u64;
    update(root, |songs| {
        let owner = songs
            .iter()
            .position(|s| s.replaced_by.is_none() && key(&s.path) == target);
        let mut original = None;
        let mut id = unsaved();
        if let Some(source) = current {
            if let Some(i) = owner
                && songs[i].id == source
            {
                songs[i].hash = hash;
                songs[i].len = len;
                return Ok(source.to_owned());
            }
            if songs.iter().any(|s| s.id == source) {
                original = Some(source.to_owned());
            } else {
                id = source.to_owned();
            }
            if let Some(i) = owner {
                songs[i].replaced_by = Some(id.clone());
            }
        } else if let Some(i) = owner {
            return Ok(songs[i].id.clone());
        } else {
            let mut candidates = songs
                .iter_mut()
                .filter(|s| s.replaced_by.is_none() && s.hash == hash && s.len == len);
            if let Some(song) = candidates.next()
                && candidates.next().is_none()
            {
                if missing(&song.path) {
                    song.path = path;
                    return Ok(song.id.clone());
                }
                original = Some(song.id.clone());
            }
        }
        songs.push(Song {
            id: id.clone(),
            path,
            hash,
            len,
            original,
            replaced_by: None,
            extra: Map::new(),
        });
        Ok(id)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Temp(PathBuf);

    impl Temp {
        fn new() -> Self {
            let path = std::env::temp_dir().join(unsaved());
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn root(&self) -> PathBuf {
            self.0.join("history")
        }

        fn index(&self) -> PathBuf {
            self.root().join("songs.json")
        }

        fn data(&self) -> Value {
            serde_json::from_slice(&fs::read(self.index()).unwrap()).unwrap()
        }
    }

    impl Drop for Temp {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    #[test]
    fn first_save_and_same_path_update() {
        let t = Temp::new();
        let id = unsaved();
        assert!(Uuid::parse_str(&id).is_ok() && valid(&id));
        let a = t.0.join("曲.theo");
        assert_eq!(saved(&t.root(), &id, &a, b"old").unwrap(), id);
        assert_eq!(
            saved(&t.root(), &id, &t.0.join("sub/../曲.theo"), b"new").unwrap(),
            id
        );
        assert_eq!(open(&t.root(), &a, b"external").unwrap(), id);
        assert_eq!(open(&t.root(), &t.0.join("移動"), b"new").unwrap(), id);
        assert_eq!(t.data()["songs"][0]["path"], json!(t.0.join("移動")));
        assert_eq!(fs::read_dir(&t.0).unwrap().count(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn windows_spelling() {
        let t = Temp::new();
        let a = t.0.join("曲.THEO");
        let b = t.0.join("曲.theo").to_str().unwrap().replace('\\', "/");
        assert_eq!(
            open(&t.root(), &a, b"a").unwrap(),
            open(&t.root(), Path::new(&b), b"b").unwrap()
        );
    }

    #[test]
    fn copy_and_ambiguous_match() {
        let t = Temp::new();
        let a = t.0.join("a");
        fs::write(&a, b"song").unwrap();
        let id = open(&t.root(), &a, b"song").unwrap();
        let copy = open(&t.root(), &t.0.join("b"), b"song").unwrap();
        assert_ne!(copy, id);
        assert_eq!(t.data()["songs"][1]["original"], id);
        assert_eq!(fs::read(&a).unwrap(), b"song");
        fs::remove_file(a).unwrap();
        let third = open(&t.root(), &t.0.join("c"), b"song").unwrap();
        assert!(third != id && third != copy);
        assert!(t.data()["songs"][2]["original"].is_null());
    }

    #[test]
    fn offline_parent_keeps_old_path() {
        let t = Temp::new();
        let a = t.0.join("offline/a");
        let id = open(&t.root(), &a, b"x").unwrap();
        assert_ne!(open(&t.root(), &t.0.join("b"), b"x").unwrap(), id);
        assert_eq!(t.data()["songs"][1]["original"], id);
        assert_eq!(open(&t.root(), &a, b"changed").unwrap(), id);
    }

    #[test]
    fn save_as_preserves_both_histories() {
        let t = Temp::new();
        let a = t.0.join("a");
        let b = t.0.join("b");
        let id = open(&t.root(), &a, b"a").unwrap();
        let old = open(&t.root(), &b, b"b").unwrap();
        let new = saved(&t.root(), &id, &b, b"c").unwrap();
        assert!(new != id && new != old);
        assert_eq!(open(&t.root(), &a, b"a").unwrap(), id);
        assert_eq!(open(&t.root(), &b, b"c").unwrap(), new);
        let data = t.data();
        assert_eq!(data["songs"][1]["id"], old);
        assert_eq!(data["songs"][1]["replaced_by"], new);
        assert_eq!(data["songs"][2]["original"], id);
        let other = saved(&t.root(), &new, &t.0.join("d"), b"d").unwrap();
        assert_ne!(other, new);
        assert_eq!(t.data()["songs"][3]["original"], new);
    }

    #[test]
    fn stable_hash_length_and_unknown_fields() {
        let t = Temp::new();
        assert_eq!(fingerprint(b"hello"), "a430d84680aabd0b");
        let id = open(&t.root(), &t.0.join("a"), b"hello").unwrap();
        let mut data = t.data();
        assert!(!data.to_string().contains("hello"));
        data["future"] = json!([1, 2]);
        data["songs"][0]["future"] = json!({"x":true});
        data["songs"][0]["len"] = json!(6);
        fs::write(t.index(), data.to_string()).unwrap();
        assert_ne!(open(&t.root(), &t.0.join("b"), b"hello").unwrap(), id);
        assert_eq!(t.data()["future"], data["future"]);
        assert_eq!(t.data()["songs"][0], data["songs"][0]);
    }

    #[test]
    fn broken_or_unreadable_index_is_never_reset() {
        let t = Temp::new();
        fs::create_dir(t.root()).unwrap();
        for bad in ["{", "{}", r#"{"songs":[{}]}"#] {
            fs::write(t.index(), bad).unwrap();
            assert!(open(&t.root(), &t.0.join("a"), b"a").is_err());
            assert_eq!(fs::read_to_string(t.index()).unwrap(), bad);
        }
        fs::remove_file(t.index()).unwrap();
        fs::create_dir(t.index()).unwrap();
        assert!(open(&t.root(), &t.0.join("a"), b"a").is_err());
        assert!(t.index().is_dir());
    }

    #[test]
    fn competing_writer_and_interruption_keep_previous_index() {
        let t = Temp::new();
        let a = t.0.join("a");
        let id = open(&t.root(), &a, b"a").unwrap();
        let old = fs::read(t.index()).unwrap();
        let tmp = t.root().join("songs.json.tmp");
        fs::write(&tmp, b"partial").unwrap();
        assert_eq!(fs::read(t.index()).unwrap(), old);
        // 途中で止まった跡があっても、次の保存は通る。
        assert_eq!(saved(&t.root(), &id, &a, b"b").unwrap(), id);
        assert!(!tmp.exists());
        fs::write(&a, b"b").unwrap();
        update(&t.root(), |_| {
            assert!(open(&t.root(), &t.0.join("b"), b"b").is_err());
            Ok(id.clone())
        })
        .unwrap();
        open(&t.root(), &t.0.join("b"), b"b").unwrap();
        assert_eq!(t.data()["songs"].as_array().unwrap().len(), 2);
    }

    // 自分自身を二つ起動し、別々のプロセスから同じ控えへ書く。
    #[test]
    fn two_windows_writing_together_keep_every_song() {
        const ROOT: &str = "THEORENONE_TEST_SONG_ROOT";
        const NAME: &str = "THEORENONE_TEST_SONG_WINDOW";
        if let (Some(root), Ok(name)) = (std::env::var_os(ROOT), std::env::var(NAME)) {
            let root = PathBuf::from(root);
            for i in 0..20 {
                let file = format!("{name}{i}");
                let path = root.join(&file);
                // 混み合って待ちきれないときは、アプリと同じく後でもう一度書く。
                while let Err(e) = open(&root, &path, file.as_bytes()) {
                    assert_eq!(e.kind(), ErrorKind::WouldBlock, "{e}");
                }
                std::thread::sleep(std::time::Duration::from_millis(2));
            }
            return;
        }
        let t = Temp::new();
        let windows = ["a", "b"].map(|name| {
            std::process::Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "song_number::tests::two_windows_writing_together_keep_every_song",
                ])
                .env(ROOT, t.root())
                .env(NAME, name)
                .spawn()
                .unwrap()
        });
        for mut window in windows {
            assert!(window.wait().unwrap().success());
        }
        let data = t.data();
        let songs = data["songs"].as_array().unwrap();
        assert_eq!(songs.len(), 40);
        let ids: HashSet<_> = songs.iter().map(|s| s["id"].as_str().unwrap()).collect();
        assert_eq!(ids.len(), 40);
        let paths: HashSet<_> = songs.iter().map(|s| s["path"].as_str().unwrap()).collect();
        assert_eq!(paths.len(), 40);
    }

    #[test]
    fn external_change_before_replace_wins() {
        let t = Temp::new();
        let result = update(&t.root(), |_| {
            fs::write(t.index(), b"external")?;
            Ok(unsaved())
        });
        assert!(result.is_err());
        assert_eq!(fs::read(t.index()).unwrap(), b"external");
    }
}

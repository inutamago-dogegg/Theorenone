//! 途中保存を、ディスクへの書き終わりを待たずに受け取る。
//!
//! 受け取った下書きは、まず二つの控えの古い方へ書く。アプリが急に落ちても残る。
//! そのあと裏で draft.json へ確実に書く。控えは、書いた時の draft.json か、
//! その時に書いている途中だった下書きから続く物だけを使う。
use super::*;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, time::Duration};

#[derive(Default)]
struct Flow {
    running: bool,
    writing: Option<String>,
    failed: bool,
}
static FLOWS: Mutex<Option<HashMap<PathBuf, Flow>>> = Mutex::new(None);
fn flow<T>(path: &Path, f: impl FnOnce(&mut Flow) -> T) -> T {
    let mut flows = FLOWS.lock().unwrap_or_else(|e| e.into_inner());
    f(flows.get_or_insert_default().entry(path.to_owned()).or_default())
}

fn sum(bytes: &[u8]) -> String {
    Sha256::digest(bytes)[..16].iter().map(|b| format!("{b:02x}")).collect()
}
fn mark(disk: Option<&[u8]>) -> String {
    disk.map_or_else(|| "none".into(), sum)
}
fn version(bytes: &[u8]) -> u64 {
    #[derive(serde::Deserialize)]
    struct Head {
        #[serde(default)]
        version: u64,
    }
    serde_json::from_slice::<Head>(bytes).map_or(0, |h| h.version)
}
fn slots(path: &Path) -> [PathBuf; 2] {
    ["next1", "next2"].map(|e| path.with_extension(e))
}
fn slot(path: &Path, disk: &str) -> Option<(u64, Vec<u8>)> {
    let mut bytes = fs::read(path).ok()?;
    let end = bytes.iter().position(|b| *b == b'\n')?;
    let head = std::str::from_utf8(&bytes[..end]).ok()?.to_owned();
    let &[version, base, writing, own] = head.split(' ').collect::<Vec<_>>().as_slice() else {
        return None;
    };
    bytes.drain(..=end);
    (base == disk || writing == disk).then_some(())?;
    (sum(&bytes) == own).then_some((version.parse().ok()?, bytes))
}
/// draft.json より新しい控え。
pub(super) fn newer(path: &Path, disk: Option<&[u8]>) -> Option<Vec<u8>> {
    newest(path, disk).map(|(_, bytes)| bytes)
}
fn newest(path: &Path, disk: Option<&[u8]>) -> Option<(usize, Vec<u8>)> {
    let files = slots(path);
    if !files.iter().any(|p| p.exists()) {
        return None;
    }
    let base = mark(disk);
    let saved = disk.map_or(0, version);
    files
        .iter()
        .enumerate()
        .filter_map(|(i, p)| slot(p, &base).map(|(v, bytes)| (v, i, bytes)))
        .filter(|(v, ..)| *v > saved)
        .max_by_key(|(v, ..)| *v)
        .map(|(_, i, bytes)| (i, bytes))
}

/// 控えへ書く。書けない時と、裏での保存に失敗した後は false を返し、呼んだ側が確実に書く。
pub(super) fn keep(path: &Path, bytes: &[u8], disk: Option<&[u8]>) -> bool {
    if flow(path, |f| std::mem::take(&mut f.failed)) {
        return false;
    }
    let used = newest(path, disk).map_or(1, |(i, _)| i);
    let writing = flow(path, |f| f.writing.clone()).unwrap_or_else(|| "-".into());
    let mut data = format!("{} {} {writing} {}\n", version(bytes), mark(disk), sum(bytes)).into_bytes();
    data.extend_from_slice(bytes);
    if fs::write(&slots(path)[1 - used], data).is_err() {
        return false;
    }
    if !flow(path, |f| std::mem::replace(&mut f.running, true)) {
        let path = path.to_owned();
        std::thread::spawn(move || settle(&path));
    }
    true
}
fn settle(path: &Path) {
    loop {
        // 続けて弾いた分は、まとめて一度だけ書く。
        std::thread::sleep(Duration::from_millis(250));
        let _order = SETTLE.lock().unwrap_or_else(|e| e.into_inner());
        let (disk, next) = {
            let _writer = WRITER.lock().unwrap_or_else(|e| e.into_inner());
            let found = read(path).map(|disk| (newer(path, disk.as_deref()), disk));
            let Ok((Some(next), disk)) = found else {
                return flow(path, |f| (f.running, f.failed) = (false, found.is_err()));
            };
            flow(path, |f| f.writing = Some(sum(&next)));
            (disk, next)
        };
        let saved = replace_known(path, &next, disk.as_deref());
        let _writer = WRITER.lock().unwrap_or_else(|e| e.into_inner());
        flow(path, |f| f.writing = None);
        if saved.is_err() {
            return flow(path, |f| (f.running, f.failed) = (false, true));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn temp() -> PathBuf {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        dir.join("draft.json")
    }
    fn text(version: u64, score: &str) -> Vec<u8> {
        format!(r#"{{"base":{},"version":{version},"score":"{score}"}}"#, version - 1).into_bytes()
    }
    fn opened(path: &Path) -> String {
        let v: Value = serde_json::from_slice(&draft(path, b"").unwrap()).unwrap();
        v["score"].as_str().unwrap().into()
    }
    fn wait(path: &Path, bytes: &[u8]) {
        let start = std::time::Instant::now();
        while fs::read(path).ok().as_deref() != Some(bytes) {
            assert!(start.elapsed() < Duration::from_secs(20));
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn edits_do_not_wait_for_a_slow_disk() {
        let p = temp();
        draft(&p, &text(1, "a")).unwrap();
        // 裏の書き込みが終わらない間も、受け取った下書きは残り、次の編集も続く。
        let busy = SETTLE.lock().unwrap_or_else(|e| e.into_inner());
        for (n, score) in [(2, "b"), (3, "c"), (4, "d")] {
            assert!(draft_soon(&p, &text(n, score)).unwrap().is_empty());
            assert_eq!(opened(&p), score);
        }
        assert_eq!(draft_soon(&p, &text(3, "stale")).unwrap(), b"conflict");
        assert_eq!(fs::read(&p).unwrap(), text(1, "a"));
        // 書きかけで落ちた控えがあっても、その一つ前から続けられる。
        let last = slots(&p).into_iter().find(|s| slot(s, &mark(Some(&text(1, "a")))).unwrap().0 == 4);
        let whole = fs::read(last.as_ref().unwrap()).unwrap();
        fs::write(last.as_ref().unwrap(), &whole[..whole.len() - 3]).unwrap();
        assert_eq!(opened(&p), "c");
        fs::write(last.unwrap(), whole).unwrap();
        drop(busy);
        wait(&p, &text(4, "d"));
        assert_eq!(opened(&p), "d");
        // 確実に書いた後の編集と、控えのどちらからも続けられる。
        draft(&p, &text(5, "e")).unwrap();
        assert_eq!(opened(&p), "e");
    }

    #[test]
    fn a_copy_from_another_draft_is_not_used() {
        let p = temp();
        draft(&p, &text(1, "a")).unwrap();
        let busy = SETTLE.lock().unwrap_or_else(|e| e.into_inner());
        draft_soon(&p, &text(2, "b")).unwrap();
        // 古い版のアプリが、控えを知らずに別の続きを書いた。
        fs::write(&p, text(1, "other")).unwrap();
        assert_eq!(opened(&p), "other");
        drop(busy);
    }

    #[test]
    fn edits_made_while_writing_are_kept() {
        let p = temp();
        draft(&p, &text(1, "a")).unwrap();
        let busy = SETTLE.lock().unwrap_or_else(|e| e.into_inner());
        draft_soon(&p, &text(2, "b")).unwrap();
        flow(&p, |f| f.writing = Some(sum(&text(2, "b"))));
        draft_soon(&p, &text(3, "c")).unwrap();
        draft_soon(&p, &text(4, "d")).unwrap();
        // 二つ目まで書けた所でアプリが落ちても、最後の編集が残る。
        fs::write(&p, text(2, "b")).unwrap();
        assert_eq!(opened(&p), "d");
        flow(&p, |f| f.writing = None);
        drop(busy);
    }

    #[test]
    fn many_quick_edits_never_go_back() {
        let p = temp();
        draft(&p, &text(1, "a")).unwrap();
        let stop = std::sync::atomic::AtomicBool::new(false);
        std::thread::scope(|scope| {
            // 裏の書き込みが、新しい内容を古い内容で上書きしない。
            let watch = scope.spawn(|| {
                let mut seen = 1;
                while !stop.load(std::sync::atomic::Ordering::Relaxed) {
                    let now = version(&read(&p).unwrap().unwrap());
                    assert!(now >= seen, "{now} after {seen}");
                    seen = now;
                    std::thread::sleep(Duration::from_millis(3));
                }
                seen
            });
            for n in 2..200 {
                draft_soon(&p, &text(n, &n.to_string())).unwrap();
                // ここでアプリが落ちても、受け取った最後の編集から続けられる。
                assert_eq!(opened(&p), n.to_string());
                std::thread::sleep(Duration::from_millis(n % 11));
            }
            wait(&p, &text(199, "199"));
            stop.store(true, std::sync::atomic::Ordering::Relaxed);
            assert!(watch.join().unwrap() > 1);
        });
    }

    #[test]
    fn a_failed_write_is_told_on_the_next_edit() {
        let p = temp();
        draft(&p, &text(1, "a")).unwrap();
        let tmp = p.with_file_name(format!(".theorenone-{:?}-{}.tmp", std::process::id(), id(p.as_path())));
        fs::write(&tmp, b"partial").unwrap();
        draft_soon(&p, &text(2, "b")).unwrap();
        let start = std::time::Instant::now();
        while !flow(&p, |f| f.failed) {
            assert!(start.elapsed() < Duration::from_secs(20));
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(draft_soon(&p, &text(3, "c")).is_err());
        assert_eq!(opened(&p), "b");
        fs::remove_file(tmp).unwrap();
        draft_soon(&p, &text(3, "c")).unwrap();
        assert_eq!(opened(&p), "c");
        wait(&p, &text(3, "c"));
    }
}

use super::*;
/// 一度に受け取る最大バイト数。
pub const PART: usize = 2 * 1024 * 1024;
/// 原文一件の最大バイト数。
pub const MAX: u64 = 64 * 1024 * 1024 * 1024;
/// 情報と、長さを確かめた原文を開く。
pub fn source(root: &Path, id: &str, clip: bool) -> Result<(Value, fs::File)> {
    let info = metadata(root, id, clip)?;
    let dir = root.join(id);
    let name = original(info["ext"].as_str().unwrap_or_default())
        .map_err(|_| Error::Corrupt(dir.join(names(clip))))?;
    let path = dir.join(name);
    safe(&path)?;
    if !path.is_file() {
        return Err(Error::Corrupt(path));
    }
    let f = fs::File::open(&path).at(&path)?;
    let meta = f.metadata().at(&path)?;
    if meta.len() > MAX {
        return Err(Error::TooLarge(path));
    }
    if !meta.is_file() || info["size"] != meta.len() {
        return Err(Error::Corrupt(path));
    }
    Ok((info, f))
}
fn stage(root: &Path, id: &str) -> Result<PathBuf> {
    check(valid(id))?;
    safe(root)?;
    let temp = root.join(format!(".{id}.part"));
    safe(&temp)?;
    Ok(temp)
}
fn equal(a: &Path, mut b: fs::File) -> io::Result<bool> {
    let mut a = fs::File::open(a)?;
    let (mut x, mut y) = (vec![0; 128 * 1024], vec![0; 128 * 1024]);
    loop {
        let n = a.read(&mut x)?;
        if n == 0 {
            return Ok(true);
        }
        b.read_exact(&mut y[..n])?;
        if x[..n] != y[..n] {
            return Ok(false);
        }
    }
}
/// 指定した位置から作品の資料に追記する。
pub fn chunk(root: &Path, req: &Value, bytes: &[u8]) -> Result<()> {
    let id = req["id"].as_str().unwrap_or_default();
    let size = req["info"]["size"].as_u64().unwrap_or_default();
    let offset = req["offset"].as_u64().unwrap_or(u64::MAX);
    check(valid(id) && req["info"]["id"] == id && req["info"]["version"] == 1)?;
    if size > MAX || bytes.len() > PART {
        return Err(Error::TooLarge(root.join(id)));
    }
    check(!bytes.is_empty() && offset <= size && bytes.len() as u64 <= size - offset)?;
    let name = original(req["info"]["ext"].as_str().unwrap_or_default())?;
    let temp = if offset == 0 {
        stage::begin(root, id)?
    } else {
        stage(root, id)?
    };
    let path = temp.join(name);
    let result = (|| {
        let mut f = if offset == 0 {
            fs::File::create_new(&path)
        } else {
            safe(&path)?;
            fs::OpenOptions::new().append(true).open(&path)
        }
        .at(&path)?;
        check(f.metadata().at(&path)?.len() == offset)?;
        f.write_all(bytes).at(&path)
    })();
    if result.is_err() && offset == 0 {
        let _ = fs::remove_dir_all(temp);
    }
    result
}
/// 指定した作品資料の分割転送を取り消す。
pub fn abort(root: &Path, id: &str) -> Result<()> {
    let temp = stage(root, id)?;
    fs::remove_dir_all(&temp).at(&temp)
}
/// 同一の資料を照合してから作品への転送を確定する。
pub fn finish(root: &Path, req: &Value) -> Result<Vec<u8>> {
    let info = &req["info"];
    let id = req["id"].as_str().unwrap_or_default();
    let temp = stage(root, id)?;
    let file = temp.join(original(info["ext"].as_str().unwrap_or_default())?);
    safe(&file)?;
    let f = fs::OpenOptions::new().write(true).open(&file).at(&file)?;
    let size = f.metadata().at(&file)?.len();
    if size > MAX {
        return Err(Error::TooLarge(file));
    }
    check(info["id"] == id && info["version"] == 1 && info["size"] == size && size > 0)?;
    f.sync_all().at(&file)?;
    drop(f);
    for candidate in req["existing"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        if let Ok((old, other)) = source(root, candidate, false)
            && old["size"] == size
            && old["url"] == info["url"]
            && equal(&file, other).at(&file)?
        {
            abort(root, id)?;
            return encode(&json!({"duplicate":candidate}));
        }
    }
    #[cfg(test)]
    tests::interrupt(root, "original");
    let data = encode(info)?;
    if data.len() >= 65536 {
        return Err(Error::TooLarge(temp.join(names(false))));
    }
    stage::record(&temp, false, &data)?;
    #[cfg(test)]
    tests::interrupt(root, "info");
    stage::rename(&temp, &root.join(id))?;
    #[cfg(test)]
    tests::interrupt(root, "published");
    Ok(b"{}".to_vec())
}
/// 大きな動画も短い時間で写せるように、まとめて読み書きする。
fn pour(
    src: &mut fs::File,
    dest: &mut fs::File,
    path: &Path,
    watch: &mut Watch<'_>,
) -> Result<u64> {
    let mut block = vec![0; 1024 * 1024];
    let mut total = 0;
    loop {
        let n = match src.read(&mut block) {
            Ok(0) => return Ok(total),
            Ok(n) => n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(Error::at(path, e)),
        };
        dest.write_all(&block[..n]).at(path)?;
        total += n as u64;
        watch.step(n as u64)?;
    }
}
pub(super) fn copy(
    from: &Path,
    to: &Path,
    id: &str,
    new: &str,
    extra: Option<(&str, Option<&Origin>)>,
    watch: &mut Watch<'_>,
    alone: bool,
) -> Result<()> {
    check(valid(new))?;
    let clip = extra.is_none();
    let (mut info, mut src) = source(from, id, clip)?;
    info["id"] = json!(new);
    if let Some((tool, origin)) = extra {
        public(&info)?;
        info["tool"] = json!(tool);
        if let Some(o) = origin {
            o.put(&mut info)
        }
    }
    let data = encode(&info)?;
    if data.len() > if clip { 65536 } else { LIMIT } {
        return Err(Error::TooLarge(to.join(new).join(names(!clip))));
    }
    if alone {
        watch.total = info["size"].as_u64().unwrap_or_default();
    }
    stage::publish(to, new, |temp| {
        let path = temp.join(original(info["ext"].as_str().unwrap_or_default())?);
        let mut dest = fs::File::create_new(&path).at(&path)?;
        #[cfg(test)]
        let first = {
            let n = io::copy(&mut Read::by_ref(&mut src).take(1), &mut dest).at(&path)?;
            if let Some(dir) = to.parent().and_then(Path::parent) {
                tests::interrupt(dir, "copying");
            }
            n
        };
        #[cfg(not(test))]
        let first = 0;
        watch.done += first;
        if info["size"] != first + pour(&mut src, &mut dest, &path, watch)? {
            return Err(Error::Corrupt(path));
        }
        dest.sync_all().at(&path)?;
        drop(dest);
        #[cfg(test)]
        tests::interrupt(to, "original");
        stage::record(temp, !clip, &data)?;
        #[cfg(test)]
        tests::interrupt(to, "info");
        if alone { watch.call() } else { Ok(()) }
    })?;
    if !clip {
        stage::keep_local(to);
    }
    Ok(())
}

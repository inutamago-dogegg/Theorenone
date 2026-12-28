use super::*;
/// 一度に受け取る最大バイト数。
pub const PART: usize = 2 * 1024 * 1024;
/// 原文一件の最大バイト数。
pub const MAX: u64 = 64 * 1024 * 1024 * 1024;
use super::frames::{Sequence, parse};

/// 総枚数と欠けた枚の番号（0から）を返す。clip が真なら棚を読む。
pub fn frames(root: &Path, id: &str, clip: bool) -> Result<(usize, Vec<usize>)> {
    let seq = Sequence::read(root, id, clip)?;
    Ok((seq.rows.len(), seq.missing))
}

/// 指定した一枚を開く。先頭は0。clip が真なら棚を読む。
pub fn frame(root: &Path, id: &str, clip: bool, index: usize) -> Result<fs::File> {
    Ok(open_frame(root, id, clip, index)?.1)
}

/// 情報と、長さを確かめた原文を開く。
pub fn source(root: &Path, id: &str, clip: bool) -> Result<(Value, fs::File)> {
    open_frame(root, id, clip, 0)
}

pub(super) fn open_frame(
    root: &Path,
    id: &str,
    clip: bool,
    index: usize,
) -> Result<(Value, fs::File)> {
    let info = metadata(root, id, clip)?;
    let dir = root.join(id);
    let rows = parse(&info).map_err(|_| Error::Corrupt(dir.join(names(clip))))?;
    let row = rows.get(index).ok_or(Error::Invalid)?;
    if index != 0 {
        rows[0].open(&dir, 0)?;
    }
    Ok((info, row.open(&dir, index)?))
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
    let index = match req.get("frame") {
        None => 0,
        Some(v) => index(v)?,
    };
    let offset = req["offset"].as_u64().ok_or(Error::Invalid)?;
    check(valid(id) && req["info"]["id"] == id && req["info"]["version"] == 1)?;
    let rows = parse(&req["info"])?;
    let row = rows.get(index).ok_or(Error::Invalid)?;
    if row.size > MAX || bytes.len() > PART {
        return Err(Error::TooLarge(root.join(id)));
    }
    check(!bytes.is_empty() && offset <= row.size && bytes.len() as u64 <= row.size - offset)?;
    let start = offset == 0 && index == 0;
    let temp = if start {
        stage::begin(root, id)?
    } else {
        stage(root, id)?
    };
    if index != 0 {
        directory(&temp.join("frames"))?;
    }
    let path = temp.join(&row.name);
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
    if result.is_err() && start {
        let _ = fs::remove_dir_all(temp);
    }
    result
}
/// 指定した作品資料の分割転送を取り消す。
pub fn abort(root: &Path, id: &str) -> Result<()> {
    let temp = stage(root, id)?;
    fs::remove_dir_all(&temp).at(&temp)
}

pub(super) fn index(value: &Value) -> Result<usize> {
    value
        .as_u64()
        .and_then(|n| n.try_into().ok())
        .ok_or(Error::Invalid)
}

fn exact(dir: &Path, expected: std::collections::HashSet<&str>) -> Result<()> {
    let mut left = expected;
    for entry in fs::read_dir(dir).at(dir)? {
        let entry = entry.at(dir)?;
        safe(&entry.path())?;
        check(left.remove(entry.file_name().to_str().ok_or(Error::Invalid)?))?;
    }
    check(left.is_empty())
}

fn duplicate(
    root: &Path,
    candidate: &str,
    temp: &Path,
    rows: &[frames::Frame],
    info: &Value,
) -> Result<bool> {
    let Ok(old) = metadata(root, candidate, false) else {
        return Ok(false);
    };
    if old["url"] != info["url"] {
        return Ok(false);
    }
    let Ok(other) = parse(&old) else {
        return Ok(false);
    };
    if rows.len() != other.len() {
        return Ok(false);
    }
    for (i, (a, b)) in rows.iter().zip(other).enumerate() {
        if a.size != b.size {
            return Ok(false);
        }
        let Ok(file) = b.open(&root.join(candidate), i) else {
            return Ok(false);
        };
        let path = temp.join(&a.name);
        if !equal(&path, file).at(&path)? {
            return Ok(false);
        }
    }
    Ok(true)
}

/// 同一の資料を照合してから作品への転送を確定する。
pub fn finish(root: &Path, req: &Value) -> Result<Vec<u8>> {
    let info = &req["info"];
    let id = req["id"].as_str().unwrap_or_default();
    check(info["id"] == id && info["version"] == 1)?;
    let rows = parse(info)?;
    let temp = stage(root, id)?;
    let data = encode(info)?;
    if data.len() > LIMIT {
        return Err(Error::TooLarge(temp.join(names(false))));
    }
    let mut top = std::collections::HashSet::from([rows[0].name.as_str()]);
    if rows.len() > 1 {
        top.insert("frames");
    }
    exact(&temp, top)?;
    if rows.len() > 1 {
        exact(
            &temp.join("frames"),
            rows[1..]
                .iter()
                .map(|r| &r.name["frames/".len()..])
                .collect(),
        )?;
    }
    for row in &rows {
        let path = temp.join(&row.name);
        let meta = path.symlink_metadata().at(&path)?;
        if meta.len() > MAX {
            return Err(Error::TooLarge(path));
        }
        check(meta.is_file() && meta.len() == row.size && row.size > 0)?;
        let file = fs::OpenOptions::new().write(true).open(&path).at(&path)?;
        file.sync_all().at(&path)?;
    }
    sync_frames(&temp)?;
    for candidate in req["existing"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
    {
        if duplicate(root, candidate, &temp, &rows, info)? {
            abort(root, id)?;
            return encode(&json!({"duplicate":candidate}));
        }
    }
    #[cfg(test)]
    tests::interrupt(root, "original");
    let result = stage::record(&temp, false, &data).and_then(|()| {
        #[cfg(test)]
        tests::interrupt(root, "info");
        stage::rename(&temp, &root.join(id))
    });
    if result.is_err() {
        // 届いた分は残し、もう一度確定できる形に戻す。
        let _ = fs::remove_file(temp.join(names(false)));
    }
    result?;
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
    block: &mut [u8],
) -> Result<u64> {
    let mut total = 0;
    loop {
        let n = match src.read(block) {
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
    let seq = Sequence::read(from, id, clip)?;
    seq.write(&from.join(id), to, new, extra, watch, alone)
}

fn sync_frames(temp: &Path) -> Result<()> {
    let dir = temp.join("frames");
    if dir.is_dir() {
        safe(&dir)?;
        #[cfg(unix)]
        crate::sync::directory(&dir).at(&dir)?;
    }
    Ok(())
}

impl Sequence {
    pub(super) fn write(
        mut self,
        from: &Path,
        to: &Path,
        new: &str,
        extra: Option<(&str, Option<&Origin>)>,
        watch: &mut Watch<'_>,
        alone: bool,
    ) -> Result<()> {
        let clip = extra.is_none();
        let info = &mut self.info;
        info["id"] = json!(new);
        if let Some((tool, origin)) = extra {
            public(info)?;
            info["tool"] = json!(tool);
            if let Some(o) = origin {
                o.put(info)
            }
        }
        let data = encode(info)?;
        if data.len() > LIMIT {
            return Err(Error::TooLarge(to.join(new).join(names(!clip))));
        }
        if alone {
            watch.total = self.bytes();
        }
        stage::publish(to, new, |temp| {
            let mut block = vec![0; 1024 * 1024];
            if self.present().nth(1).is_some() {
                directory(&temp.join("frames"))?;
            }
            for (i, row) in self.present() {
                safe(from)?;
                let mut src = row.open(from, i)?;
                let path = temp.join(&row.name);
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
                if row.size != first + pour(&mut src, &mut dest, &path, watch, &mut block)? {
                    return Err(Error::Corrupt(path));
                }
                dest.sync_all().at(&path)?;
                drop(dest);
                #[cfg(test)]
                if i == 1 {
                    tests::interrupt(to, "frame");
                }
            }
            sync_frames(temp)?;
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
}

use super::*;
use std::collections::HashSet;

#[derive(PartialEq, Eq, PartialOrd, Ord)]
pub(super) struct Frame {
    pub name: String,
    pub size: u64,
}

pub(super) fn parse(info: &Value) -> Result<Vec<Frame>> {
    let ext = info["ext"].as_str().ok_or(Error::Invalid)?;
    let first = original(ext)?;
    let size = info["size"].as_u64().ok_or(Error::Invalid)?;
    let Some(rows) = info.get("frames") else {
        return Ok(vec![Frame { name: first, size }]);
    };
    let rows = rows.as_array().ok_or(Error::Invalid)?;
    check((1..=10_000).contains(&rows.len()))?;
    let mut seen = HashSet::new();
    let mut total = 0;
    let mut frames = Vec::with_capacity(rows.len());
    for (index, row) in rows.iter().enumerate() {
        let name = row["name"].as_str().ok_or(Error::Invalid)?;
        let len = row["size"].as_u64().ok_or(Error::Invalid)?;
        check(len > 0 && len <= stream::MAX - total)?;
        total += len;
        if index == 0 {
            check(name == first && len == size)?;
        } else {
            let (digits, suffix) = name
                .strip_prefix("frames/")
                .and_then(|s| s.split_once('.'))
                .ok_or(Error::Invalid)?;
            check(
                digits.len() == 6
                    && digits.bytes().all(|b| b.is_ascii_digit())
                    && suffix == ext
                    && seen.insert(name),
            )?;
        }
        if let Some(duration) = row.get("duration") {
            check(duration.as_f64().is_some_and(|n| n > 0.0))?;
        }
        frames.push(Frame {
            name: name.into(),
            size: len,
        });
    }
    Ok(frames)
}

pub(super) fn validate(info: &Value) -> Result<()> {
    if info.get("frames").is_some() {
        parse(info)?;
    }
    Ok(())
}

impl Frame {
    /// 開かずに、あることと大きさだけを確かめる。
    fn find(&self, dir: &Path, index: usize) -> Result<PathBuf> {
        let path = dir.join(&self.name);
        let absent = || {
            if index == 0 {
                Error::Corrupt(path.clone())
            } else {
                Error::Missing(path.clone())
            }
        };
        if index != 0 {
            safe(&dir.join("frames"))?;
        }
        match safe(&path) {
            Err(Error::Missing(_)) => return Err(absent()),
            result => result?,
        }
        let meta = path.symlink_metadata().at(&path)?;
        if !meta.is_file() {
            return Err(Error::Corrupt(path));
        }
        if meta.len() != self.size {
            return Err(absent());
        }
        if self.size > stream::MAX {
            return Err(Error::TooLarge(path));
        }
        Ok(path)
    }

    pub(super) fn open(&self, dir: &Path, index: usize) -> Result<fs::File> {
        let path = self.find(dir, index)?;
        let file = fs::File::open(&path).at(&path)?;
        if file.metadata().at(&path)?.len() != self.size {
            return Err(Error::Corrupt(path));
        }
        Ok(file)
    }
}

pub(super) struct Sequence {
    pub info: Value,
    pub rows: Vec<Frame>,
    pub missing: Vec<usize>,
}

impl Sequence {
    pub(super) fn read(root: &Path, id: &str, clip: bool) -> Result<Self> {
        let dir = root.join(id);
        let info = metadata(root, id, clip)?;
        let rows = parse(&info).map_err(|_| Error::Corrupt(dir.join(names(clip))))?;
        let mut missing = Vec::new();
        for (i, row) in rows.iter().enumerate() {
            match row.find(&dir, i) {
                Err(Error::Missing(_)) if i > 0 => missing.push(i),
                other => {
                    other?;
                }
            }
        }
        Ok(Self {
            info,
            rows,
            missing,
        })
    }

    pub(super) fn present(&self) -> impl Iterator<Item = (usize, &Frame)> {
        self.rows
            .iter()
            .enumerate()
            .filter(|(i, _)| self.missing.binary_search(i).is_err())
    }

    pub(super) fn bytes(&self) -> u64 {
        self.present().map(|(_, row)| row.size).sum()
    }

    pub(super) fn summary(&self) -> Value {
        let items: Vec<_> = self
            .rows
            .iter()
            .enumerate()
            .map(|(i, row)| {
                let mut item = json!({"size":row.size});
                if let Some(duration) = self.info["frames"][i].get("duration") {
                    item["duration"] = duration.clone();
                }
                item
            })
            .collect();
        json!({"total":items.len(),"missing":self.missing,"items":items})
    }
}

impl Shelf {
    /// 棚の総枚数と欠けた枚の番号（0から）を返す。
    pub fn frames(&self, id: &str) -> Result<(usize, Vec<usize>)> {
        stream::frames(&self.dir, id, true)
    }

    /// 棚の指定した一枚を開く。先頭は0。
    pub fn frame(&self, id: &str, index: usize) -> Result<fs::File> {
        stream::frame(&self.dir, id, true, index)
    }
}

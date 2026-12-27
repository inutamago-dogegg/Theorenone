use super::*;

fn valid(hash: &str) -> bool {
    hash.len() == 64
        && hash
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

pub(super) fn read(dir: &Path) -> Result<Files> {
    let path = dir.join("imports");
    if local(&path)?.is_none() {
        return Ok(Files::new());
    }
    let keys: Files = decode(&path, "imports")?;
    if keys.iter().any(|(k, id)| !valid(k) || serial(id).is_none()) {
        return Err(Error::Corrupt(path.display().to_string()));
    }
    Ok(keys)
}

pub(super) fn write(dir: &Path, keys: &Files) -> Result<()> {
    put(dir, "imports", &encode("imports", keys))
}

// 公開後に止まった時点も、間引く前に必ず印を残す。
pub(super) fn recover(history: &History, known: Result<Files>, points: &[Point]) -> Result<Files> {
    let (mut keys, warning) = match known {
        Ok(keys) => (keys, None),
        Err(e @ Error::Corrupt(_)) => (Files::new(), Some(e)),
        Err(e) => return Err(e),
    };
    let count = keys.len();
    for p in points {
        if let Some(request) = &p.request
            && let Some(hash) = request["id"]
                .as_str()
                .and_then(|s| s.strip_prefix("import:"))
            && valid(hash)
            && !keys.contains_key(hash)
        {
            keys.insert(hash.into(), p.id.clone());
        }
    }
    if keys.len() != count || warning.is_some() {
        write(&history.0.dir, &keys)?;
    }
    if let Some(e) = warning {
        history.0.verification.warn("imports", e);
    }
    Ok(keys)
}

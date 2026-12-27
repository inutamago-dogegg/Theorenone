use super::*;

fn reason(issue: MoveIssue, restoring: bool) -> io::Error {
    use MoveIssue::*;
    io::Error::other(match issue {
        TooBig(_) => "曲が大きすぎて、ごみ箱へ送れません。一覧から消すだけなら「一覧から外す」を選んでください",
        Unavailable(_) => {
            "ここではごみ箱を使えません。一覧だけから消すには「一覧から外す」を選んでください"
        }
        TooLong(_) => "名前が長すぎて送れません。ファイルかフォルダーの名前を短くしてください",
        Denied(_) => {
            "ほかのソフトが使っているか、書き込めない場所です。曲を開いているソフトを閉じてください"
        }
        Other(e) if matches!(e.raw_os_error(), Some(32 | 33 | -2147024864 | -2147024863)) => {
            "ほかのソフトが使っているか、書き込めない場所です。曲を開いているソフトを閉じてください"
        }
        Occupied => "同じ名前のファイルがあります。名前を変えてから戻してください",
        _ if restoring => "曲を戻せません。パソコンのごみ箱を確認してください",
        _ => "ごみ箱へ送れません。曲の場所を確認してください",
    })
}

impl Bin for SystemBin {
    type Ticket = Ticket;
    const AVAILABLE: bool = true;
    fn send(&self, path: &Path) -> io::Result<Option<Ticket>> {
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            // Release the exclusive probe before the shell opens the file.
            fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(path)
                .map_err(|e| reason(e.into(), false))?;
        }
        let job = MoveJob::start(path.to_owned());
        loop {
            if let Some(result) = job.wait(std::time::Duration::from_secs(1)) {
                return result.map_err(|e| reason(e, false));
            }
        }
    }
    fn restore(&self, ticket: &Ticket) -> io::Result<()> {
        ticket.restore(&[]).map_err(|e| reason(e, true))
    }
}

// One of the four request workers may wait for the shell. Keep the request
// inside takes::admit so shutdown also waits for the index update.
static MOVING: Mutex<Option<PathBuf>> = Mutex::new(None);
struct Reservation<'a>(&'a Mutex<Option<PathBuf>>);
impl Drop for Reservation<'_> {
    fn drop(&mut self) {
        *self.0.lock().unwrap() = None;
    }
}

pub(in crate::songs) fn available(path: &Path) -> io::Result<()> {
    if MOVING.lock().unwrap().as_deref() == Some(path) {
        return Err(io::Error::other("この曲を移動しています"));
    }
    Ok(())
}

pub(in crate::songs) fn move_song(action: &str, meta: &Value, index: &Path) -> io::Result<Vec<u8>> {
    let result =
        run(&SystemBin, &SESSION, &REMOVED, &MOVING, action, meta, index).map_err(|e| {
            if e.raw_os_error().is_some() || e.kind() != io::ErrorKind::Other {
                io::Error::other("曲の場所と一覧を確認してください")
            } else {
                e
            }
        })?;
    Ok(serde_json::to_vec(&result)?)
}

pub(super) fn run<B: Bin>(
    bin: &B,
    session: &Mutex<Vec<PathBuf>>,
    removed: &Mutex<Vec<Removed<B::Ticket>>>,
    moving: &Mutex<Option<PathBuf>>,
    action: &str,
    meta: &Value,
    index: &Path,
) -> io::Result<Value> {
    let key = meta["id"]
        .as_str()
        .filter(|_| meta.get("path").is_none())
        .ok_or_else(|| io::Error::other("曲を選び直してください"))?;
    let restore = action == "restore";
    let (path, at, receipt, _reservation) = {
        let session = session.lock().unwrap();
        let mut busy = moving.lock().unwrap();
        if busy.is_some() {
            return Err(io::Error::other(
                "ほかの曲の移動が終わってからお試しください",
            ));
        }
        let (path, at, receipt) = if restore {
            let entries = removed.lock().unwrap();
            let r = entries
                .iter()
                .find(|r| r.token == key)
                .ok_or_else(|| io::Error::other("一覧を開き直してください"))?;
            (r.path.clone(), r.position, r.ticket.clone())
        } else {
            if meta["active"] == key || meta["shared"] == key {
                return Err(io::Error::other(
                    "開いている曲です。別の曲を開いてから、ごみ箱へ送ってください",
                ));
            }
            let (_, list) = snapshot(index, &session)?;
            let path = known(&list, key)?;
            extension(&path)?;
            let at = list.iter().position(|p| p == &path).unwrap();
            (path, at, None)
        };
        *busy = Some(path.clone());
        (path, at, receipt, Reservation(moving))
    };

    let ticket = if restore {
        if let Some(t) = &receipt {
            bin.restore(t)?;
        }
        None
    } else {
        let file = path
            .symlink_metadata()
            .map_err(|e| reason(e.into(), false))?;
        if !file.is_file() {
            return Err(io::Error::other("曲が見つかりません"));
        }
        let ticket = bin.send(&path)?;
        if ticket.is_none()
            && !matches!(path.symlink_metadata(), Err(e) if e.kind() == io::ErrorKind::NotFound)
        {
            return Err(io::Error::other(
                "移動できたか分かりません。元の場所とごみ箱を確認してください",
            ));
        }
        ticket.map(Arc::new)
    };

    let mut session = session.lock().unwrap();
    let mut entries = removed.lock().unwrap();
    let mut position = at;
    let mut result = if restore {
        if let Some(i) = entries.iter().position(|r| r.token == key) {
            position = entries[i].position.saturating_sub(i);
            if entries[i].ticket.take().is_some() {
                entries[i].restored = true;
            }
        }
        json!({"focus":id(&path)})
    } else {
        json!({})
    };
    let update = (|| -> io::Result<()> {
        let _lock = lock(index)?;
        let (old, mut list) = snapshot(index, &session)?;
        if restore {
            if !list.contains(&path) {
                list.insert(position.min(list.len()), path.clone());
            }
        } else if let Some(i) = list.iter().position(|p| p == &path) {
            position = i;
            if matches!(path.symlink_metadata(), Err(e) if e.kind() == io::ErrorKind::NotFound) {
                list.retain(|p| p != &path);
            }
        }
        replace(
            index,
            &serde_json::to_vec(&list)?,
            old.as_deref().map(id).as_deref(),
        )?;
        session.clear();
        Ok(())
    })();
    if restore {
        update.map_err(|_| {
            io::Error::other("一覧を更新できません。もう一度「戻す」を押してください")
        })?;
        entries.retain(|r| r.token != key);
    } else if ticket.is_some() {
        result = remember(&mut entries, position, path, ticket);
        if update.is_err() {
            result["message"] =
                json!("ごみ箱へ送りました。一覧が古いままなので、「最近の曲」を開き直してください");
        }
    } else {
        result["message"] = json!("移動しました。元に戻すにはパソコンのごみ箱を開いてください");
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn messages() {
        use MoveIssue::*;
        let error = || io::Error::other("private");
        for (issue, expected) in [
            (TooBig(error()), "大きすぎ"),
            (Unavailable(error()), "ここでは"),
            (TooLong(error()), "長すぎ"),
            (Denied(error()), "書き込めない場所"),
            (Other(error()), "送れません"),
            (Occupied, "同じ名前"),
        ] {
            let message = reason(issue, false).to_string();
            assert!(message.contains(expected) && !message.contains("private"));
        }
    }
}

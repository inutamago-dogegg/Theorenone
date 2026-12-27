use super::*;
use theocore::state::{RequestStatus, State};

pub(crate) struct Numbered {
    pub id: String,
    pub body: String,
    pub time: Option<u64>,
}

fn invalid() -> io::Error {
    io::Error::other("操作の記録を確認できません。曲を確認してください")
}

// Keep the validated, escaped State suffix. Ordinary edits only compare bytes.
static CACHE: Mutex<Option<(Vec<u8>, String)>> = Mutex::new(None);

pub(super) fn split(bytes: &[u8]) -> io::Result<(Value, Option<String>)> {
    if let Some((suffix, text)) = CACHE.lock().map_err(|_| invalid())?.as_ref() {
        if let Some(prefix) = bytes.strip_suffix(suffix.as_slice()) {
            let mut plain = prefix.to_vec();
            plain.push(b'}');
            let draft: Value = serde_json::from_slice(&plain)?;
            if draft.get("controlState").is_some() {
                return Err(invalid());
            }
            return Ok((draft, Some(text.clone())));
        }
    }
    let mut draft: Value = serde_json::from_slice(bytes)?;
    let recorded = draft
        .as_object_mut()
        .ok_or_else(invalid)?
        .remove("controlState");
    let text = match recorded {
        None => None,
        Some(Value::String(text)) => {
            State::parse(&text).map_err(|_| invalid())?;
            Some(text)
        }
        _ => return Err(invalid()),
    };
    Ok((draft, text))
}

pub(super) fn join(next: &[u8], text: String) -> Vec<u8> {
    let mut bytes = next.trim_ascii_end().to_vec();
    bytes.pop();
    let mut cache = CACHE.lock().unwrap();
    if cache.as_ref().is_none_or(|(_, old)| old != &text) {
        let suffix = format!(",\"controlState\":{}}}", json!(text)).into_bytes();
        *cache = Some((suffix, text));
    }
    bytes.extend_from_slice(&cache.as_ref().unwrap().0);
    bytes
}

fn path() -> PathBuf {
    crate::library::root().parent().unwrap().join("draft.json")
}

fn previous(state: &State, n: &Numbered) -> io::Result<Option<String>> {
    state
        .previous(&n.id, &n.body)
        .map(|v| v.map(|r| r.result))
        .map_err(|_| io::Error::other("同じ操作番号で内容が違います"))
}

pub(crate) fn lookup(n: &Numbered, status: bool) -> io::Result<Option<Value>> {
    query(&path(), n, status)
}

fn query(path: &Path, n: &Numbered, status: bool) -> io::Result<Option<Value>> {
    let (_, text) = split(&super::draft(path, b"")?)?;
    let state = text
        .map(|s| State::parse(&s))
        .transpose()
        .map_err(|_| invalid())?;
    if !status {
        return match state {
            None => Ok(None),
            Some(s) => previous(&s, n)?
                .map(|v| serde_json::from_str(&v).map_err(|_| invalid()))
                .transpose(),
        };
    }
    Ok(Some(
        match State::request_status(Ok(state), |_| false, &n.id, n.time).map_err(|_| invalid())? {
            RequestStatus::Confirmed(c) => json!({"status":"applied","stamp":c.stamp,
            "result":serde_json::from_str::<Value>(&c.result)?}),
            RequestStatus::NotConfirmed => json!({"status":"not_applied"}),
            RequestStatus::Unknown => json!({"status":"unknown"}),
        },
    ))
}

pub(super) fn confirm(
    text: Option<String>,
    n: &Numbered,
    result: &Value,
) -> io::Result<Result<String, String>> {
    let state = match text.as_deref() {
        Some(s) => State::parse(s).map_err(|_| invalid())?,
        None => State::new_record(),
    };
    if let Some(old) = previous(&state, n)? {
        return Ok(Err(old));
    }
    if n.time.is_some()
        && text.is_some()
        && State::request_status(
            State::parse(text.as_deref().unwrap()).map(Some),
            |_| false,
            &n.id,
            n.time,
        )
        .map_err(|_| invalid())?
            == RequestStatus::Unknown
    {
        return Err(invalid());
    }
    let stamp = result["revision"]
        .as_str()
        .filter(|s| uuid::Uuid::parse_str(s).is_ok())
        .ok_or_else(invalid)?;
    let mut safe = json!({"revision":stamp});
    if let Some(pending) = result["pending"].as_bool() {
        safe["pending"] = json!(pending);
    }
    let (state, _) = state
        .confirm(&n.id, &n.body, n.time, stamp.to_owned(), safe.to_string())
        .map_err(|_| invalid())?;
    Ok(Ok(state.text()))
}

pub(crate) fn commit(n: &Numbered, draft: &Value, result: &Value) -> io::Result<Vec<u8>> {
    let path = path();
    fs::create_dir_all(path.parent().unwrap())?;
    super::write_draft(&path, &serde_json::to_vec(draft)?, Some((n, result)))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn temp() -> PathBuf {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&dir).unwrap();
        dir.join("draft.json")
    }
    fn number() -> Numbered {
        Numbered {
            id: "one".into(),
            body: "digest".into(),
            time: None,
        }
    }
    fn save(path: &Path, n: &Numbered) -> io::Result<Vec<u8>> {
        let result = json!({"revision":"dc022966-ab6e-41b4-9450-79c60ad56406","pending":true});
        write_draft(
            path,
            br#"{"base":1,"version":2,"score":"one","pending":"B"}"#,
            Some((n, &result)),
        )
    }
    const OLD: &[u8] = br#"{"base":0,"version":1,"score":"one"}"#;
    #[test]
    fn replay_after_switch_and_conflict() {
        let p = temp();
        draft(&p, OLD).unwrap();
        let n = number();
        assert_eq!(query(&p, &n, true).unwrap().unwrap()["status"], "unknown");
        assert!(save(&p, &n).unwrap().is_empty());
        draft(
            &p,
            br#"{"base":2,"version":3,"score":"two","takeState":"restored"}"#,
        )
        .unwrap();
        let bytes = fs::read(&p).unwrap();
        let result: Value = serde_json::from_slice(&save(&p, &n).unwrap()).unwrap();
        assert_eq!(result["pending"], true);
        assert_eq!(query(&p, &n, true).unwrap().unwrap()["result"], result);
        assert!(
            save(
                &p,
                &Numbered {
                    body: "different".into(),
                    ..number()
                }
            )
            .is_err()
        );
        assert_eq!(fs::read(&p).unwrap(), bytes);
        fs::remove_dir_all(p.parent().unwrap()).unwrap();
    }
    #[test]
    fn interrupted_and_unreadable() {
        let p = temp();
        draft(&p, OLD).unwrap();
        let tmp = p.with_file_name(format!(
            ".theorenone-{:?}-{}.tmp",
            std::process::id(),
            id(&p)
        ));
        fs::write(&tmp, b"partial").unwrap();
        assert!(save(&p, &number()).is_err());
        assert_eq!(fs::read(&p).unwrap(), OLD);
        fs::remove_file(tmp).unwrap();
        for state in ["{", r#"{"format":2}"#] {
            let bytes = json!({"version":1,"score":"original","controlState":state}).to_string();
            fs::write(&p, &bytes).unwrap();
            assert!(save(&p, &number()).is_err());
            assert!(draft(&p, br#"{"base":1,"version":2,"score":"changed"}"#).is_err());
            assert_eq!(fs::read_to_string(&p).unwrap(), bytes);
        }
        fs::remove_dir_all(p.parent().unwrap()).unwrap();
    }
    #[test]
    fn simultaneous_writers() {
        let p = temp();
        draft(&p, OLD).unwrap();
        std::thread::scope(|s| {
            let a = s.spawn(|| save(&p, &number()).unwrap());
            let b = s.spawn(|| {
                save(
                    &p,
                    &Numbered {
                        id: "two".into(),
                        ..number()
                    },
                )
                .unwrap()
            });
            let mut replies = [a.join().unwrap(), b.join().unwrap()];
            replies.sort();
            assert_eq!(replies, [vec![], b"conflict".to_vec()]);
        });
        fs::remove_dir_all(p.parent().unwrap()).unwrap();
    }
}

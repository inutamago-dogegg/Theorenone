use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};
use theocore::keys::{self, Error, Health, Keys, Replace, Table};

fn location(test: Option<PathBuf>) -> Option<PathBuf> {
    match test {
        Some(root) => Some(root.join("Theo")),
        None if cfg!(test) => None,
        None => keys::place(),
    }
}

fn migrate(
    dir: &Path,
    keys: &mut Keys,
    old: &Value,
    skipped: &mut Vec<String>,
) -> Result<(), Error> {
    let marker = dir.join("theorenone-shortcuts-v1");
    let Some(map) = old.as_object() else {
        return Ok(());
    };
    if map.is_empty() || marker.try_exists().map_err(|_| Error::Write)? {
        return Ok(());
    }
    let mut pending = vec![];
    for (id, value) in map {
        let Some(row) = keys.all().iter().find(|r| r.id == *id) else {
            skipped.push(id.clone());
            continue;
        };
        if row.changed {
            continue;
        }
        let Some(key) = value.as_str().and_then(keys::legacy) else {
            skipped.push(row.name.clone());
            continue;
        };
        let mut list = vec![key];
        if id == "redo" {
            let second = keys::common(id).unwrap().keys.remove(1);
            if !list.contains(&second) {
                list.push(second)
            }
        }
        pending.push((id, row.name.clone(), list));
    }
    // Moving a key can free the next operation's old default.
    while !pending.is_empty() {
        let before = pending.len();
        let mut retry = vec![];
        for (id, name, list) in pending {
            match keys.assign(id, list.clone(), Replace::Ask) {
                Ok(()) => (),
                Err(Error::Taken { .. }) => retry.push((id, name, list)),
                Err(Error::Reserved(_)) => skipped.push(name),
                Err(e) => return Err(e),
            }
        }
        if retry.len() == before {
            skipped.extend(retry.into_iter().map(|(_, name, _)| name));
            break;
        }
        pending = retry;
    }
    fs::create_dir_all(dir)
        .and_then(|_| fs::write(marker, b"1"))
        .map_err(|_| Error::Write)
}

pub fn handle(action: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let dir = location(std::env::var_os("THEORENONE_TEST_DIR").map(PathBuf::from))
        .ok_or("キーの保存先を確認してください")?;
    request(&dir, action, data)
}

fn request(dir: &Path, action: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    let mut input: Value = serde_json::from_slice(data).map_err(|e| e.to_string())?;
    let mut table: Table =
        serde_json::from_value(input["table"].take()).map_err(|e| e.to_string())?;
    for row in &mut table.actions {
        if let Some(base) = keys::common(&row.id) {
            row.keys = base.keys
        }
    }
    let mut keys = Keys::open(dir, "theorenone", table).map_err(|e| format!("{e:?}"))?;
    let health = match keys.health() {
        Health::Good => "",
        Health::Newer => "キーの設定が新しい版です。アプリを更新してください",
        Health::Broken { kept: Some(_) } => {
            "壊れたキー設定を退避しました。キーを設定し直してください"
        }
        _ => "キー設定を読めません。保存先を確認してください",
    };
    let id = input["id"].as_str().unwrap_or("");
    let mut skipped = vec![];
    let result = match action {
        "open" => migrate(dir, &mut keys, &input["legacy"], &mut skipped),
        "refresh" => Ok(()),
        "reset" => keys.reset(id),
        "reset-all" => keys.reset_all(),
        "assign" => match input["key"].as_str().and_then(|s| s.parse().ok()) {
            Some(key) => keys.assign(id, vec![key], Replace::Ask),
            None => Err(Error::Unknown),
        },
        _ => Err(Error::Unknown),
    };
    let error = match result {
        Ok(()) => String::new(),
        Err(Error::Taken { by, .. }) => {
            let owner = keys.all().iter().find(|r| r.id == by).unwrap();
            format!("「{}」で使っています。別のキーを入力", owner.name)
        }
        Err(Error::Reserved(_) | Error::Unknown | Error::Duplicate) => {
            "使えないキーです。別のキーを入力".into()
        }
        Err(Error::Newer) => "キーの設定が新しい版です。アプリを更新してください".into(),
        Err(_) => "キーを保存できません。保存先を確認して再試行してください".into(),
    };
    Ok(
        json!({"all":keys.all(),"health":health,"error":error,"skipped":skipped})
            .to_string()
            .into_bytes(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn import_once() {
        let root = std::env::temp_dir().join(format!(
            "theorenone-keys-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let dir = location(Some(root.clone())).unwrap();
        assert_eq!(dir, root.join("Theo"));
        assert!(location(None).is_none());
        let call = |op, old| {
            let data = json!({"table":{"actions":[{"id":"redo","name":"やり直す"},{"id":"save","name":"曲を保存"},{"id":"undo","name":"元に戻す"}]},"legacy":old,"id":"save","key":"Mod+B"});
            serde_json::from_slice::<Value>(
                &request(&dir, op, data.to_string().as_bytes()).unwrap(),
            )
            .unwrap()
        };
        call("open", json!({}));
        assert!(!dir.join("keys.json").exists());
        call("assign", Value::Null);
        let old = json!({"redo":"Ctrl+KeyR","save":"Ctrl+KeyP","undo":"Ctrl+KeyB"});
        let r = call("open", old.clone());
        assert_eq!(r["all"][0]["keys"][0]["key"], "Mod+R");
        assert_eq!(r["all"][0]["keys"][1]["key"], "Mod+Shift+Z");
        assert_eq!(r["all"][1]["keys"][0]["key"], "Mod+B");
        assert_eq!(r["skipped"], json!(["元に戻す"]));
        call("reset-all", Value::Null);
        assert_eq!(call("open", old)["all"][0]["keys"][0]["key"], "Mod+Y");
        fs::remove_dir_all(root).unwrap();
    }
}

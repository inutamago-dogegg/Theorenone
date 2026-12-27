use super::*;
/// ドキュメントの下の共通の棚を、作らずに返す。
pub fn default_dir() -> Result<PathBuf> {
    documents()
        .filter(|p| p.is_absolute())
        .map(|p| p.join("Theo Clips"))
        .ok_or_else(|| Error::Place(PathBuf::new()))
}
#[cfg(windows)]
fn documents() -> Option<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::{
        System::Com::CoTaskMemFree,
        UI::Shell::{FOLDERID_Documents, KF_FLAG_DONT_VERIFY, SHGetKnownFolderPath},
    };
    // SAFETY: シェルが割り当てた文字列をコピーしてから一度だけ解放する。
    unsafe {
        let p = SHGetKnownFolderPath(&FOLDERID_Documents, KF_FLAG_DONT_VERIFY, None).ok()?;
        let dir = std::ffi::OsString::from_wide(p.as_wide());
        CoTaskMemFree(Some(p.0.cast()));
        Some(dir.into())
    }
}
#[cfg(not(windows))]
fn documents() -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    #[cfg(not(target_os = "macos"))]
    {
        let config = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| home.join(".config"));
        if let Ok(data) = fs::read_to_string(config.join("user-dirs.dirs")) {
            for line in data.lines() {
                let Some((key, value)) = line.split_once('=') else {
                    continue;
                };
                if key.trim() == "XDG_DOCUMENTS_DIR" {
                    let v = value.trim().trim_matches('"');
                    return Some(if let Some(tail) = v.strip_prefix("$HOME/") {
                        home.join(tail)
                    } else {
                        PathBuf::from(v)
                    });
                }
            }
        }
    }
    Some(home.join("Documents"))
}

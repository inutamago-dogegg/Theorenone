use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{self, ErrorKind},
    path::Path,
};

#[derive(Serialize, Deserialize, Debug, PartialEq, Eq)]
pub(crate) struct Origin {
    pub(crate) repository: String,
    pub(crate) commit: String,
    pub(crate) files: BTreeMap<String, String>,
}
pub(crate) fn metadata(path: &Path) -> io::Result<fs::Metadata> {
    let m = path.symlink_metadata()?;
    if m.is_symlink() || (!m.is_dir() && !m.is_file()) {
        return Err(ErrorKind::Unsupported.into());
    }
    Ok(m)
}
fn hash(path: &Path) -> io::Result<String> {
    let mut bytes = fs::read(path)?;
    let mut end = 0;
    for i in 0..bytes.len() {
        if bytes[i] == b'\r' && bytes.get(i + 1) == Some(&b'\n') {
            continue;
        }
        bytes[end] = bytes[i];
        end += 1;
    }
    use std::fmt::Write;
    let mut hex = String::with_capacity(64);
    for byte in Sha256::digest(&bytes[..end]) {
        write!(&mut hex, "{byte:02x}").unwrap();
    }
    Ok(hex)
}
pub(crate) fn scan(root: &Path) -> io::Result<BTreeMap<String, String>> {
    fn walk(root: &Path, dir: &Path, files: &mut BTreeMap<String, String>) -> io::Result<()> {
        for entry in fs::read_dir(dir)? {
            let path = entry?.path();
            let relative = path.strip_prefix(root).unwrap();
            let m = metadata(&path)?;
            if m.is_dir() {
                if relative != Path::new("target") {
                    walk(root, &path, files)?
                }
            } else if relative != Path::new("ORIGIN.json") {
                let key = relative
                    .to_str()
                    .ok_or(ErrorKind::InvalidData)?
                    .replace(std::path::MAIN_SEPARATOR, "/");
                files.insert(key, hash(&path)?);
            }
        }
        Ok(())
    }
    metadata(root)?;
    let mut files = BTreeMap::new();
    walk(root, root, &mut files)?;
    Ok(files)
}
pub(crate) fn read(root: &Path) -> io::Result<Origin> {
    let path = root.join("ORIGIN.json");
    metadata(&path)?;
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
pub(crate) fn differences(root: &Path, origin: &Origin) -> io::Result<BTreeSet<String>> {
    let actual = scan(root)?;
    Ok(actual
        .keys()
        .chain(origin.files.keys())
        .filter(|p| actual.get(*p) != origin.files.get(*p))
        .cloned()
        .collect())
}
#[cfg(test)]
pub(crate) struct Temp(pub(crate) std::path::PathBuf);
#[cfg(test)]
impl Temp {
    pub(crate) fn new() -> Self {
        let p = std::env::temp_dir().join(format!(
            "theocore-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        fs::create_dir(&p).unwrap();
        Self(p)
    }
}
#[cfg(test)]
impl Drop for Temp {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap()
    }
}

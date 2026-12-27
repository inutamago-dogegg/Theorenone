use super::{Files, Layout, Result, Store};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicUsize, Ordering},
};
pub struct Folder(PathBuf);
impl Folder {
    pub fn new() -> Self {
        static N: AtomicUsize = AtomicUsize::new(0);
        loop {
            let p = std::env::temp_dir().join(format!(
                "theocore-store-{}-{}",
                std::process::id(),
                N.fetch_add(1, Ordering::Relaxed)
            ));
            match fs::create_dir(&p) {
                Ok(()) => return Self(p),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => panic!("{e}"),
            }
        }
    }
}
impl std::ops::Deref for Folder {
    type Target = Path;
    fn deref(&self) -> &Path {
        &self.0
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}
pub const L: Layout = Layout {
    workspace: ".theopuzzle",
    dirs: &["cards"],
    head: "project.json",
    accepts: |n| {
        matches!(
            n,
            "project.json"
                | "graph.json"
                | ".theopuzzle/view.json"
                | "extra.json"
                | "second.json"
                | "third.json"
        ) || n.starts_with("cards/")
    },
    ephemeral: |n| n == ".theopuzzle/view.json",
};
pub fn data(after: bool) -> Files {
    let x = if after { "後" } else { "前" };
    let id = if after { "3" } else { "2" };
    Files::from([
        ("project.json".into(), x.into()),
        ("graph.json".into(), format!("1,{id}")),
        ("cards/1".into(), x.into()),
        (format!("cards/{id}"), x.into()),
        (".theopuzzle/view.json".into(), x.into()),
        ("extra.json".into(), "固定".into()),
    ])
}
pub fn open(p: &Path) -> Result<Store> {
    Store::open(p, L, |read| {
        let mut f = Files::new();
        for n in [
            "project.json",
            "graph.json",
            ".theopuzzle/view.json",
            "extra.json",
            "second.json",
            "third.json",
        ] {
            if let Some(v) = read(n)? {
                f.insert(n.into(), v);
            }
        }
        for id in f["graph.json"].clone().split(',') {
            let n = format!("cards/{id}");
            f.insert(n.clone(), read(&n)?.unwrap());
        }
        Ok((f.clone(), f))
    })
}

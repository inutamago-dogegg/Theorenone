use super::*;
use crate::shared::{staged, step};
use sha2::{Digest, Sha256};

fn hash(reader: &mut impl Read, mut out: impl Write) -> io::Result<String> {
    let mut digest = Sha256::new();
    let mut buf = [0; 65536];
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        digest.update(&buf[..n]);
        out.write_all(&buf[..n])?;
    }
    use std::fmt::Write as _;
    let mut name = String::with_capacity(64);
    for byte in digest.finalize() {
        write!(&mut name, "{byte:02x}").unwrap();
    }
    Ok(name)
}
fn extension(ext: &str) -> bool {
    !ext.is_empty() && ext.bytes().all(|b| b.is_ascii_alphanumeric())
}
fn blob(n: &str) -> bool {
    n.split_once('.').is_some_and(|(id, ext)| {
        id.len() == 64
            && id
                .bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
            && extension(ext)
    })
}
impl Store {
    fn blob_dir(&self, dir: &str) -> Result<PathBuf> {
        valid(dir)?;
        if dir
            .split('/')
            .next()
            .unwrap()
            .eq_ignore_ascii_case(self.layout.workspace)
        {
            return Err(Error::Invalid(dir.into()));
        }
        self.path(dir)
    }
    /// 大きなファイルを同期後に公開し、拡張子付きのファイル名を返す。
    pub fn put_blob(&self, dir: &str, mut reader: impl Read, ext: &str) -> Result<String> {
        if !extension(ext) {
            return Err(Error::Invalid(ext.into()));
        }
        let folder = self.blob_dir(dir)?;
        ensure_dir(&folder)?;
        let (tmp, id) = staged(&folder, |f| hash(&mut reader, f))?;
        let name = format!("{id}.{ext}");
        let _lock = self.acquire()?;
        let dest = self.blob_dir(dir)?.join(&name);
        if local(&dest)?.is_some() {
            let mut existing = File::open(&dest).at(&dest)?;
            if hash(&mut existing, io::sink()).at(&dest)? != id {
                return Err(Error::Corrupt(name));
            }
        } else {
            patient::rename(&tmp.0, &dest).at(&dest)?;
            #[cfg(unix)]
            sync::directory(&folder).at(&folder)?;
        }
        step()?;
        Ok(name)
    }
    /// 現在と控えで使われない直下の照合値名だけを消す。未確定なら見送る。
    /// used には現在、取り消し・やり直し、履歴、未保存の内容が使う名前をすべて含める。
    pub fn sweep_blobs(
        &self,
        dir: &str,
        mut used: BTreeSet<String>,
        references: impl FnOnce(&Files) -> Result<BTreeSet<String>>,
    ) -> Result<usize> {
        let _lock = self.acquire()?;
        if local(&self.path(&self.internal("commit.json"))?)?.is_some() {
            return Ok(0);
        }
        if let Some(prev) = self.backup()? {
            used.extend(references(&prev)?);
        }
        let path = self.blob_dir(dir)?;
        if local(&path)?.is_none() {
            return Ok(0);
        }
        let mut count = 0;
        for entry in fs::read_dir(&path).at(&path)? {
            let e = entry.at(&path)?;
            let Ok(n) = e.file_name().into_string() else {
                continue;
            };
            if !blob(&n) || used.contains(&n) {
                continue;
            }
            let p = e.path();
            let m = p.symlink_metadata().at(&p)?;
            if m.is_file() && !m.is_symlink() {
                patient::remove(&p).at(&p)?;
                count += 1;
            }
        }
        Ok(count)
    }
}

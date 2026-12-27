use std::{fs::File, io, path::Path};

pub(crate) fn directory(dir: &Path) -> io::Result<()> {
    let dir = if dir.as_os_str().is_empty() {
        Path::new(".")
    } else {
        dir
    };
    match File::open(dir)?.sync_all() {
        // Darwin では ENOTSUP と EOPNOTSUPP の番号が異なる。
        #[cfg(target_vendor = "apple")]
        Err(e) if e.raw_os_error() == Some(45) => Ok(()),
        Err(e)
            if matches!(
                e.kind(),
                io::ErrorKind::InvalidInput | io::ErrorKind::Unsupported
            ) =>
        {
            Ok(())
        }
        result => result,
    }
}

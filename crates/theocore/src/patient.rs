//! ほかのプログラムが開いているファイルの入れ替えと削除。
use std::{fs, io, path::Path, time::Duration};

// 実際に断られ続けた長さは、最長で約1.2秒だった。
const REPLACE: Duration = Duration::from_secs(2);
const REMOVE: Duration = Duration::from_millis(500);

/// 行き先が空いている間だけ、フォルダの改名をやり直す。
#[cfg(feature = "shelf")]
pub(crate) fn rename_dir(from: &Path, to: &Path) -> io::Result<()> {
    patient(to, REPLACE, || {
        match to.symlink_metadata() {
            Ok(_) => return Err(io::ErrorKind::AlreadyExists.into()),
            Err(e) if e.kind() != io::ErrorKind::NotFound => return Err(e),
            Err(_) => {}
        }
        fs::rename(from, to)
    })
}

/// 途中で落ちても、前か後のどちらかが必ず元の名前で残る入れ替え。
///
/// Windows の `fs::rename` は、検査や索引のプログラムが入れ替え先を開いていると、
/// 相手がすべての共有を許していても断られる。名前だけを一度に付け替える呼び方を先に使う。
/// それでも断られることがあり、その原因は分かっていない。少し待ってやり直し、
/// だめなら前の形を残して失敗を返す。
pub(crate) fn rename(from: &Path, to: &Path) -> io::Result<()> {
    patient(to, REPLACE, || once(from, to))
}

/// 続きを書くために開く。
#[cfg(feature = "store")]
pub(crate) fn open(path: &Path) -> io::Result<fs::File> {
    patient(path, REPLACE, || fs::File::options().write(true).open(path))
}

/// 断られた時だけ、前の物を退かしてから置く入れ替え。
///
/// 退かした直後に落ちると、元の名前の物がない。記録、写し、控えのどれかから
/// 必ず戻せる物だけに使う。`before` は初めて退かす直前に一度だけ呼ぶ。
pub(crate) fn replace(
    from: &Path,
    to: &Path,
    before: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let mut before = Some(before);
    patient(to, REPLACE, || {
        let result = once(from, to);
        #[cfg(windows)]
        if let Err(e) = &result
            && e.raw_os_error() == Some(5)
            && to
                .symlink_metadata()
                .is_ok_and(|m| m.is_file() && !m.permissions().readonly())
        {
            if let Some(before) = before.take() {
                before()?;
            }
            if aside(from, to) {
                return Ok(());
            }
            // 退かした所で止まったなら、空いた名前へ置く。
            if !to.try_exists()? {
                return once(from, to);
            }
        }
        #[cfg(not(windows))]
        let _ = &mut before;
        result
    })
}

fn once(from: &Path, to: &Path) -> io::Result<()> {
    #[cfg(all(test, windows))]
    if REFUSE.get() && to.try_exists()? {
        return Err(io::Error::from_raw_os_error(5));
    }
    #[cfg(windows)]
    if posix(from, to).is_ok() {
        return Ok(());
    }
    // 対応していない置き場所や長い名前は、標準の方法に任せる。
    fs::rename(from, to)
}

#[cfg(all(test, windows))]
thread_local! {
    /// 今ある名前への入れ替えを、原因の分からない断りと同じ形で断る。
    pub(crate) static REFUSE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg(windows)]
fn aside(from: &Path, to: &Path) -> bool {
    use std::{os::windows::ffi::OsStrExt, ptr::null};
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn ReplaceFileW(
            replaced: *const u16,
            replacement: *const u16,
            backup: *const u16,
            flags: u32,
            exclude: *const core::ffi::c_void,
            reserved: *const core::ffi::c_void,
        ) -> i32;
    }
    const IGNORE_MERGE_ERRORS: u32 = 2;
    let wide = |p: &Path| -> Vec<u16> { p.as_os_str().encode_wide().chain([0]).collect() };
    let (from, to) = (wide(from), wide(to));
    // SAFETY: どちらの名前も終わりの印があり、呼び出しの間残る。
    unsafe {
        ReplaceFileW(
            to.as_ptr(),
            from.as_ptr(),
            null(),
            IGNORE_MERGE_ERRORS,
            null(),
            null(),
        ) != 0
    }
}

/// 共有を許さないプログラムが開いている間は、短い間だけやり直す。
/// 書き込み禁止のファイルは待っても変わらないので、すぐに返す。
pub(crate) fn remove(path: &Path) -> io::Result<()> {
    patient(path, REMOVE, || fs::remove_file(path))
}

#[cfg(windows)]
fn posix(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::windows::{
        ffi::OsStrExt,
        fs::OpenOptionsExt,
        io::{AsRawHandle, RawHandle},
    };
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn SetFileInformationByHandle(
            file: RawHandle,
            class: i32,
            info: *const core::ffi::c_void,
            size: u32,
        ) -> i32;
    }
    // FILE_RENAME_INFO の先頭。この直後に名前が続く。
    #[repr(C)]
    struct Head {
        flags: u32,
        root: usize,
        bytes: u32,
    }
    const NAME: usize = std::mem::offset_of!(Head, bytes) + 4;
    const DELETE: u32 = 0x0001_0000;
    const SYNCHRONIZE: u32 = 0x0010_0000;
    const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    const RENAME_INFO_EX: i32 = 22;
    const REPLACE_AND_POSIX: u32 = 1 | 2;

    let name: Vec<u16> = std::path::absolute(to)?.as_os_str().encode_wide().collect();
    let file = fs::File::options()
        .access_mode(DELETE | SYNCHRONIZE)
        .custom_flags(OPEN_REPARSE_POINT)
        .open(from)?;
    // 末尾に文字の終わりを一つ置く。u64 で確保して並びをそろえる。
    let size = (NAME + (name.len() + 1) * 2).max(size_of::<Head>());
    let mut info = vec![0u64; size.div_ceil(8)];
    let start = info.as_mut_ptr().cast::<u8>();
    // SAFETY: info は Head と名前の全体を収める大きさで、8バイト境界にある。
    // file は呼び出しの間ずっと開いている。
    let done = unsafe {
        start.cast::<Head>().write(Head {
            flags: REPLACE_AND_POSIX,
            root: 0,
            bytes: (name.len() * 2) as u32,
        });
        std::ptr::copy_nonoverlapping(name.as_ptr().cast::<u8>(), start.add(NAME), name.len() * 2);
        SetFileInformationByHandle(
            file.as_raw_handle(),
            RENAME_INFO_EX,
            start.cast(),
            size as u32,
        )
    };
    if done == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn patient<T>(
    path: &Path,
    wait: Duration,
    mut work: impl FnMut() -> io::Result<T>,
) -> io::Result<T> {
    #[cfg(windows)]
    {
        use std::time::Instant;
        // ERROR_ACCESS_DENIED と ERROR_SHARING_VIOLATION
        const HELD: [Option<i32>; 2] = [Some(5), Some(32)];
        let limit = Instant::now() + wait;
        loop {
            match work() {
                Err(e)
                    if HELD.contains(&e.raw_os_error())
                        && Instant::now() < limit
                        && path
                            .symlink_metadata()
                            .map_or(true, |m| m.is_file() && !m.permissions().readonly()) =>
                {
                    std::thread::sleep(Duration::from_millis(10));
                }
                result => return result,
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (path, wait);
        work()
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::{os::windows::fs::OpenOptionsExt, thread, time::Instant};

    #[test]
    fn puts_aside_only_when_refused() {
        let dir = std::env::temp_dir().join(format!("theo-aside-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let (tmp, file) = (dir.join("tmp"), dir.join("file"));
        let mut asked = 0;
        for refuse in [false, true] {
            fs::write(&file, "前").unwrap();
            fs::write(&tmp, "後").unwrap();
            REFUSE.set(refuse);
            replace(&tmp, &file, || {
                asked += 1;
                assert_eq!(fs::read_to_string(&file)?, "前");
                Ok(())
            })
            .unwrap();
            REFUSE.set(false);
            assert_eq!(asked, usize::from(refuse));
            assert_eq!(fs::read_to_string(&file).unwrap(), "後");
            assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        }

        // 書き込み禁止の物は、退かす方法でも上書きしない。
        let original = file.metadata().unwrap().permissions();
        let mut locked = original.clone();
        locked.set_readonly(true);
        fs::set_permissions(&file, locked).unwrap();
        fs::write(&tmp, "次").unwrap();
        for refuse in [false, true] {
            REFUSE.set(refuse);
            assert!(replace(&tmp, &file, || panic!("退かさない")).is_err());
            assert_eq!(fs::read_to_string(&file).unwrap(), "後");
        }
        REFUSE.set(false);
        fs::set_permissions(&file, original).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn passes_a_sharing_program_and_waits_for_others() {
        let dir = std::env::temp_dir().join(format!("theo-patient-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let (tmp, file) = (dir.join("tmp"), dir.join("file"));
        fs::write(&file, "前").unwrap();
        fs::write(&tmp, "後").unwrap();
        // すべての共有を許して開いている相手は、待たずに越えられる。
        let shared = fs::File::options()
            .read(true)
            .share_mode(7)
            .open(&file)
            .unwrap();
        let start = Instant::now();
        rename(&tmp, &file).unwrap();
        assert!(start.elapsed() < Duration::from_millis(400));
        assert_eq!(fs::read_to_string(&file).unwrap(), "後");
        assert!(!tmp.exists());
        drop(shared);
        fs::write(&file, "前").unwrap();
        fs::write(&tmp, "後").unwrap();

        // 読み取りだけを許して開く。削除と入れ替えは断られる。
        let hold = || {
            fs::File::options()
                .read(true)
                .share_mode(1)
                .open(&file)
                .unwrap()
        };
        let swap = || rename(&tmp, &file);
        let held = hold();
        assert!(swap().is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "前");
        let release = thread::spawn(move || {
            thread::sleep(Duration::from_millis(100));
            drop(held);
        });
        swap().unwrap();
        release.join().unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "後");

        let original = file.metadata().unwrap().permissions();
        let mut locked = original.clone();
        locked.set_readonly(true);
        fs::set_permissions(&file, locked).unwrap();
        fs::write(&tmp, "次").unwrap();
        let start = Instant::now();
        assert!(swap().is_err());
        assert!(start.elapsed() < Duration::from_millis(400));
        assert_eq!(fs::read_to_string(&file).unwrap(), "後");
        fs::set_permissions(&file, original).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }
}

//! 現在の利用者の既定値だけを扱う。
use std::{
    ffi::OsString,
    io,
    os::windows::ffi::{OsStrExt, OsStringExt},
    path::{Path, PathBuf},
};
use windows::{
    Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, ERROR_UNSUPPORTED_TYPE, WIN32_ERROR},
        System::Registry::*,
    },
    core::PCWSTR,
};

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain([0]).collect()
}

fn check(code: WIN32_ERROR) -> io::Result<()> {
    if code.0 == 0 {
        Ok(())
    } else {
        Err(io::Error::from_raw_os_error(code.0 as i32))
    }
}

pub(super) fn exists(path: &Path) -> io::Result<bool> {
    let mut key = HKEY::default();
    let path = wide(path);
    // 文字列は呼び出し中有効。開いた時だけハンドルを閉じる。
    unsafe {
        let code = RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(path.as_ptr()),
            None,
            KEY_QUERY_VALUE,
            &mut key,
        );
        if code == ERROR_FILE_NOT_FOUND {
            return Ok(false);
        }
        check(code)?;
        check(RegCloseKey(key))?;
    }
    Ok(true)
}

pub(super) fn get(path: &Path) -> io::Result<Option<PathBuf>> {
    let path = wide(path);
    let mut buf = vec![0u16; 32768];
    let mut size = (buf.len() * 2) as u32;
    // REG_SZ の長さは終端を含むバイト数。
    let code = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            PCWSTR(path.as_ptr()),
            PCWSTR::null(),
            RRF_RT_REG_SZ,
            None,
            Some(buf.as_mut_ptr().cast()),
            Some(&mut size),
        )
    };
    if code == ERROR_FILE_NOT_FOUND {
        return Ok(None);
    }
    if code == ERROR_UNSUPPORTED_TYPE {
        return Ok(Some(PathBuf::new()));
    }
    check(code)?;
    let value = &buf[..(size as usize / 2).saturating_sub(1)];
    Ok(Some(OsString::from_wide(value).into()))
}

pub(super) fn set(path: &Path, value: &Path) -> io::Result<()> {
    let path = wide(path);
    let value = wide(value);
    // 終端込みの UTF-16 を既定値にする。
    unsafe {
        check(RegSetKeyValueW(
            HKEY_CURRENT_USER,
            PCWSTR(path.as_ptr()),
            PCWSTR::null(),
            REG_SZ.0,
            Some(value.as_ptr().cast()),
            (value.len() * 2) as u32,
        ))
    }
}

pub(super) fn clear(path: &Path) -> io::Result<()> {
    let path = wide(path);
    // 名前の付いた値や子キーには触れない。
    unsafe {
        check(RegDeleteKeyValueW(
            HKEY_CURRENT_USER,
            PCWSTR(path.as_ptr()),
            windows::core::w!(""),
        ))
    }
}

#[cfg(test)]
pub(super) fn cleanup(root: &Path) {
    assert!(root.starts_with(r"Software\TheocoreTest") && root.components().count() == 3);
    let path = wide(root);
    unsafe { check(RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(path.as_ptr()))).unwrap() }
}

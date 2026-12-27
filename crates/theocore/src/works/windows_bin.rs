// RecycleItem は移動後の項目を返す。DeleteItem はごみ箱が使えないと完全削除し得る。
use super::*;
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use windows::{
    Win32::{System::Com::*, UI::Shell::*},
    core::{PCWSTR, Result as WinResult},
};

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

pub(super) fn send(path: &Path) -> WinResult<Option<trash::TrashItem>> {
    let wide: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let _com = Apartment;
        let bin: IShellItem =
            SHGetKnownFolderItem(&FOLDERID_RecycleBinFolder, KF_FLAG_DEFAULT, None)?;
        let item: IShellItem = SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None)?;
        let source: ITransferSource = item.GetParent()?.BindToHandler(None, &BHID_Transfer)?;
        let moved = source.RecycleItem(&item, &bin, TSF_NORMAL.0 as u32)?;
        let Ok(id) = moved.GetDisplayName(SIGDN_DESKTOPABSOLUTEPARSING) else {
            return Ok(None);
        };
        let name = std::ffi::OsString::from_wide(id.as_wide());
        CoTaskMemFree(Some(id.0.cast()));
        Ok((!name.is_empty()).then(|| trash::TrashItem {
            id: name,
            original_parent: path.parent().unwrap().into(),
            name: path.file_name().unwrap().into(),
            time_deleted: 0,
        }))
    }
}

pub(super) fn cause(error: &windows::core::Error) -> MoveIssue {
    let cause = io::Error::from_raw_os_error(error.code().0);
    match error.code() {
        COPYENGINE_E_RECYCLE_SIZE_TOO_BIG => MoveIssue::TooBig(cause),
        COPYENGINE_E_RECYCLE_FORCE_NUKE | COPYENGINE_E_RECYCLE_BIN_NOT_FOUND => {
            MoveIssue::Unavailable(cause)
        }
        COPYENGINE_E_RECYCLE_PATH_TOO_LONG => MoveIssue::TooLong(cause),
        COPYENGINE_E_ACCESS_DENIED_SRC | windows::Win32::Foundation::E_ACCESSDENIED => {
            MoveIssue::Denied(cause)
        }
        _ => MoveIssue::Other(cause),
    }
}

#[test]
fn preserves_hresult() {
    let code = windows::Win32::Foundation::E_ACCESSDENIED;
    assert!(
        matches!(cause(&windows::core::Error::from_hresult(code)), MoveIssue::Denied(e) if e.raw_os_error() == Some(code.0))
    );
}

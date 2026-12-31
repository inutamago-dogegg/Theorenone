//! Windows desktop shell. All COM callbacks run on the owning STA.
use std::{cell::RefCell, sync::mpsc};
use webview2_com::{Microsoft::Web::WebView2::Win32::*, *};
use windows::{
    Win32::{
        Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, RECT, WPARAM},
        System::{Com::*, LibraryLoader::GetModuleHandleW},
        UI::{Controls::Dialogs::*, HiDpi::*, WindowsAndMessaging::*},
    },
    core::{HSTRING, Interface, PCWSTR, PWSTR, w},
};

thread_local! {
    static VIEW:RefCell<Option<ICoreWebView2Controller>>=const { RefCell::new(None) };
    static SAVES:RefCell<Vec<(ICoreWebView2DownloadStartingEventArgs,ICoreWebView2Deferral)>>=const { RefCell::new(Vec::new()) };
}
const SAVE: u32 = WM_APP + 1;
const CLOSE: u32 = WM_APP + 2;
const CLOSE_TIMER: usize = 1;
pub fn documents() -> Option<std::path::PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows::Win32::UI::Shell::{FOLDERID_Documents, KF_FLAG_DEFAULT, SHGetKnownFolderPath};
    unsafe {
        let raw = SHGetKnownFolderPath(&FOLDERID_Documents, KF_FLAG_DEFAULT, None).ok()?;
        let folder = std::ffi::OsString::from_wide(raw.as_wide());
        CoTaskMemFree(Some(raw.0.cast()));
        Some(folder.into())
    }
}
pub fn song_path(dir: &std::path::Path, name: Option<&str>) -> Option<std::path::PathBuf> {
    let folder = HSTRING::from(dir.as_os_str());
    let mut buf = [0u16; 32768];
    for (v, ch) in buf
        .iter_mut()
        .take(32767)
        .zip(name.unwrap_or_default().encode_utf16())
    {
        *v = ch;
    }
    unsafe {
        let filter = if let Some(name) = name {
            if name.ends_with(".theopack") {
                w!("Theorenone (*.theopack)\0*.theopack\0")
            } else {
                w!("Theorenone (*.theo)\0*.theo\0")
            }
        } else {
            w!(
                "開ける曲 (*.theo, *.mid など)\0*.theo;*.theopack;*.mid;*.midi;*.musicxml;*.xml;*.dawproject\0Theorenone (*.theo, *.theopack)\0*.theo;*.theopack\0MIDI (*.mid, *.midi)\0*.mid;*.midi\0すべてのファイル\0*.*\0"
            )
        };
        let mut dialog = OPENFILENAMEW {
            lpstrFilter: filter,
            nFilterIndex: 1,
            lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
            hwndOwner: FindWindowW(w!("Theorenone.Workspace"), None).unwrap_or_default(),
            lpstrInitialDir: PCWSTR(folder.as_ptr()),
            lpstrFile: PWSTR(buf.as_mut_ptr()),
            nMaxFile: buf.len() as u32,
            lpstrDefExt: if name.is_some_and(|s| s.ends_with(".theopack")) {
                w!("theopack")
            } else {
                w!("theo")
            },
            Flags: OFN_PATHMUSTEXIST
                | OFN_NOCHANGEDIR
                | OFN_EXPLORER
                | if name.is_some() {
                    OFN_OVERWRITEPROMPT
                } else {
                    OFN_FILEMUSTEXIST
                },
            ..Default::default()
        };
        let ok = if name.is_some() {
            GetSaveFileNameW(&mut dialog)
        } else {
            GetOpenFileNameW(&mut dialog)
        };
        ok.as_bool().then(|| {
            String::from_utf16_lossy(&buf[..buf.iter().position(|x| *x == 0).unwrap()]).into()
        })
    }
}
pub fn alert(text: &str) {
    unsafe {
        MessageBoxW(
            None,
            &HSTRING::from(text),
            w!("Theorenone"),
            MB_OK | MB_ICONERROR,
        );
    }
}
pub fn activate() -> bool {
    unsafe {
        let Ok(hwnd) = FindWindowW(w!("Theorenone.Workspace"), None) else {
            return false;
        };
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_RESTORE);
        }
        let _ = SetForegroundWindow(hwnd);
        true
    }
}
fn save_as(hwnd: HWND, args: ICoreWebView2DownloadStartingEventArgs) -> windows::core::Result<Option<String>> {
    unsafe {
        let mut path = PWSTR::null();
        args.ResultFilePath(&mut path)?;
        let suggested = take_pwstr(path);
        let name = std::path::Path::new(&suggested)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Theorenone");
        let ext = HSTRING::from(name.rsplit_once('.').map_or("", |(_, ext)| ext));
        let mut buf = [0u16; 32768];
        for (v, ch) in buf.iter_mut().take(32767).zip(name.encode_utf16()) {
            *v = ch
        }
        let mut dialog = OPENFILENAMEW {
            lStructSize: std::mem::size_of::<OPENFILENAMEW>() as u32,
            hwndOwner: hwnd,
            lpstrFile: PWSTR(buf.as_mut_ptr()),
            nMaxFile: buf.len() as u32,
            lpstrDefExt: PCWSTR(ext.as_ptr()),
            lpstrTitle: w!("名前を付けて保存"),
            Flags: OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_EXPLORER,
            ..Default::default()
        };
        if GetSaveFileNameW(&mut dialog).as_bool() {
            args.SetResultFilePath(PCWSTR(buf.as_ptr()))?;
            args.SetHandled(true)?;
            let len = buf.iter().position(|&ch| ch == 0).unwrap_or(buf.len());
            let path = std::path::PathBuf::from(String::from_utf16_lossy(&buf[..len]));
            *crate::EXPORTED.lock().unwrap_or_else(|e| e.into_inner()) = path.parent().map(Into::into);
            Ok(path.file_name().map(|n| n.to_string_lossy().into_owned()))
        } else {
            args.SetCancel(true)?;
            Ok(None)
        }
    }
}
unsafe extern "system" fn window(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    unsafe {
        match msg {
            WM_SIZE | WM_MOVE | WM_SETFOCUS => {
                if let Some(view) = VIEW.with(|x| x.borrow().clone()) {
                    if msg == WM_SIZE {
                        let mut bounds = RECT::default();
                        if GetClientRect(hwnd, &mut bounds).is_ok() {
                            let _ = view.SetBounds(bounds);
                        }
                    } else if msg == WM_MOVE {
                        let _ = view.NotifyParentWindowPositionChanged();
                    } else {
                        let _ = view.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                    }
                }
            }
            WM_DPICHANGED => {
                let r = &*(l.0 as *const RECT);
                let _ = SetWindowPos(
                    hwnd,
                    None,
                    r.left,
                    r.top,
                    r.right - r.left,
                    r.bottom - r.top,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                );
                return LRESULT(0);
            }
            SAVE => {
                if let Some((args, done)) = SAVES.with(|q| q.borrow_mut().pop()) {
                    let saved = save_as(hwnd, args.clone()).unwrap_or_else(|_| {
                        let _ = args.SetCancel(true);
                        None
                    });
                    let _ = done.Complete();
                    // やめた時や名前を変えた時に、画面が違う結果を知らせないようにする。
                    if let Some(view) = VIEW.with(|v| v.borrow().clone())
                        && let Ok(web) = view.CoreWebView2()
                    {
                        let script = format!("window.savedAs?.({})", serde_json::json!(saved));
                        let none = ExecuteScriptCompletedHandler::create(Box::new(|_, _| Ok(())));
                        let _ = web.ExecuteScript(&HSTRING::from(script), &none);
                    }
                }
                return LRESULT(0);
            }
            WM_CLOSE => {
                // Finish synchronous record writes while takes::admit is still open.
                if let Some(view) = VIEW.with(|v| v.borrow().clone())
                    && let Ok(web) = view.CoreWebView2()
                {
                    let done = ExecuteScriptCompletedHandler::create(Box::new(move |_, _| {
                        PostMessageW(Some(hwnd), CLOSE, WPARAM(0), LPARAM(0))?;
                        Ok(())
                    }));
                    // A stuck page or an open question must not keep the window open.
                    if SetTimer(Some(hwnd), CLOSE_TIMER, 1500, None) != 0
                        && web.ExecuteScript(w!("window.flushSourceDraft?.()"), &done).is_ok()
                    {
                        return LRESULT(0);
                    }
                }
            }
            WM_TIMER if w.0 == CLOSE_TIMER => {
                let _ = DestroyWindow(hwnd);
                return LRESULT(0);
            }
            CLOSE => {
                let _ = DestroyWindow(hwnd);
                return LRESULT(0);
            }
            WM_DESTROY => {
                crate::takes::shutdown();
                if let Some(view) = VIEW.with(|v| v.borrow_mut().take()) {
                    let _ = view.Close();
                }
                PostQuitMessage(0);
                return LRESULT(0);
            }
            _ => {}
        }
        DefWindowProcW(hwnd, msg, w, l)
    }
}
pub fn run(host: &str) -> std::result::Result<(), Box<dyn std::error::Error>> {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let instance = HINSTANCE(GetModuleHandleW(None)?.0);
        let class = WNDCLASSW {
            hInstance: instance,
            lpszClassName: w!("Theorenone.Workspace"),
            lpfnWndProc: Some(window),
            hCursor: LoadCursorW(None, IDC_ARROW)?,
            ..Default::default()
        };
        if RegisterClassW(&class) == 0 {
            return Err(windows::core::Error::from_thread().into());
        }
        let hwnd = CreateWindowExW(
            Default::default(),
            class.lpszClassName,
            w!("Theorenone"),
            WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
            CW_USEDEFAULT,
            CW_USEDEFAULT,
            CW_USEDEFAULT,
            CW_USEDEFAULT,
            None,
            None,
            Some(instance),
            None,
        )?;
        let folder = crate::library::root().parent().unwrap().join("Desktop");
        std::fs::create_dir_all(&folder)?;
        let folder = HSTRING::from(folder.as_os_str());
        let (tx, rx) = mpsc::channel();
        CreateCoreWebView2EnvironmentCompletedHandler::wait_for_async_operation(
            Box::new(move |handler| {
                CreateCoreWebView2EnvironmentWithOptions(PCWSTR::null(), &folder, None, &handler)
                    .map_err(Into::into)
            }),
            Box::new(move |status, env| {
                status?;
                let _ = tx.send(env);
                Ok(())
            }),
        )?;
        let env = rx.recv()?.ok_or("WebView2 environment")?;
        let (tx, rx) = mpsc::channel();
        CreateCoreWebView2ControllerCompletedHandler::wait_for_async_operation(
            Box::new(move |handler| {
                env.CreateCoreWebView2Controller(hwnd, &handler)
                    .map_err(Into::into)
            }),
            Box::new(move |status, view| {
                status?;
                let _ = tx.send(view);
                Ok(())
            }),
        )?;
        let view = rx.recv()?.ok_or("WebView2 controller")?;
        let web = view.CoreWebView2()?;
        let settings = web.Settings()?;
        settings.SetIsStatusBarEnabled(false)?;
        settings.SetAreDevToolsEnabled(false)?;
        let url = format!("http://{host}/");
        let allowed = url.clone();
        let mut token = 0;
        web.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut uri = PWSTR::null();
                    args.Uri(&mut uri)?;
                    if !take_pwstr(uri).starts_with(&allowed) {
                        args.SetCancel(true)?;
                    }
                }
                Ok(())
            })),
            &mut token,
        )?;
        web.cast::<ICoreWebView2_4>()?.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let done = args.GetDeferral()?;
                    SAVES.with(|q| q.borrow_mut().push((args, done)));
                    PostMessageW(Some(hwnd), SAVE, WPARAM(0), LPARAM(0))?;
                }
                Ok(())
            })),
            &mut token,
        )?;
        // 埋め込みの中の「サイトで見る」などは、本人のブラウザーで開く。
        let home = format!("http://{host}/");
        web.add_NewWindowRequested(
            &NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let mut uri = PWSTR::null();
                    args.Uri(&mut uri)?;
                    if let Some(url) = crate::net_refs::outside(&take_pwstr(uri), &home) {
                        args.SetHandled(true)?;
                        let mut clicked = Default::default();
                        args.IsUserInitiated(&mut clicked)?;
                        if clicked.as_bool() {
                            let _ = crate::net_refs::launch(url.as_ref());
                        }
                    }
                }
                Ok(())
            })),
            &mut token,
        )?;
        // 書き出しに時間がかかると、二度目からの保存が「押していない保存」として止められる。
        web.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(|_, args| {
                if let Some(args) = args {
                    let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                    args.PermissionKind(&mut kind)?;
                    if kind == COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS {
                        args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
                    }
                }
                Ok(())
            })),
            &mut token,
        )?;
        VIEW.with(|slot| *slot.borrow_mut() = Some(view.clone()));
        let _ = ShowWindow(hwnd, SW_MAXIMIZE);
        let mut bounds = RECT::default();
        GetClientRect(hwnd, &mut bounds)?;
        view.SetBounds(bounds)?;
        view.SetIsVisible(true)?;
        crate::speech::WINDOW_OPEN.store(true, std::sync::atomic::Ordering::Relaxed);
        web.Navigate(&HSTRING::from(url))?;
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        Ok(())
    }
}

pub fn conflict(message: &str, details: &str, finish: bool) -> crate::startup::Action {
    use crate::startup::Action;
    let script = include_str!("startup-dialog.ps1");
    match crate::worker_command("powershell.exe")
        .args(["-NoProfile", "-STA", "-Command", script])
        // PowerShell 7から起動されたとき、その部品を読み込んで失敗しないようにする。
        .env_remove("PSModulePath")
        .env("THEO_MESSAGE", message)
        .env("THEO_DETAILS", details)
        .env("THEO_FINISH", finish.to_string())
        .output()
    {
        Ok(out) if out.stdout.starts_with(b"Retry") => Action::Retry,
        Ok(out) if finish && out.stdout.starts_with(b"Yes") => Action::Finish,
        Ok(out) if out.stdout.starts_with(b"Cancel") => Action::Close,
        _ => {
            alert(message);
            Action::Close
        }
    }
}

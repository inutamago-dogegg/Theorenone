use std::sync::atomic::{AtomicBool, Ordering};

pub static WINDOW_OPEN: AtomicBool = AtomicBool::new(false);

fn available(headless: bool) -> bool {
    cfg!(windows)
        && !headless
        && !cfg!(test)
        && std::env::var_os("THEORENONE_TEST_DIR").is_none()
        && WINDOW_OPEN.load(Ordering::Relaxed)
}

pub fn handle(path: &str) -> Result<Vec<u8>, String> {
    let ready = available(std::env::args().any(|arg| arg == "--headless"));
    match path {
        "/speech/ready" => Ok(if ready {
            b"yes".to_vec()
        } else {
            b"no".to_vec()
        }),
        #[cfg(windows)]
        "/speech/start" if ready && start() => Ok(b"yes".to_vec()),
        _ => Err("音声入力を開始できません".into()),
    }
}

#[cfg(windows)]
fn start() -> bool {
    use windows::Win32::UI::{
        Input::KeyboardAndMouse::*,
        WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId},
    };
    let key = |vk, flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                dwFlags: flags,
                ..Default::default()
            },
        },
    };
    let win = KEYEVENTF_EXTENDEDKEY;
    let events = [
        key(VK_LWIN, win),
        key(VK_H, Default::default()),
        key(VK_H, KEYEVENTF_KEYUP),
        key(VK_LWIN, win | KEYEVENTF_KEYUP),
    ];
    unsafe {
        if [VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN, VK_H]
            .iter()
            .any(|vk| GetAsyncKeyState(vk.0.into()) < 0)
        {
            return false;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(GetForegroundWindow(), Some(&mut pid));
        if pid != std::process::id() {
            return false;
        }
        let size = std::mem::size_of::<INPUT>() as i32;
        let sent = SendInput(&events, size);
        // Only release keys whose down event was inserted without its matching up.
        if sent == 2 {
            SendInput(&events[2..3], size);
        }
        if (1..4).contains(&sent) {
            SendInput(&events[3..], size);
        }
        sent == 4
    }
}

#[test]
fn headless_is_unavailable() {
    assert!(!available(true));
    assert!(handle("/speech/start").is_err());
}

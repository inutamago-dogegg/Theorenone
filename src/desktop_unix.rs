//! Mac・Linux版の窓。Windows版はdesktop.rs。
use std::{
    io::{Read, Write},
    os::unix::net::{UnixListener, UnixStream},
    path::PathBuf,
};
#[cfg(target_os = "linux")]
use tao::platform::unix::WindowExtUnix;
use tao::{
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::WindowBuilder,
};
#[cfg(target_os = "linux")]
use wry::WebViewBuilderExtUnix;
use wry::{NewWindowResponse, WebContext, WebViewBuilder};

fn folder() -> PathBuf {
    crate::library::root().parent().unwrap().to_owned()
}
pub fn documents() -> Option<PathBuf> {
    std::env::home_dir().map(|home| home.join("Documents"))
}
pub fn song_path(dir: &std::path::Path, name: Option<&str>) -> Option<PathBuf> {
    let dialog = rfd::FileDialog::new().set_directory(dir);
    if let Some(name) = name {
        dialog
            .add_filter(
                "Theorenone",
                &[if name.ends_with(".theopack") {
                    "theopack"
                } else {
                    "theo"
                }],
            )
            .set_file_name(name)
            .save_file()
    } else {
        dialog
            .add_filter(
                "開ける曲",
                &["theo", "theopack", "mid", "midi", "musicxml", "xml", "dawproject"],
            )
            .add_filter("Theorenone", &["theo", "theopack"])
            .add_filter("MIDI", &["mid", "midi"])
            .add_filter("すべてのファイル", &["*"])
            .pick_file()
    }
}
pub fn alert(text: &str) {
    eprintln!("{text}");
    rfd::MessageDialog::new()
        .set_level(rfd::MessageLevel::Error)
        .set_title("Theorenone")
        .set_description(text)
        .show();
}
/// 起動済みの窓があれば前面に出す。
pub fn activate() -> bool {
    let Ok(mut stream) = UnixStream::connect(folder().join("window.sock")) else {
        return false;
    };
    if stream
        .set_read_timeout(Some(std::time::Duration::from_millis(500)))
        .is_err()
    {
        return false;
    }
    let mut answer = [0];
    stream.write_all(b"1").is_ok() && stream.read_exact(&mut answer).is_ok() && answer == *b"1"
}
pub fn run(host: &str) -> Result<(), Box<dyn std::error::Error>> {
    let events = EventLoopBuilder::<bool>::with_user_event().build();
    let data = folder().join("Desktop");
    std::fs::create_dir_all(&data)?;

    // ポート17846を確保した側だけがここへ来るので、残ったソケットは前回の終了時のもの。
    let socket = folder().join("window.sock");
    let _ = std::fs::remove_file(&socket);
    let listener = UnixListener::bind(&socket)?;
    let proxy = events.create_proxy();
    let close = events.create_proxy();
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let _ = stream.set_read_timeout(Some(std::time::Duration::from_millis(500)));
            if stream.read_exact(&mut [0]).is_ok() && proxy.send_event(false).is_ok() {
                let _ = stream.write_all(b"1");
            }
        }
    });

    #[cfg(target_os = "macos")]
    let _menu = menu()?;
    let window = WindowBuilder::new()
        .with_title("Theorenone")
        .with_inner_size(tao::dpi::LogicalSize::new(1280., 800.))
        .with_maximized(true)
        .build(&events)?;
    let url = format!("http://{host}/");
    let allowed = url.clone();
    let home = url.clone();
    let mut context = WebContext::new(Some(data));
    let builder = WebViewBuilder::new_with_web_context(&mut context)
        .with_url(&url)
        .with_devtools(false)
        .with_autoplay(true)
        .with_clipboard(true)
        .with_navigation_handler(move |uri| {
            // 別窓のパネルはabout:blank、書き出しはblob:で始まる。埋め込みの中の移動もここへ来る。
            uri.starts_with(&allowed)
                || crate::net_refs::player(&uri)
                || uri == "about:blank"
                || uri.starts_with(&format!("blob:{}", allowed.trim_end_matches('/')))
        })
        .with_new_window_req_handler(move |uri, _| {
            if uri.is_empty() || uri == "about:blank" {
                NewWindowResponse::Allow
            } else {
                // 埋め込みの中の「サイトで見る」などは、本人のブラウザーで開く。
                if let Some(url) = crate::net_refs::outside(&uri, &home) {
                    let _ = crate::net_refs::launch(url.as_ref());
                }
                NewWindowResponse::Deny
            }
        })
        .with_download_started_handler(|_, path| {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "Theorenone".into());
            let mut dialog = rfd::FileDialog::new()
                .set_title("名前を付けて保存")
                .set_file_name(name);
            if let Some(folder) = path.parent() {
                dialog = dialog.set_directory(folder);
            }
            let Some(target) = dialog.save_file() else {
                return false;
            };
            // 上書きは保存画面で確認済み。WebKitは既存のファイルがあると失敗する。
            let _ = std::fs::remove_file(&target);
            *path = target;
            true
        });
    #[cfg(target_os = "linux")]
    let view = builder.build_gtk(window.default_vbox().ok_or("window")?)?;
    #[cfg(not(target_os = "linux"))]
    let view = builder.build(&window)?;

    events.run(move |event, _, flow| {
        let _ = (&view, &context);
        *flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(false) => {
                window.set_visible(true);
                window.set_minimized(false);
                window.set_focus();
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                window_id,
                ..
            } if window_id == window.id() => {
                let done = close.clone();
                let late = close.clone();
                // A stuck page must not keep the window open.
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1500));
                    let _ = late.send_event(true);
                });
                if view.evaluate_script_with_callback("window.flushSourceDraft?.() || true", move |_| {
                    let _ = done.send_event(true);
                }).is_err() {
                    let _ = close.send_event(true);
                }
            }
            Event::UserEvent(true) => {
                crate::takes::shutdown();
                crate::codex::shutdown();
                let _ = std::fs::remove_file(&socket);
                *flow = ControlFlow::Exit;
            }
            _ => {}
        }
    })
}
/// Macではメニューがないとコピーや終了のキーが効かない。
#[cfg(target_os = "macos")]
fn menu() -> Result<muda::Menu, muda::Error> {
    use muda::{Menu, PredefinedMenuItem as Item, Submenu};
    let menu = Menu::with_items(&[
        &Submenu::with_items(
            "Theorenone",
            true,
            &[
                &Item::hide(Some("Theorenoneを隠す")),
                &Item::separator(),
                &Item::quit(Some("Theorenoneを終了")),
            ],
        )?,
        &Submenu::with_items(
            "編集",
            true,
            &[
                &Item::cut(Some("切り取り")),
                &Item::copy(Some("コピー")),
                &Item::paste(Some("貼り付け")),
                &Item::select_all(Some("すべて選択")),
            ],
        )?,
    ])?;
    menu.init_for_nsapp();
    Ok(menu)
}

pub fn conflict(message: &str, details: &str, finish: bool) -> crate::startup::Action {
    use crate::startup::Action;
    use rfd::{MessageButtons, MessageDialog, MessageDialogResult};
    loop {
        let primary = if finish {
            "前のTheorenoneを終了して開く"
        } else {
            "もう一度試す"
        };
        let result = MessageDialog::new()
            .set_title("Theorenone")
            .set_description(message)
            .set_buttons(MessageButtons::YesNoCancelCustom(
                primary.into(),
                "詳しく".into(),
                "閉じる".into(),
            ))
            .show();
        match result {
            MessageDialogResult::Custom(label) if label == "詳しく" => alert(details),
            MessageDialogResult::Custom(label) if label == primary => {
                return if finish {
                    Action::Finish
                } else {
                    Action::Retry
                };
            }
            _ => return Action::Close,
        }
    }
}

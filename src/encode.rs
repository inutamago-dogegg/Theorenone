use std::{io::Write, process::Stdio};
fn encoder(format: &str) -> Result<&'static str, String> {
    Ok(match format {
        "flac" => "flac",
        "mp3" => "libmp3lame",
        "ogg" => "libvorbis",
        "aiff" => "pcm_s16be",
        "aac" | "m4a" => "aac",
        _ => return Err("未対応の形式です".into()),
    })
}

fn missing(error: std::io::Error, format: &str, rate: u32, wav: Option<&[u8]>) -> Result<Vec<u8>, String> {
    #[cfg(windows)]
    {
        if error.kind() == std::io::ErrorKind::NotFound && format == "mp3" {
            return crate::mp3_windows::run(rate, wav);
        }
        Err(format!("選んだ形式の書き出しにはFFmpegが必要です。{HELP}"))
    }
    #[cfg(not(windows))]
    {
        let _ = (error, format, rate, wav);
        Err(format!("WAV以外の書き出しにはFFmpegが必要です。{HELP}"))
    }
}

pub fn check(data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() > 64 {
        return Err("出力形式を確認してください".into());
    }
    let formats = std::str::from_utf8(data).map_err(|_| "出力形式を確認してください")?;
    let (formats, rate) = match formats {
        "mp3@44100" | "mp3" => ("mp3", 44100),
        "mp3@48000" => ("mp3", 48000),
        "mp3@88200" | "mp3@96000" => return Err("MP3 は48 kHz以下を指定してください".into()),
        _ => (formats, 44100),
    };
    let codecs = formats.split(',').map(encoder).collect::<Result<Vec<_>, _>>()?;
    let list = match crate::worker_command(crate::FFMPEG)
        .args(["-nostdin", "-hide_banner", "-encoders"])
        .output() {
        Ok(list) => list,
        Err(error) => return missing(error, formats, rate, None),
    };
    let names = String::from_utf8_lossy(&list.stdout);
    for codec in codecs {
        if !list.status.success() || !names.lines().any(|line| line.split_whitespace().nth(1) == Some(codec)) {
            return Err(format!("今のFFmpegは、選んだ形式を書き出せません。{HELP}"));
        }
    }
    Ok(Vec::new())
}

pub fn convert(format: &str, pcm: &[u8]) -> Result<Vec<u8>, String> {
    if pcm.get(..4) != Some(b"RIFF") || pcm.get(8..12) != Some(b"WAVE") {
        return Err("WAV の形式ではありません".into());
    }
    let codec = encoder(format)?;
    let mut child = match crate::worker_command(crate::FFMPEG)
        .args([
            "-v",
            "error",
            "-nostdin",
            "-protocol_whitelist",
            "pipe",
            "-f",
            "wav",
            "-i",
            "pipe:0",
            "-map",
            "0:a:0",
            "-map_metadata",
            "-1",
            "-c:a",
            codec,
        ])
        .args(if format == "m4a" {
            vec!["-movflags", "frag_keyframe+empty_moov", "-f", "mp4"]
        } else {
            vec!["-f", if format == "aac" { "adts" } else { format }]
        })
        .arg("pipe:1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn() {
        Ok(child) => child,
        Err(error) => return missing(error, format, 0, Some(pcm)),
    };
    let mut stdin = child.stdin.take().ok_or("FFmpegに音声を渡せません。書き出しをやり直してください")?;
    let output = std::thread::scope(|scope| {
        scope.spawn(move || {
            let _ = stdin.write_all(pcm);
        });
        child.wait_with_output()
    })
    .map_err(|_| "音声の変換が途中で止まりました。WAVでの書き出しをお試しください。")?;
    if !output.status.success() {
        return Err("この形式に変換できません。別の形式かWAVで書き出してください。MP3は48 kHz以下にしてください。".into());
    }
    let mut bytes = output.stdout;
    // A non-seekable pipe leaves AIFF chunk lengths at zero.
    if format == "aiff" {
        if bytes.len() < 54
            || bytes.get(38..42) != Some(b"SSND")
            || bytes.get(20..22) != Some(&[0, 2])
        {
            return Err("AIFF のヘッダーを確認できません".into());
        }
        let len = bytes.len() as u32;
        bytes[4..8].copy_from_slice(&(len - 8).to_be_bytes());
        bytes[22..26].copy_from_slice(&((len - 54) / 4).to_be_bytes());
        bytes[42..46].copy_from_slice(&(len - 46).to_be_bytes());
    }
    Ok(bytes)
}

#[cfg(windows)]
pub const HELP: &str = "https://ffmpeg.org/download.html で入手方法を確認し、ffmpeg.exeをTheorenoneと同じフォルダーに置いてください。WAVはそのまま書き出せます。";
#[cfg(not(windows))]
pub const HELP: &str = "https://ffmpeg.org/download.html で入手方法を確認し、実行ファイルのフォルダーを検索先（PATH）に追加してください。WAVはそのまま書き出せます。";

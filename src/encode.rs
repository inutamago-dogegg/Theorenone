use std::{io::Write, process::Stdio};
pub fn convert(format: &str, pcm: &[u8]) -> Result<Vec<u8>, String> {
    if pcm.get(..4) != Some(b"RIFF") || pcm.get(8..12) != Some(b"WAVE") {
        return Err("WAV の形式ではありません".into());
    }
    let codec = match format {
        "flac" => "flac",
        "mp3" => "libmp3lame",
        "ogg" => "libvorbis",
        "aiff" => "pcm_s16be",
        "aac" | "m4a" => "aac",
        _ => return Err("未対応の形式です".into()),
    };
    let mut child = crate::worker_command(crate::FFMPEG)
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
        .spawn()
        .map_err(|_| "書き出しに必要なFFmpegを起動できません。インストール先を確認してください")?;
    let mut stdin = child.stdin.take().ok_or("FFmpegに音声を渡せません。書き出しをやり直してください")?;
    let output = std::thread::scope(|scope| {
        scope.spawn(move || {
            let _ = stdin.write_all(pcm);
        });
        child.wait_with_output()
    })
    .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into_owned());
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

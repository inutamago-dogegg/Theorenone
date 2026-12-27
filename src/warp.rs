use crate::{library, media::Region};
use std::{fs, path::PathBuf};

// Assets are immutable. Keep the original ID in the score and in portable packages.
pub fn prepare(r: &Region) -> Result<(PathBuf, u32, u32), String> {
    let dir = library::root();
    let source = dir.join(format!("{}.wav", r.id));
    if r.stretch == 100 && r.shift == 0 {
        return Ok((source, r.offset, r.length));
    }
    if !r.valid() {
        return Err("素材の変換範囲が不正です".into());
    }
    let length = ((r.length as u64 * r.stretch as u64 + 50) / 100) as u32;
    let dest = dir.join(format!(
        "warp-{}-{}-{}-{}-{}.wav",
        r.id, r.offset, r.length, r.stretch, r.shift
    ));
    if !dest.is_file() {
        let temp = dir.join(format!("{}.tmp.wav", uuid::Uuid::new_v4()));
        let filter = format!(
            "atrim=start_sample={}:end_sample={},asetpts=PTS-STARTPTS,rubberband=tempo={}:pitch={},apad=whole_len={},atrim=end_sample={}",
            r.offset,
            r.offset + r.length,
            100. / r.stretch as f64,
            2_f64.powf(r.shift as f64 / 12.),
            length,
            length
        );
        let result = crate::worker_command(crate::FFMPEG)
            .args([
                "-nostdin",
                "-v",
                "error",
                "-protocol_whitelist",
                "file",
                "-f",
                "wav",
                "-i",
            ])
            .arg(source)
            .args([
                "-map",
                "0:a:0",
                "-af",
                &filter,
                "-ac",
                "2",
                "-ar",
                "44100",
                "-c:a",
                "pcm_s16le",
                "-t",
                "900",
            ])
            .arg(&temp)
            .output()
            .map_err(|_| "長さや音程を変えるには rubberband 対応のFFmpegが必要です。https://ffmpeg.org/download.html で入手方法を確認してください。長さ100%、音程±0で原音を使えます。")?;
        if !result.status.success() || hound::WavReader::open(&temp).is_err() {
            let _ = fs::remove_file(temp);
            return Err("変換できません。原音、保存先の空き容量、FFmpegの rubberband 対応を確認してください。https://ffmpeg.org/download.html".into());
        }
        if let Err(e) = fs::rename(&temp, &dest) {
            let _ = fs::remove_file(temp);
            if !dest.exists() {
                return Err(e.to_string());
            }
        }
    }
    Ok((dest, 0, length))
}

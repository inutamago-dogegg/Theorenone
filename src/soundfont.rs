use crate::library;
use rustysynth::{SoundFont, Synthesizer, SynthesizerSettings};
use serde::Deserialize;
use serde_json::json;
use std::{
    fs::File,
    io::{BufReader, Cursor},
    sync::Arc,
};
#[derive(Deserialize)]
struct Job {
    id: String,
    bank: i32,
    program: i32,
    duration: f64,
    notes: Vec<(f64, f64, u8, u8)>,
}
pub fn handle(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"sfbk") {
        let sf = SoundFont::new(&mut Cursor::new(bytes)).map_err(|e| e.to_string())?;
        let presets:Vec<_>=sf.get_presets().iter().map(|p|json!({"name":p.get_name(),"bank":p.get_bank_number(),"program":p.get_patch_number()})).collect();
        let id = uuid::Uuid::new_v4().simple().to_string();
        std::fs::create_dir_all(library::root()).map_err(|e| e.to_string())?;
        std::fs::write(library::root().join(format!("{id}.sf2")), bytes)
            .map_err(|e| e.to_string())?;
        return Ok(json!({"id":id,"presets":presets}).to_string().into_bytes());
    }
    let job: Job =
        serde_json::from_slice(bytes).map_err(|_| "SF2 ファイルまたは設定を確認してください")?;
    if job.id.len() != 32
        || !job.id.bytes().all(|x| x.is_ascii_hexdigit())
        || job.duration <= 0.
        || job.duration > 900.
        || job.notes.len() > 100000
    {
        return Err("SF2 設定が範囲外です".into());
    }
    let file = File::open(library::root().join(format!("{}.sf2", job.id)))
        .map_err(|_| "SoundFont を再指定してください")?;
    let bank = Arc::new(SoundFont::new(&mut BufReader::new(file)).map_err(|e| e.to_string())?);
    if !bank
        .get_presets()
        .iter()
        .any(|p| p.get_bank_number() == job.bank && p.get_patch_number() == job.program)
    {
        return Err("指定プリセットがありません".into());
    }
    let mut synth =
        Synthesizer::new(&bank, &SynthesizerSettings::new(44100)).map_err(|e| e.to_string())?;
    let channel = if job.bank >= 128 { 9 } else { 0 };
    synth.process_midi_message(channel, 0xB0, 0, job.bank % 128);
    synth.process_midi_message(channel, 0xC0, job.program, 0);
    let mut events = vec![];
    for (a, b, key, vel) in job.notes {
        if a < 0. || a >= b || b > job.duration || key > 127 || vel > 127 {
            return Err("音符の時刻または強さが不正です".into());
        }
        events.push(((a * 44100.) as usize, key, vel));
        events.push(((b * 44100.) as usize, key, 0));
    }
    events.sort_by_key(|e| (e.0, e.2));
    events.push(((job.duration * 44100.).round() as usize, 0, 0));
    let key = uuid::Uuid::new_v4().simple().to_string();
    let spec = hound::WavSpec {
        channels: 2,
        sample_rate: 44100,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut output = hound::WavWriter::create(library::root().join(format!("{key}.wav")), spec)
        .map_err(|e| e.to_string())?;
    let mut position = 0;
    let (mut left, mut right) = ([0f32; 4096], [0f32; 4096]);
    for (at, pitch, vel) in events {
        while position < at {
            let n = (at - position).min(left.len());
            synth.render(&mut left[..n], &mut right[..n]);
            for i in 0..n {
                for x in [left[i], right[i]] {
                    output
                        .write_sample((x.clamp(-1., 1.) * 32767.) as i16)
                        .map_err(|e| e.to_string())?
                }
            }
            position += n
        }
        if vel == 0 {
            synth.note_off(channel, pitch as i32)
        } else {
            synth.note_on(channel, pitch as i32, vel as i32)
        }
    }
    output.finalize().map_err(|e| e.to_string())?;
    Ok(json!({"id":key}).to_string().into_bytes())
}

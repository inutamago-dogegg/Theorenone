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
struct Note(f64, f64, u8, u8, #[serde(default)] f64);
#[derive(Deserialize)]
struct Job {
    id: String,
    bank: i32,
    program: i32,
    duration: f64,
    notes: Vec<Note>,
}
pub fn handle(bytes: &[u8]) -> Result<Vec<u8>, String> {
    if bytes == br#"{"catalog":true}"# {
        let root = library::root();
        std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let mut banks = Vec::new();
        for entry in std::fs::read_dir(&root)
            .map_err(|e| e.to_string())?
            .flatten()
        {
            let file = entry.file_name();
            let Some(id) = file.to_str().and_then(|s| s.strip_suffix(".bank.json")) else {
                continue;
            };
            if id.len() != 32
                || !id.bytes().all(|b| b.is_ascii_hexdigit())
                || !root.join(format!("{id}.sf2")).is_file()
            {
                continue;
            }
            let Ok(data) = std::fs::read(entry.path()) else {
                continue;
            };
            if let Ok(bank) = serde_json::from_slice::<serde_json::Value>(&data)
                && bank["id"] == id
                && bank["presets"].is_array()
            {
                banks.push(bank)
            }
        }
        return serde_json::to_vec(&banks).map_err(|e| e.to_string());
    }
    if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"sfbk") {
        let sf = SoundFont::new(&mut Cursor::new(bytes)).map_err(|e| e.to_string())?;
        let presets:Vec<_>=sf.get_presets().iter().map(|p|json!({"name":p.get_name(),"bank":p.get_bank_number(),"program":p.get_patch_number()})).collect();
        let id = uuid::Uuid::new_v4().simple().to_string();
        std::fs::create_dir_all(library::root()).map_err(|e| e.to_string())?;
        std::fs::write(library::root().join(format!("{id}.sf2")), bytes)
            .map_err(|e| e.to_string())?;
        let info = json!({"id":id,"name":sf.get_info().get_bank_name(),"presets":presets})
            .to_string()
            .into_bytes();
        std::fs::write(library::root().join(format!("{id}.bank.json")), &info)
            .map_err(|e| e.to_string())?;
        return Ok(info);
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
    let mut pool: Vec<_> = (0..16)
        .filter(|&ch| (ch == 9) == (job.bank >= 128))
        .map(|ch| {
            synth.process_midi_message(ch, 0xB0, 0, job.bank % 128);
            synth.process_midi_message(ch, 0xC0, job.program, 0);
            (ch, 0_i32, 0.0_f64)
        })
        .collect();
    let mut events = vec![];
    let mut notes = job.notes;
    notes.sort_by(|a, b| a.0.total_cmp(&b.0));
    for Note(a, b, key, vel, cents) in notes {
        if cents.abs() > 2400. {
            return Err("調律範囲外です".into());
        }
        let tuning = (cents * 81.92).round() as i32;
        let index = pool
            .iter()
            .position(|x| x.1 == tuning)
            .or_else(|| pool.iter().position(|x| x.2 <= a))
            .ok_or("SoundFontの同時調律数を超えました")?;
        let (channel, _, until) = pool[index];
        pool[index] = (channel, tuning, b.max(until));
        if a < 0. || a >= b || b > job.duration || key > 127 || vel > 127 {
            return Err("音符の時刻または強さが不正です".into());
        }
        events.push(((a * 44100.) as usize, key, vel, channel, tuning));
        events.push(((b * 44100.) as usize, key, 0, channel, tuning));
    }
    events.sort_by_key(|e| (e.0, e.2));
    events.push(((job.duration * 44100.).round() as usize, 0, 0, 0, 0));
    let key = uuid::Uuid::new_v4().simple().to_string();
    let spec = hound::WavSpec {
        channels: 2,
        sample_rate: 44100,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut output = hound::WavWriter::create(library::root().join(format!("{key}.wav")), spec)
        .map_err(|e| e.to_string())?;
    let mut peak = 0.0_f32;
    let mut energy = 0.0_f64;
    let mut position = 0;
    let (mut left, mut right) = ([0f32; 4096], [0f32; 4096]);
    let mut current = [0; 16];
    for (at, pitch, vel, channel, tuning) in events {
        while position < at {
            let n = (at - position).min(left.len());
            synth.render(&mut left[..n], &mut right[..n]);
            for i in 0..n {
                for x in [left[i], right[i]] {
                    peak = peak.max(x.abs());
                    energy += f64::from(x).powi(2);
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
            if current[channel as usize] != tuning {
                let coarse = tuning / 8192;
                let fine = 8192 + tuning % 8192;
                for (cc, v) in [
                    (101, 0),
                    (100, 2),
                    (6, 64 + coarse),
                    (100, 1),
                    (6, fine >> 7),
                    (38, fine & 127),
                    (101, 127),
                    (100, 127),
                ] {
                    synth.process_midi_message(channel, 0xB0, cc, v);
                }
                current[channel as usize] = tuning;
            }
            synth.note_on(channel, pitch as i32, vel as i32)
        }
    }
    output.finalize().map_err(|e| e.to_string())?;
    let rms = (energy / (2 * position.max(1)) as f64).sqrt();
    Ok(json!({"id":key,"peak":peak,"rms":rms})
        .to_string()
        .into_bytes())
}

//! One process-wide bank. Each bank owns its cache, so samples never cross fonts.
use crate::Note;
use rustysynth::{SoundFont, Synthesizer, SynthesizerSettings};
use std::{
    collections::{HashMap, VecDeque},
    io::BufReader,
    sync::{Arc, Mutex, OnceLock},
};

const RATE: usize = 44100;
const TAIL: usize = RATE * 5;
// Linear RMS of the original Keys oscillator over its 44100-frame gate,
// MIDI 60, velocity 80, gain 1 and centered pan, before master saturation.
const LEVEL: f32 = 0.044_218_89;
const LIMIT: usize = 128 * 1024 * 1024;
type Frame = [f32; 2];
static BANK: OnceLock<Option<Bank>> = OnceLock::new();

pub fn status(bank: Option<&Bank>) -> Vec<u8> {
    serde_json::json!({"recorded": bank.is_some()})
        .to_string()
        .into_bytes()
}

pub fn bank() -> Option<&'static Bank> {
    BANK.get_or_init(|| {
        let dir = std::env::var_os("THEORENONE_SOUNDS")
            .map(std::path::PathBuf::from)
            .or_else(|| {
                let exe = std::env::current_exe().ok()?;
                let dir = exe.parent()?;
                if cfg!(target_os = "macos") && dir.ends_with("Contents/MacOS") {
                    Some(dir.parent()?.join("Resources/sounds"))
                } else {
                    Some(dir.join("sounds"))
                }
            })?;
        let file = std::fs::File::open(dir.join("FluidR3_GM.sf2")).ok()?;
        load(BufReader::new(file))
    })
    .as_ref()
}
fn load(mut reader: impl std::io::Read) -> Option<Bank> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let font = Arc::new(SoundFont::new(&mut reader).ok()?);
        let mut synth = Synthesizer::new(&font, &SynthesizerSettings::new(RATE as i32)).ok()?;
        synth.note_on(0, 60, 80);
        let mut l = vec![0.; RATE];
        let mut r = l.clone();
        synth.render(&mut l, &mut r);
        let energy = l
            .iter()
            .chain(&r)
            .map(|&x| f64::from(x).powi(2))
            .sum::<f64>()
            / 2.;
        if !energy.is_finite() || energy <= 0. {
            return None;
        }
        Some(Bank {
            font,
            gain: LEVEL / (energy / RATE as f64).sqrt() as f32,
            cache: Mutex::default(),
        })
    }))
    .ok()
    .flatten()
}
fn program(v: u8) -> (i32, i32) {
    if v >= 141 {
        (128, [0, 8, 16, 24, 25, 32, 40, 48][usize::from(v - 141)])
    } else {
        (0, i32::from(v) - 13)
    }
}
pub fn fallback(v: u8) -> u8 {
    const GM: [u8; 128] = [
        0, 0, 0, 0, 0, 0, 0, 0, 8, 8, 8, 8, 8, 8, 8, 7, 0, 0, 0, 0, 0, 0, 0, 0, 7, 7, 7, 7, 7, 7,
        7, 7, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 7, 9, 11, 4, 4, 4, 4, 2, 2, 2, 5, 5, 5, 5, 5,
        5, 5, 5, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 10, 6, 6, 1, 1, 1, 1, 1, 1, 1, 1, 2, 2,
        2, 2, 2, 2, 2, 2, 2, 2, 8, 2, 8, 2, 2, 2, 7, 7, 9, 9, 8, 6, 4, 6, 8, 8, 8, 11, 11, 11, 11,
        12, 7, 6, 2, 6, 8, 2, 12, 12,
    ];
    match v {
        0..=12 => v,
        13..=140 => GM[usize::from(v - 13)],
        _ => 12,
    }
}

pub struct Bank {
    font: Arc<SoundFont>,
    pub gain: f32,
    cache: Mutex<Cache>,
}
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Key {
    voice: u8,
    pitch: u8,
    vel: u8,
    cents: u64,
    gate: usize,
}
#[derive(Default)]
struct Cache {
    bytes: usize,
    order: VecDeque<Key>,
    waves: HashMap<Key, Arc<[Frame]>>,
}
impl Cache {
    fn insert(&mut self, k: Key, wave: Arc<[Frame]>, limit: usize) {
        let bytes = std::mem::size_of_val(&*wave);
        if bytes > limit || self.waves.contains_key(&k) {
            return;
        }
        while self.bytes + bytes > limit {
            let old = self.order.pop_front().unwrap();
            self.bytes -= std::mem::size_of_val(&*self.waves.remove(&old).unwrap());
        }
        self.order.push_back(k);
        self.bytes += bytes;
        self.waves.insert(k, wave);
    }
}
pub struct Voice {
    key: Key,
    class: i32,
    cut: Option<usize>,
    wave: Option<Arc<[Frame]>>,
}
impl Bank {
    pub fn voice(&self, n: &Note, gate: usize) -> Option<Voice> {
        if n.voice < 13 || n.vel == 0 {
            return None;
        }
        let (bank, patch) = program(n.voice);
        let preset = self
            .font
            .get_presets()
            .iter()
            .find(|p| p.get_bank_number() == bank && p.get_patch_number() == patch)?;
        let mut found = false;
        let mut class = 0;
        for p in preset.get_regions() {
            if !p.contains(n.pitch.into(), n.vel.into()) {
                continue;
            }
            for i in self.font.get_instruments()[p.get_instrument_id()].get_regions() {
                if !i.contains(n.pitch.into(), n.vel.into()) {
                    continue;
                }
                if bank == 128 {
                    class = class.max(i.get_exclusive_class())
                }
                found = true;
            }
        }
        if !found {
            return None;
        }
        Some(Voice {
            key: Key {
                voice: n.voice,
                pitch: n.pitch,
                vel: n.vel,
                cents: n.detune.to_bits(),
                gate,
            },
            class,
            cut: None,
            wave: None,
        })
    }
    fn synthesize(&self, k: Key) -> Arc<[Frame]> {
        // The default reverb is linear, and rustysynth skips it for quiet notes.
        // Keeping it inside each note therefore equals the sound of one shared synth.
        let cfg = SynthesizerSettings::new(RATE as i32);
        let mut s = Synthesizer::new(&self.font, &cfg).unwrap();
        let (bank, patch) = program(k.voice);
        let ch = if bank == 128 { 9 } else { 0 };
        s.process_midi_message(ch, 0xc0, patch, 0);
        let tuning = (f64::from_bits(k.cents) * 81.92).round() as i32;
        let fine = 8192 + tuning % 8192;
        for (cc, value) in [
            (101, 0),
            (100, 2),
            (6, 64 + tuning / 8192),
            (100, 1),
            (6, fine >> 7),
            (38, fine & 127),
            (101, 127),
            (100, 127),
        ] {
            s.process_midi_message(ch, 0xb0, cc, value);
        }
        s.note_on(ch, k.pitch.into(), k.vel.into());
        let mut wave = Vec::with_capacity(k.gate + 4096);
        let mut quiet = 0;
        for end in [k.gate, k.gate + TAIL] {
            while wave.len() < end {
                let mut l = [0.; 1024];
                let mut r = l;
                let len = (end - wave.len()).min(l.len());
                s.render(&mut l[..len], &mut r[..len]);
                for j in 0..len {
                    wave.push([l[j], r[j]]);
                    if l[j].abs().max(r[j].abs()) < 1e-6 {
                        quiet += 1
                    } else {
                        quiet = 0
                    }
                }
                if end > k.gate && quiet >= 4096 {
                    break;
                }
            }
            s.note_off(ch, k.pitch.into());
        }
        wave.into()
    }
    pub fn prepare(&self, voices: &mut [&mut Voice], work: &mut usize) -> Result<(), String> {
        let mut jobs = Vec::new();
        let mut batch_frames = 0;
        let mut found = HashMap::new();
        {
            let cache = self.cache.lock().unwrap();
            for v in voices.iter() {
                let k = v.key;
                if k.gate > RATE * 900 {
                    return Err("音符の長さは15分以内にしてください".into());
                }
                if let std::collections::hash_map::Entry::Vacant(e) = found.entry(k) {
                    // Bound even a cold burst of distinct short notes before allocation.
                    batch_frames += k.gate + TAIL;
                    *work += k.gate;
                    if batch_frames > 64 * 1024 * 1024 || *work > 500_000_000 {
                        return Err("音数が多すぎます。トラックを分けてください".into());
                    }
                    let hit = cache.waves.get(&k).cloned();
                    if hit.is_none() {
                        jobs.push((k, None))
                    }
                    e.insert(hit);
                }
            }
        }
        let workers = std::thread::available_parallelism()
            .map_or(1, usize::from)
            .min(8);
        if jobs.len() < 2 || workers == 1 {
            for (k, w) in &mut jobs {
                *w = Some(self.synthesize(*k))
            }
        } else {
            std::thread::scope(|scope| {
                let size = jobs.len().div_ceil(workers);
                for chunk in jobs.chunks_mut(size) {
                    scope.spawn(move || {
                        for (k, w) in chunk {
                            *w = Some(self.synthesize(*k))
                        }
                    });
                }
            });
        }
        let mut cache = self.cache.lock().unwrap();
        for (k, w) in jobs {
            let wave = w.unwrap();
            cache.insert(k, wave.clone(), LIMIT);
            found.insert(k, Some(wave));
        }
        for (key, wave) in found.iter() {
            *work += wave.as_ref().unwrap().len() - key.gate;
        }
        if *work > 500_000_000 {
            return Err("音数が多すぎます。トラックを分けてください".into());
        }
        for v in voices {
            v.wave = found[&v.key].clone()
        }
        Ok(())
    }
}
impl Voice {
    pub fn limit(
        &mut self,
        start: usize,
        track: u8,
        next: &mut HashMap<(u8, i32), usize>,
    ) -> usize {
        let mut end = start + self.key.gate + TAIL;
        if self.class != 0 {
            self.cut = next.insert((track, self.class), start);
            if let Some(at) = self.cut {
                end = end.min(at + 64)
            }
        }
        end
    }
    pub fn pending(&self) -> bool {
        self.wave.is_none()
    }
    pub fn end(&self, start: usize) -> usize {
        start + self.wave.as_ref().unwrap().len()
    }
    pub fn mix(&self, bus: &mut Frame, i: usize, pos: f64, gain: Frame) {
        let wave = self.wave.as_ref().unwrap();
        let idx = pos as usize;
        let Some(mut pair) = wave.get(idx).copied() else {
            return;
        };
        let frac = pos.fract() as f32;
        if frac != 0. {
            let next = wave.get(idx + 1).copied().unwrap_or_default();
            for c in 0..2 {
                pair[c] += frac * (next[c] - pair[c])
            }
        }
        let fade = self
            .cut
            .map_or(1., |at| 1. - (i.saturating_sub(at) as f32 / 64.).min(1.));
        for c in 0..2 {
            bus[c] += pair[c] * gain[c] * fade;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Plan;

    fn chunk(id: &[u8; 4], data: Vec<u8>) -> Vec<u8> {
        [id.as_slice(), &(data.len() as u32).to_le_bytes(), &data].concat()
    }
    fn words(values: &[u16]) -> Vec<u8> {
        values.iter().flat_map(|v| v.to_le_bytes()).collect()
    }
    fn fixture() -> Bank {
        let mut pd = b"pdta".to_vec();
        let mut presets = vec![0; 38 * 3];
        presets[38 + 22] = 128;
        presets[38 + 24] = 1;
        presets[76 + 24] = 2;
        let mut inst = vec![0; 66];
        inst[42] = 1;
        inst[64] = 2;
        let mut header = vec![0; 92];
        for (at, v) in [(24, 1000u32), (28, 100), (32, 900), (36, 44100)] {
            header[at..at + 4].copy_from_slice(&v.to_le_bytes())
        }
        header[40] = 60;
        header[44] = 1;
        let mut generators = vec![];
        for class in [0, 7] {
            generators.extend(words(&[
                // No chorus: its sweep restarts with each note, unlike one shared synth.
                15,
                0,
                16,
                100,
                38,
                (-1200i16) as u16,
                54,
                1,
                57,
                class,
                53,
                0,
            ]));
        }
        generators.extend([0; 4]);
        for (id, bytes) in [
            (b"phdr", presets),
            (b"pbag", words(&[0, 0, 1, 0, 2, 0])),
            (b"pmod", vec![0; 10]),
            (b"pgen", words(&[41, 0, 41, 1, 0, 0])),
            (b"inst", inst),
            (b"ibag", words(&[0, 0, 6, 0, 12, 0])),
            (b"imod", vec![0; 10]),
            (b"igen", generators),
            (b"shdr", header),
        ] {
            pd.extend(chunk(id, bytes))
        }
        let mut sd = b"sdta".to_vec();
        sd.extend(chunk(
            b"smpl",
            (0..1100)
                .flat_map(|i| {
                    ((12000. * (std::f64::consts::TAU * i as f64 / 100.).sin()) as i16)
                        .to_le_bytes()
                })
                .collect(),
        ));
        let mut data = b"sfbk".to_vec();
        for list in [b"INFO".to_vec(), sd, pd] {
            data.extend(chunk(b"LIST", list))
        }
        load(std::io::Cursor::new(chunk(b"RIFF", data))).unwrap()
    }
    fn note(voice: u8, pitch: u8, start: u32) -> Note {
        Note {
            voice,
            pitch,
            start,
            len: 2048,
            track: 0,
            gain: 1.,
            vel: 80,
            pan: 0.,
            detune: 0.,
        }
    }
    fn plan(notes: Vec<Note>) -> Plan {
        let mut p: Plan =
            serde_json::from_str(r#"{"bpm":120,"beats":4,"end":6144,"notes":[]}"#).unwrap();
        p.notes = notes;
        p
    }
    fn pcm(p: &Plan, bank: Option<&Bank>, from: u32, to: u32) -> Vec<f32> {
        let bytes = p.render_bank(from, to, false, true, bank).unwrap();
        bytes[44..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|x| i16::from_le_bytes([x[0], x[1]]) as f32 / 32767.)
            .collect()
    }
    #[test]
    fn mapping_and_missing() {
        for v in 13..=140 {
            assert_eq!(program(v), (0, i32::from(v) - 13))
        }
        for (v, p) in (141..=148).zip([0, 8, 16, 24, 25, 32, 40, 48]) {
            assert_eq!(program(v), (128, p));
            assert_eq!(fallback(v), 12)
        }
        assert!(!plan(vec![note(149, 60, 0)]).valid());
        assert!(plan(vec![note(148, 60, 0)]).valid());
        assert!(load(&b"bad"[..]).is_none());
        for (v, old) in [(13, 0), (46, 3), (141, 12), (90, 10)] {
            assert_eq!(
                pcm(&plan(vec![note(v, 60, 0)]), None, 0, 240),
                pcm(&plan(vec![note(old, 60, 0)]), None, 0, 240)
            );
        }
        assert_eq!(status(None), br#"{"recorded":false}"#);
        assert_eq!(status(Some(&fixture())), br#"{"recorded":true}"#);
    }
    #[test]
    fn legacy_strip() {
        use sha2::{Digest, Sha256};
        let p = plan(
            (0..13)
                .map(|v| Note {
                    len: 12,
                    vel: 127,
                    ..note(v, 69, 0)
                })
                .collect(),
        );
        let bytes = p.render_output(0, 12, false, true).unwrap();
        // Independent Node evaluation of the original 13 oscillators, 275 stereo frames.
        assert_eq!(
            Sha256::digest(bytes)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>(),
            "0611dcf5941a8444f19ae2bc50317e61ee36ee7158d09e83d88c5145f8789b07"
        );
    }
    #[test]
    fn cold_chord_and_warm_cache_match() {
        let bank = fixture();
        let mut p = plan((60..68).map(|pitch| note(13, pitch, 0)).collect());
        let cold = pcm(&p, Some(&bank), 0, 2048);
        assert_eq!(cold, pcm(&p, Some(&bank), 0, 2048));
        *bank.cache.lock().unwrap() = Cache::default();
        for n in &p.notes {
            let mut v = bank.voice(n, 47040).unwrap();
            bank.prepare(&mut [&mut v], &mut 0).unwrap();
        }
        assert_eq!(cold, pcm(&p, Some(&bank), 0, 2048));
        for cc in [120, 123] {
            p.controls = Some(vec![(512, 0, 0, cc, 0)]);
            let stopped = pcm(&p, Some(&bank), 0, 2048);
            assert_eq!(cold[..23520], stopped[..23520]);
            assert_ne!(cold[23520..], stopped[23520..]);
        }
    }
    #[test]
    fn release_seek_pitch_and_eviction() {
        let bank = fixture();
        let mut p = plan(vec![note(13, 60, 0), note(13, 62, 4096)]);
        let full = pcm(&p, Some(&bank), 0, 6144);
        let part = pcm(&p, Some(&bank), 2048, 6144);
        assert_eq!(part, full[94080..]);
        assert!(part[..2048].iter().any(|x| x.abs() > 0.01));
        let late = pcm(&p, Some(&bank), 4096, 6144);
        let peak = late
            .iter()
            .zip(&full[188160..])
            .map(|(a, b)| (a - b).abs())
            .fold(0f32, f32::max);
        assert!(peak < 0.003, "seek peak {peak}");
        let original = bank.voice(&p.notes[0], 47040).unwrap().key;
        let wave = bank.synthesize(original);
        let mut cache = Cache::default();
        let limit = std::mem::size_of_val(&*wave);
        cache.insert(original, wave.clone(), limit);
        cache.insert(
            Key {
                pitch: 61,
                ..original
            },
            wave.clone(),
            limit,
        );
        assert!(!cache.waves.contains_key(&original));
        assert_eq!(wave, bank.synthesize(original));
        let crossings = |samples: &[f32]| {
            samples
                .as_chunks::<2>()
                .0
                .iter()
                .take(22050)
                .map(|x| x[0])
                .collect::<Vec<_>>()
                .windows(2)
                .filter(|x| x[0] < 0. && x[1] >= 0.)
                .count()
        };
        p.notes[0].detune = 1200.;
        let high = pcm(&p, Some(&bank), 0, 2048);
        assert!(crossings(&high) > crossings(&full) * 18 / 10);
        p.notes[0].detune = 0.;
        p.controls = Some(vec![(0, 0, 1, 0, 16383)]);
        assert!(crossings(&pcm(&p, Some(&bank), 0, 2048)) > crossings(&full));
    }

    // The same default synth, channel selection and note-off ordering as soundfont.rs.
    fn comparison(bank: &Bank, v: u8, keys: [u8; 2], vel: u8) -> f64 {
        let (b, patch) = program(v);
        let ch = if b == 128 { 9 } else { 0 };
        let mut s = Synthesizer::new(&bank.font, &SynthesizerSettings::new(44100)).unwrap();
        s.process_midi_message(ch, 0xc0, patch, 0);
        let mut expected = vec![];
        for j in 0..3 {
            if j > 0 {
                s.note_off(ch, keys[j - 1].into())
            }
            if j < 2 {
                s.note_on(ch, keys[j].into(), vel.into())
            }
            let mut l = vec![0.; 47040];
            let mut r = l.clone();
            s.render(&mut l, &mut r);
            expected.extend(
                l.into_iter()
                    .zip(r)
                    .flat_map(|(a, b)| [a * bank.gain, b * bank.gain]),
            );
        }
        let p = plan(vec![
            Note {
                vel,
                ..note(v, keys[0], 0)
            },
            Note {
                vel,
                ..note(v, keys[1], 2048)
            },
        ]);
        let actual = pcm(&p, Some(bank), 0, 6144);
        assert_eq!(actual.len(), expected.len());
        let mut err = 0.;
        let mut energy = 0.;
        for (a, b) in actual.iter().zip(expected) {
            err += f64::from(a - b).powi(2);
            energy += f64::from(b).powi(2);
        }
        assert!(energy > 0.);
        10. * (err / energy).log10()
    }
    #[test]
    fn default_effects_velocity_retrigger_and_choke() {
        let bank = fixture();
        // Before the shortest chorus delay and the first comb return, the
        // attack follows the synth's velocity law, without another vel/127.
        let attack = |vel| {
            let p = plan(vec![Note {
                vel,
                ..note(13, 60, 0)
            }]);
            pcm(&p, Some(&bank), 0, 4)[..128]
                .iter()
                .map(|x| x * x)
                .sum::<f32>()
                .sqrt()
        };
        assert!((attack(48) / attack(96) - 0.25).abs() < 0.01);
        for vel in [80, 112] {
            let db = comparison(&bank, 13, [60, 60], vel);
            assert!(db < -18., "{vel}: {db} dB");
        }
        let db = comparison(&bank, 141, [46, 42], 80);
        assert!(db < -18., "hats: {db} dB");
        let mut group = HashMap::new();
        let mut hat = bank.voice(&note(141, 46, 0), 47040).unwrap();
        assert_eq!(hat.class, 7);
        hat.limit(2000, 0, &mut group);
        assert!(hat.limit(1000, 1, &mut group) > 2064);
        assert_eq!(hat.limit(0, 0, &mut group), 2064);
    }
    #[test]
    #[ignore = "requires THEORENONE_SOUNDS"]
    fn fluid_comparison() {
        let bank = bank().unwrap();
        assert_eq!(
            crate::api("/sounds", b"ignored").unwrap(),
            status(Some(bank))
        );
        println!("Piano RMS multiplier {}", bank.gain);
        for (v, keys) in [
            (13, [60, 60]),
            (46, [40, 40]),
            (141, [46, 42]),
            (24, [60, 64]),
        ] {
            println!("{v} {keys:?}: {} dB", comparison(bank, v, keys, 80));
        }
    }
    #[test]
    #[ignore = "requires THEORENONE_SOUNDS and release mode"]
    fn timing() {
        let bank = bank().unwrap();
        for voices in [[0, 3, 12, 8], [13, 46, 141, 24]] {
            let time = |p: &Plan, end| {
                let start = std::time::Instant::now();
                std::hint::black_box(p.render_output(0, end, false, false).unwrap());
                start.elapsed()
            };
            *bank.cache.lock().unwrap() = Cache::default();
            let single = plan(vec![note(voices[0], 60, 0)]);
            let first = time(&single, 2048);
            let second = time(&single, 2048);
            let mut song = plan(
                (0..2400)
                    .map(|i| {
                        let track = (i % 8) as u8;
                        Note {
                            track,
                            len: 960,
                            vel: 60 + ((i / 8) % 40) as u8,
                            ..note(
                                voices[track as usize % 4],
                                36 + ((i / 8 + track as u32) % 32) as u8,
                                i / 8 * 1152,
                            )
                        }
                    })
                    .collect(),
            );
            song.end = 345600;
            let preview = time(&song, 7680);
            let full = time(&song, song.end);
            song.notes[0].pitch = 78;
            let edit = time(&song, 7680);
            println!(
                "{voices:?} first {first:?} second {second:?} 4s {preview:?} 180s {full:?} edit {edit:?}"
            );
        }
    }
}

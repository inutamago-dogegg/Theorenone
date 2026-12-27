use base64::{Engine, engine::general_purpose::URL_SAFE};
use midly::{Format, MetaMessage as Meta, MidiMessage as Msg, Smf, Timing, TrackEventKind as Kind};
use serde::Serialize;
use std::collections::{BTreeMap, VecDeque};

#[derive(Serialize)]
struct Event {
    start: u32,
    len: u32,
    pitch: u8,
    vel: u8,
}

pub fn read(bytes: &[u8]) -> Result<Vec<u8>, String> {
    read_sequence(bytes, None)
}
pub fn read_sequence(bytes: &[u8], sequence: Option<usize>) -> Result<Vec<u8>, String> {
    // Restrict a short final track to available bytes without changing midi_original.
    let mut fixed = None;
    let mut offset = 0usize;
    while let Some(header) = bytes.get(offset..offset + 8) {
        let size = u32::from_be_bytes(header[4..8].try_into().unwrap()) as usize;
        offset += 8;
        if size > bytes.len() - offset {
            if &header[..4] == b"MTrk" {
                let mut copy = bytes.to_vec();
                copy[offset - 4..offset]
                    .copy_from_slice(&((bytes.len() - offset) as u32).to_be_bytes());
                fixed = Some(copy);
            }
            break;
        }
        offset += size;
    }
    let smf = Smf::parse(fixed.as_deref().unwrap_or(bytes))
        .map_err(|_| "MIDI ファイルを読み取れません")?;
    if smf.header.format == Format::Sequential {
        let Some(i) = sequence else {
            let sequences:Vec<_>=smf.tracks.iter().enumerate().map(|(i,t)|{
let raw=t.iter().find_map(|e|if let Kind::Meta(Meta::TrackName(name))=e.kind{Some(name)}else{None});
let name=raw.and_then(|s|std::str::from_utf8(s).ok());
let notes=t.iter().filter(|e|matches!(e.kind,Kind::Midi{message:Msg::NoteOn{vel,..},..} if vel.as_int()>0)).count();
serde_json::json!({"index":i,"name":name,"nameBytes":raw,"notes":notes})
}).collect();
            return Ok(serde_json::json!({"sequences":sequences})
                .to_string()
                .into_bytes());
        };
        let mut single = Smf::new(midly::Header::new(Format::SingleTrack, smf.header.timing));
        single.tracks.push(
            smf.tracks
                .into_iter()
                .nth(i)
                .ok_or("シーケンス番号が不正です")?,
        );
        let mut data = vec![];
        single.write_std(&mut data).map_err(|e| e.to_string())?;
        return read(&data);
    }
    let Timing::Metrical(ppq) = smf.header.timing else {
        return Err("SMPTE 時間には未対応です".into());
    };
    let resolution = ppq.as_int() as u64;
    if resolution == 0 {
        return Err("PPQ が不正です".into());
    }
    let mut controls = vec![];
    let mut tempos = BTreeMap::new();
    let mut beats = None;
    let mut meters = BTreeMap::new();
    let mut tracks = vec![];
    let mut channels = vec![];
    let mut names = vec![];
    let mut split = vec![];
    let mut first_programs = vec![];
    let mut changed = false;
    let mut notices = vec![];
    let mut repaired = 0;
    let mut truncated = fixed.is_some()
        || bytes
            .get(10..12)
            .is_some_and(|b| u16::from_be_bytes([b[0], b[1]]) as usize > smf.tracks.len());
    let mut end = 0;
    let mut count = 0;
    for track in smf.tracks {
        truncated |= !matches!(
            track.last().map(|e| e.kind),
            Some(Kind::Meta(Meta::EndOfTrack))
        );
        let mut name = &[][..];
        let mut programs = [None; 16];
        let mut first = [None; 16];
        let mut started = [None; 16];
        let mut absolute = 0u64;
        let mut held: BTreeMap<(u8, u8), VecDeque<(u32, u8)>> = BTreeMap::new();
        let mut parts: BTreeMap<u8, Vec<Event>> = BTreeMap::new();
        for e in track {
            absolute += e.delta.as_int() as u64;
            let tick = (absolute * 960 + resolution / 2) / resolution;
            if tick > 20_000_000 {
                return Err("MIDI の長さが上限を超えています".into());
            }
            let tick = tick as u32;
            end = end.max(tick);
            match e.kind {
                Kind::Meta(Meta::TrackName(raw)) if name.is_empty() => name = raw,
                Kind::Meta(Meta::Tempo(us)) => {
                    let value = us.as_int().clamp(200000, 2000000);
                    if value != us.as_int() {
                        let notice = format!("範囲外のテンポを{} BPMにしました", 60000000 / value);
                        if !notices.contains(&notice) {
                            notices.push(notice);
                        }
                    }
                    tempos.insert(tick, value);
                }
                Kind::Meta(Meta::TimeSignature(n, d, _, _)) => {
                    let width = 3840.0 * f64::from(n) / 2_f64.powi(i32::from(d));
                    let (nn, dd) = (1u8..=4)
                        .flat_map(|power| (1u8..=12).map(move |num| (num, power)))
                        .min_by_key(|&(num, power)| {
                            (
                                ((3840.0 * f64::from(num) / 2_f64.powi(i32::from(power)) - width)
                                    .abs()
                                    * 1000.) as u64,
                                power.abs_diff(d),
                            )
                        })
                        .unwrap();
                    if (nn, dd) != (n, d) {
                        let notice = format!("{}拍の拍子を{}/{}にしました", n, nn, 1u8 << dd);
                        if notices.len() < 4 && !notices.contains(&notice) {
                            notices.push(notice);
                        }
                    }
                    let (n, d) = (nn, dd);
                    if tick == 0 {
                        beats = Some((n, d))
                    } else {
                        meters.insert(tick, (n, 1u8 << d));
                    }
                }
                Kind::Midi { channel, message } => {
                    let ch = channel.as_int();
                    match message {
                        Msg::NoteOn { key, vel } if vel.as_int() > 0 => {
                            if started[ch as usize].is_none() {
                                started[ch as usize] = Some(tick);
                                first[ch as usize] = programs[ch as usize];
                            }
                            count += 1;
                            if count > 100000 {
                                return Err("音符数の上限を超えています".into());
                            }
                            held.entry((ch, key.as_int()))
                                .or_default()
                                .push_back((tick, vel.as_int()))
                        }
                        Msg::NoteOff { key, .. } | Msg::NoteOn { key, .. } => {
                            if let Some((start, vel)) = held
                                .get_mut(&(ch, key.as_int()))
                                .and_then(VecDeque::pop_front)
                            {
                                parts.entry(ch).or_default().push(Event {
                                    start,
                                    len: (tick - start).max(1),
                                    pitch: key.as_int(),
                                    vel,
                                })
                            }
                        }
                        other => {
                            let (kind, param, value) = match other {
                                Msg::Controller { controller, value } => {
                                    (0, controller.as_int(), value.as_int() as u16)
                                }
                                Msg::PitchBend { bend } => (1, 0, bend.0.as_int()),
                                Msg::Aftertouch { key, vel } => {
                                    (2, key.as_int(), vel.as_int() as u16)
                                }
                                Msg::ChannelAftertouch { vel } => (3, 0, vel.as_int() as u16),
                                Msg::ProgramChange { program } => {
                                    let i = ch as usize;
                                    if started[i] == Some(tick) && first[i].is_none() {
                                        first[i] = Some(0);
                                    }
                                    changed |= ch != 9
                                        && started[i].is_some()
                                        && first[i].unwrap_or(0) != program.as_int();
                                    programs[i] = Some(program.as_int());
                                    (4, 0, program.as_int() as u16)
                                }
                                _ => unreachable!(),
                            };
                            if controls.len() >= 100000 {
                                return Err("MIDI制御イベントは10万件までです".into());
                            }
                            controls.push((tick, ch, kind, param, value));
                        }
                    }
                }
                _ => {}
            }
        }
        for ((ch, pitch), queue) in held {
            if queue.is_empty() {
                continue;
            }
            let notes = parts.entry(ch).or_default();
            // Unmatched starts may precede the last matched release of the same key.
            let mut pending = queue.into_iter().peekable();
            while let Some((start, vel)) = pending.next() {
                let len = pending.peek().map_or(0, |next| (next.0 - start).max(1));
                notes.push(Event {
                    start,
                    len,
                    pitch,
                    vel,
                });
                repaired += 1;
            }
        }
        for (&ch, notes) in &mut parts {
            notes.sort_by_key(|n| n.start);
            let mut last = [None::<usize>; 128];
            for i in 0..notes.len() {
                let pitch = notes[i].pitch as usize;
                if notes[i].len == 0 {
                    if let Some(j) = last[pitch] {
                        let stop = notes[j].start + notes[j].len;
                        if stop > notes[i].start {
                            notes[j].len = (notes[i].start - notes[j].start).max(1);
                            notes[i].len = stop - notes[i].start;
                        }
                    }
                }
                last[pitch] = Some(i);
            }
            names.push(name);
            first_programs.push(first[ch as usize]);
        }
        split.extend(std::iter::repeat_n(parts.len() > 1, parts.len()));
        channels.extend(parts.keys().copied());
        tracks.extend(parts.into_values());
    }
    if tracks.is_empty() {
        return Err("音符が見つかりません".into());
    }
    for note in tracks.iter_mut().flatten().filter(|n| n.len == 0) {
        note.len = (end - note.start).max(1);
    }
    if truncated {
        notices.push("ファイルの終わりが欠けているため読めた所まで使いました".into());
    }
    if repaired > 0 {
        notices.push(format!("終わりのない音を{}個補いました", repaired));
    }
    let (beats, power) = beats.unwrap_or((4, 2));
    let meters: Vec<_> = meters
        .into_iter()
        .map(|(tick, (n, d))| (tick, n, d))
        .collect();
    let bpm = (60000000.0 / (*tempos.get(&0).unwrap_or(&500000) as f64)).round() as u32;
    let tempos: Vec<_> = tempos
        .into_iter()
        .map(|(tick, us)| serde_json::json!({"tick":tick,"us":us}))
        .collect();
    Ok(serde_json::to_vec(&serde_json::json!({
        "names": names, "split": split, "firstPrograms": first_programs,
        "changed": changed, "notices": notices, "controls": controls,
        "meters": meters, "tracks": tracks, "original": URL_SAFE.encode(bytes),
        "channels": channels, "bpm": bpm, "beats": beats,
        "denominator": 1u32 << power, "tempos": tempos, "end": end
    }))
    .unwrap())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(tracks: &[&[u8]]) -> Vec<u8> {
        let mut bytes = b"MThd\0\0\0\x06\0\x01".to_vec();
        bytes.extend((tracks.len() as u16).to_be_bytes());
        bytes.extend(960u16.to_be_bytes());
        for track in tracks {
            bytes.extend(b"MTrk");
            bytes.extend((track.len() as u32).to_be_bytes());
            bytes.extend_from_slice(track);
        }
        bytes
    }

    fn load(bytes: &[u8]) -> serde_json::Value {
        serde_json::from_slice(&read(bytes).unwrap()).unwrap()
    }

    #[test]
    fn channels_names_controls_and_repairs() {
        let name = [0, 255, 3, 6, 0x83, 0x73, 0x83, 0x41, 0x83, 0x6d];
        let mut part = name.to_vec();
        part.extend([
            0, 192, 40, 0, 176, 7, 64, 0, 176, 10, 127, 0, 144, 60, 90, 0, 153, 39, 90, 10, 144,
            60, 90, 10, 192, 8, 10, 255, 47, 0,
        ]);
        let empty = [0, 255, 47, 0];
        let bytes = file(&[&empty, &part, &part]);
        let data = load(&bytes);
        assert_eq!(data["names"][0], serde_json::json!(&name[4..]));
        assert_eq!(data["names"][0], data["names"][2]);
        assert_eq!(data["channels"], serde_json::json!([0, 9, 0, 9]));
        assert_eq!(data["split"][0], true);
        assert_eq!(data["firstPrograms"][0], 40);
        assert_eq!(data["changed"], true);
        assert_eq!(data["tracks"][0][0]["len"], 10);
        assert_eq!(data["tracks"][0][1]["len"], 20);
        assert_eq!(data["tracks"][1][0]["pitch"], 39);
        assert_eq!(data["controls"][1], serde_json::json!([0, 0, 0, 7, 64]));
        assert_eq!(data["controls"][2], serde_json::json!([0, 0, 0, 10, 127]));
        assert_eq!(data["original"], URL_SAFE.encode(&bytes));
        assert!(read(&file(&[&empty])).is_err());
    }

    #[test]
    fn truncated_tail_and_unusual_clock() {
        let mut bytes = file(&[&[
            0, 255, 81, 3, 1, 134, 160, 0, 255, 88, 4, 14, 3, 24, 8, 0, 144, 60, 80, 30, 128, 60,
            0, 0, 255, 47, 0,
        ]]);
        bytes.truncate(bytes.len() - 2);
        let data = load(&bytes);
        assert_eq!(data["bpm"], 300);
        assert_eq!(data["beats"], 7);
        assert_eq!(data["denominator"], 4);
        assert_eq!(data["tracks"][0][0]["len"], 30);
        assert_eq!(data["notices"].as_array().unwrap().len(), 3);
        // The kept original must still open when the song is written out again.
        let mut plan: crate::Plan = serde_json::from_value(serde_json::json!({
            "bpm": 300, "end": 1920, "notes": [], "original": data["original"],
        }))
        .unwrap();
        assert!(plan.midi().is_ok());
        plan.track_names = vec!["A".into(), "B".into()];
        assert!(plan.midi().is_ok());
    }
}

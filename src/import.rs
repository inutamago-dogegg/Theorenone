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
    let smf = Smf::parse(bytes).map_err(|_| "MIDI ファイルを読み取れません")?;
    if smf.header.format == Format::Sequential {
        return Err("独立シーケンス形式には未対応です".into());
    }
    let Timing::Metrical(ppq) = smf.header.timing else {
        return Err("SMPTE 時間には未対応です".into());
    };
    let resolution = ppq.as_int() as u64;
    if resolution == 0 {
        return Err("PPQ が不正です".into());
    }
    let mut bpm = None;
    let mut beats = None;
    let mut tracks = vec![];
    let mut end = 0;
    let mut count = 0;
    for track in smf.tracks {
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
                Kind::Meta(Meta::Tempo(us)) => {
                    if us.as_int() == 0 {
                        return Err("テンポが不正です".into());
                    }
                    let value = (60_000_000.0 / us.as_int() as f64).round() as u32;
                    if !(30..=300).contains(&value)
                        || bpm.unwrap_or(120) != value && (tick > 0 || bpm.is_some())
                    {
                        return Err("単一テンポ 30〜300 BPM のみ読み込めます".into());
                    }
                    bpm = Some(value)
                }
                Kind::Meta(Meta::TimeSignature(n, d, _, _)) => {
                    if d != 2
                        || !(1..=12).contains(&n)
                        || beats.unwrap_or(4) != n && (tick > 0 || beats.is_some())
                    {
                        return Err("固定拍子 1/4〜12/4 のみ読み込めます".into());
                    }
                    beats = Some(n)
                }
                Kind::Midi { channel, message } => {
                    let ch = channel.as_int();
                    match message {
                        Msg::NoteOn { key, vel } if vel.as_int() > 0 => {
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
                        _ => {}
                    }
                }
                _ => {}
            }
        }
        if held.values().any(|v| !v.is_empty()) {
            return Err("離鍵情報が不足しています".into());
        }
        tracks.extend(parts.into_values());
    }
    if tracks.is_empty() {
        return Err("音符が見つかりません".into());
    }
    Ok(serde_json::to_vec(&serde_json::json!({"tracks":tracks,"bpm":bpm.unwrap_or(120),"beats":beats.unwrap_or(4),"end":end})).unwrap())
}

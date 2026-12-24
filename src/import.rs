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
    let smf = Smf::parse(bytes).map_err(|_| "MIDI ファイルを読み取れません")?;
    if smf.header.format == Format::Sequential {
        let Some(i) = sequence else {
            let sequences:Vec<_>=smf.tracks.iter().enumerate().map(|(i,t)|{
let name=t.iter().find_map(|e|if let Kind::Meta(Meta::TrackName(name))=e.kind{Some(String::from_utf8_lossy(name).into_owned())}else{None});
let notes=t.iter().filter(|e|matches!(e.kind,Kind::Midi{message:Msg::NoteOn{vel,..},..} if vel.as_int()>0)).count();
serde_json::json!({"index":i,"name":name,"notes":notes})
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
                    if !(200000..=2000000).contains(&us.as_int()) {
                        return Err("30〜300 BPM の範囲外です".into());
                    }
                    tempos.insert(tick, us.as_int());
                }
                Kind::Meta(Meta::TimeSignature(n, d, _, _)) => {
                    if !(1..=4).contains(&d) || !(1..=12).contains(&n) {
                        return Err("拍子変更または非対応の拍子です".into());
                    }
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
                                Msg::ProgramChange { program } => (4, 0, program.as_int() as u16),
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
        if held.values().any(|v| !v.is_empty()) {
            return Err("離鍵情報が不足しています".into());
        }
        channels.extend(parts.keys().copied());
        tracks.extend(parts.into_values());
    }
    if tracks.is_empty() {
        return Err("音符が見つかりません".into());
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
    Ok(serde_json::to_vec(&serde_json::json!({"controls":controls,"meters":meters,"tracks":tracks,"original":URL_SAFE.encode(bytes),"channels":channels,"bpm":bpm,"beats":beats,"denominator":1u32<<power,"tempos":tempos,"end":end})).unwrap())
}

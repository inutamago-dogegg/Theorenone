#![cfg_attr(windows, windows_subsystem = "windows")]
const FFMPEG: &str = if cfg!(windows) {
    "ffmpeg.exe"
} else {
    "ffmpeg"
};
fn worker_command(program: impl AsRef<std::ffi::OsStr>) -> std::process::Command {
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut command = std::process::Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    command
}

#[cfg(windows)]
mod desktop;
#[cfg(not(windows))]
#[path = "desktop_unix.rs"]
mod desktop;
mod performance;
mod recorded;
mod separate;
mod soundfont;
use base64::{Engine, engine::general_purpose::URL_SAFE};
mod codex;
mod keys;
mod control;
mod encode;
#[cfg(windows)]
mod mp3_windows;
mod import;
mod library;
mod media;
mod mixer;
mod space;
mod song_number;
mod song_volume;
mod native;
mod speech;
mod sampler;
mod synth;
mod warp;
use midly::{MetaMessage as Meta, MidiMessage as Msg, Smf, TrackEvent, TrackEventKind as Kind};
use serde::Deserialize;
use std::io::{Cursor, Read};
use tiny_http::{Header, Response, Server};

#[derive(Deserialize)]
struct Note {
    start: u32,
    len: u32,
    pitch: u8,
    #[serde(default)]
    detune: f64,
    vel: u8,
    track: u8,
    voice: u8,
    gain: f32,
    pan: f32,
}
#[derive(Deserialize)]
struct Tempo {
    tick: u32,
    us: u32,
}
fn four() -> u8 {
    4
}
type ControlEvent = (u32, u8, u8, u8, u16);
#[derive(Deserialize)]
struct Plan {
    #[serde(default)]
    song_volume: Option<u8>,
    #[serde(default)]
    meters: Vec<(u32, u8, u8)>,
    #[serde(default)]
    original: String,
    #[serde(default)]
    midi_channels: Vec<u8>,
    #[serde(default)]
    track_names: Vec<String>,
    #[serde(default)]
    track_name_bytes: Vec<Option<Vec<u8>>>,
    #[serde(default)]
    controls: Option<Vec<ControlEvent>>,
    #[serde(default)]
    midi_mix: bool,
    /// チャンネルごとの、音量と左右の基準。ミックスに入れた分を、途中の変化から引く。
    #[serde(default)]
    midi_levels: Vec<Option<(u8, u8)>>,
    #[serde(default)]
    zones: Vec<sampler::Zone>,
    #[serde(default)]
    channels: Vec<mixer::Channel>,
    #[serde(default)]
    regions: Vec<media::Region>,
    #[serde(default = "four")]
    denominator: u8,
    #[serde(default)]
    tempos: Vec<Tempo>,
    bpm: u32,
    beats: u8,
    end: u32,
    notes: Vec<Note>,
}
impl Plan {
    fn valid(&self) -> bool {
        (30..=300).contains(&self.bpm)
            && self.song_volume.unwrap_or(100) <= 150
            && (1..=12).contains(&self.beats)
            && matches!(self.denominator, 2 | 4 | 8 | 16)
            && self.meters.len() <= 10000
            && self.meters.iter().all(|(t, n, d)| {
                *t > 0 && *t <= 20000000 && (1..=12).contains(n) && matches!(d, 2 | 4 | 8 | 16)
            })
            && self.meters.windows(2).all(|p| p[0].0 < p[1].0)
            && self.controls.as_ref().is_none_or(|events| {
                events.len() <= 100000
                    && events.iter().all(|&(tick, ch, kind, param, value)| {
                        tick <= 20000000
                            && ch < 16
                            && kind <= 4
                            && param <= 127
                            && value <= if kind == 1 { 16383 } else { 127 }
                    })
            })
            && self.tempos.len() <= 10000
            && self
                .tempos
                .iter()
                .all(|t| t.tick <= 20_000_000 && (200000..=2000000).contains(&t.us))
            && self.tempos.windows(2).all(|t| t[0].tick < t[1].tick)
            && self.end <= 20_000_000
            && self.zones.len() <= 512
            && self.zones.iter().all(sampler::Zone::valid)
            && self.channels.len() <= 256
            && self.channels.iter().all(mixer::Channel::valid)
            && self.regions.len() <= 1024
            && self.regions.iter().all(media::Region::valid)
            && self.notes.len() <= 100000
            && self.notes.iter().all(|n| {
                n.start <= self.end
                    && n.len > 0
                    && n.len <= 20_000_000
                    && n.vel <= 127
                    && n.voice <= 148
                    && n.pitch <= 127
                    && n.detune.abs() <= 2000.
                    && n.pan.abs() <= 1.
                    && (0.0..=2.0).contains(&n.gain)
            })
    }
    fn midi(&self) -> Result<Vec<u8>, String> {
        self.export_midi(false)
    }
    fn export_midi(&self, mpe: bool) -> Result<Vec<u8>, String> {
        let bytes = URL_SAFE
            .decode(&self.original)
            .map_err(|_| "元MIDIの形式が不正です")?;
        let mut smf = Smf::new(midly::Header::new(
            midly::Format::Parallel,
            midly::Timing::Metrical(960.into()),
        ));
        fn track(end: u32, mut events: Vec<(u32, Kind<'_>)>) -> Vec<TrackEvent<'_>> {
            events.push((
                end.max(events.iter().map(|e| e.0).max().unwrap_or(0)),
                Kind::Meta(Meta::EndOfTrack),
            ));
            events.sort_by_key(|e| e.0);
            let mut last = 0;
            events
                .into_iter()
                .map(|(t, kind)| {
                    let delta = (t - last).into();
                    last = t;
                    TrackEvent { delta, kind }
                })
                .collect()
        }
        let mut conductor = vec![(
            0,
            Kind::Meta(Meta::TimeSignature(
                self.beats,
                self.denominator.ilog2() as u8,
                24,
                8,
            )),
        )];
        for &(at, n, d) in &self.meters {
            conductor.push((
                at,
                Kind::Meta(Meta::TimeSignature(n, d.ilog2() as u8, 24, 8)),
            ));
        }
        if self.tempos.first().is_none_or(|t| t.tick != 0) {
            conductor.push((0, Kind::Meta(Meta::Tempo((60000000 / self.bpm).into()))))
        }
        for t in self.tempos.iter().filter(|t| t.tick <= self.end) {
            conductor.push((t.tick, Kind::Meta(Meta::Tempo(t.us.into()))))
        }

        // Preserve note-off velocities only for unchanged pitch, channel and timing.
        let mut releases = std::collections::HashMap::new();
        let mut controllers: Vec<Vec<(u32, Kind)>> = vec![vec![]; 16];
        let name_parts = !self.track_names.is_empty();
        if !bytes.is_empty() {
            let original = Smf::parse(&bytes).map_err(|_| "元MIDIの読み込みに失敗しました")?;
            let midly::Timing::Metrical(ppq) = original.header.timing else {
                return Err("SMPTE".into());
            };
            let ppq = ppq.as_int() as u64;
            if ppq == 0 {
                return Err("PPQ".into());
            }
            for part in original.tracks {
                let replace_names = name_parts && part.iter().any(|e| matches!(e.kind,
                    Kind::Midi { message: Msg::NoteOn { vel, .. }, .. } if vel.as_int() != 0));
                let mut held = std::collections::HashMap::new();
                let mut ticks = 0u64;
                for e in part {
                    ticks += e.delta.as_int() as u64;
                    let tick = (ticks * 960 + ppq / 2) / ppq;
                    if tick > 20_000_000 {
                        return Err("MIDIの時間指定を確認してください".into());
                    }
                    let tick = tick as u32;
                    if let Kind::Midi { channel, message } = e.kind {
                        let ch = channel.as_int();
                        match message {
                            Msg::NoteOn { key, vel } if vel.as_int() != 0 => {
                                held.entry((ch, key.as_int()))
                                    .or_insert_with(std::collections::VecDeque::new)
                                    .push_back(tick);
                            }
                            Msg::NoteOff { key, vel } | Msg::NoteOn { key, vel } => {
                                if let Some(start) = held
                                    .get_mut(&(ch, key.as_int()))
                                    .and_then(|q| q.pop_front())
                                {
                                    releases
                                        .entry((ch, key.as_int(), start, (tick - start).max(1)))
                                        .or_insert_with(std::collections::VecDeque::new)
                                        .push_back(vel);
                                }
                            }
                            _ => {}
                        }
                    }
                    match e.kind {
                        Kind::Meta(Meta::Tempo(_) | Meta::TimeSignature(..) | Meta::EndOfTrack)
                        | Kind::Midi {
                            message: Msg::NoteOn { .. } | Msg::NoteOff { .. },
                            ..
                        } => {}
                        Kind::Meta(Meta::TrackName(_)) if replace_names => {}
                        Kind::Midi { .. } if self.controls.is_some() => {}
                        Kind::Midi { channel, .. } => {
                            controllers[channel.as_int() as usize].push((tick, e.kind))
                        }
                        _ => conductor.push((tick, e.kind)),
                    }
                }
            }
        }

        if let Some(events) = &self.controls {
            for &(tick, ch, kind, param, value) in events {
                let v = (value as u8).into();
                let message = match kind {
                    0 => Msg::Controller {
                        controller: param.into(),
                        value: v,
                    },
                    1 => Msg::PitchBend {
                        bend: midly::PitchBend(value.into()),
                    },
                    2 => Msg::Aftertouch {
                        key: param.into(),
                        vel: v,
                    },
                    3 => Msg::ChannelAftertouch { vel: v },
                    4 => Msg::ProgramChange { program: v },
                    _ => return Err("制御種別が不正です".into()),
                };
                controllers[ch as usize].push((
                    tick,
                    Kind::Midi {
                        channel: ch.into(),
                        message,
                    },
                ));
            }
        }
        if mpe {
            // A single lower zone. Explicitly set the member bend range for receivers.
            conductor.retain(|(_, kind)| matches!(kind, Kind::Meta(_)));
            smf.tracks.push(track(self.end, conductor));
            let mut events = vec![];
            let zone_name = self.track_names.join(" / ");
            if name_parts {
                events.push((0, Kind::Meta(Meta::TrackName(zone_name.as_bytes()))));
            }
            let mut setup = |ch: u8, rpn: u8, value: u8| {
                for (cc, v) in [(101u8, 0), (100, rpn), (6, value), (101, 127), (100, 127)] {
                    events.push((
                        0,
                        Kind::Midi {
                            channel: ch.into(),
                            message: Msg::Controller {
                                controller: cc.into(),
                                value: v.into(),
                            },
                        },
                    ));
                }
            };
            setup(0, 6, 15);
            for ch in 1..=15 {
                setup(ch, 0, 48);
            }
            let mut available = [0u32; 15];
            let mut notes = self.notes.iter().collect::<Vec<_>>();
            notes.sort_by_key(|n| n.start);
            for n in notes {
                let i=available.iter().enumerate().filter(|(_,at)|**at<=n.start).min_by_key(|(_,at)|**at).map(|(i,_)|i).ok_or("MPEで同時に発音できるのは15音までです。範囲を狭めるか通常のMIDI形式を選んでください")?;
                available[i] = n.start + n.len;
                let msg = |message| Kind::Midi {
                    channel: ((i + 1) as u8).into(),
                    message,
                };
                let bend = (8192. + n.detune * 8192. / 4800.).round() as u16;
                events.push((
                    n.start,
                    msg(Msg::PitchBend {
                        bend: midly::PitchBend(bend.into()),
                    }),
                ));
                events.push((
                    n.start,
                    msg(Msg::NoteOn {
                        key: n.pitch.into(),
                        vel: n.vel.into(),
                    }),
                ));
                events.push((
                    available[i],
                    msg(Msg::NoteOff {
                        key: n.pitch.into(),
                        vel: 0.into(),
                    }),
                ));
            }
            smf.tracks.push(track(self.end, events));
            let mut out = vec![];
            smf.write_std(&mut out).map_err(|e| e.to_string())?;
            return Ok(out);
        }
        smf.tracks.push(track(self.end, conductor));
        let last = self.notes.iter().map(|n| n.track)
            .chain(self.channels.iter().filter_map(mixer::Channel::pan_track)).max().unwrap_or(0);
        let clock = self.tempo_clock();
        for id in 0..=last {
            let channel = self
                .midi_channels
                .get(id as usize)
                .copied()
                .unwrap_or(id % 16)
                % 16;
            let mut events = std::mem::take(&mut controllers[channel as usize]);
            if let Some(strip) = self.channels.iter().find(|c| c.pan_track() == Some(id)) {
                for (tick, value) in strip.pan_events(|t| Self::elapsed(&clock, t) as f64) {
                    events.push((tick, Kind::Midi {
                        channel: channel.into(),
                        message: Msg::Controller { controller: 10.into(), value: value.into() },
                    }));
                }
            }
            for n in self.notes.iter().filter(|n| n.track == id) {
                let msg = |message| Kind::Midi {
                    channel: channel.into(),
                    message,
                };
                events.push((
                    n.start + n.len,
                    msg(Msg::NoteOff {
                        key: n.pitch.into(),
                        vel: releases
                            .get_mut(&(channel, n.pitch, n.start, n.len))
                            .and_then(|q| q.pop_front())
                            .unwrap_or(0.into()),
                    }),
                ));
                events.push((
                    n.start,
                    msg(Msg::NoteOn {
                        key: n.pitch.into(),
                        vel: n.vel.into(),
                    }),
                ));
            }
            if !events.is_empty() {
                if let Some(name) = self.track_names.get(id as usize) {
                    let raw = self.track_name_bytes.get(id as usize)
                        .and_then(Option::as_deref).unwrap_or(name.as_bytes());
                    events.insert(0, (0, Kind::Meta(Meta::TrackName(raw))));
                }
                smf.tracks.push(track(self.end, events))
            }
        }
        for events in controllers.into_iter().filter(|c| !c.is_empty()) {
            smf.tracks.push(track(self.end, events))
        }
        let mut out = vec![];
        smf.write_std(&mut out).unwrap();
        Ok(out)
    }
    fn single_track(&self) -> Result<Vec<u8>, String> {
        let bytes = self.midi()?;
        let input = Smf::parse(&bytes).map_err(|e| e.to_string())?;
        let mut events = vec![];
        let mut end = 0;
        for (index, part) in input.tracks.into_iter().enumerate() {
            let mut t = 0;
            for event in part {
                t += event.delta.as_int();
                end = end.max(t);
                if index != 0
                    && matches!(event.kind, Kind::Meta(Meta::TrackName(_)))
                {
                    continue;
                }
                if !matches!(event.kind, Kind::Meta(Meta::EndOfTrack)) {
                    events.push((t, event.kind))
                }
            }
        }
        let used: std::collections::HashSet<usize> =
            self.notes.iter().map(|n| n.track as usize).collect();
        let names: Vec<&str> = (self.track_names.iter().enumerate())
            .filter(|(i, _)| used.contains(i))
            .map(|(_, name)| name.as_str())
            .collect();
        let merged = names.join(" / ");
        if !merged.is_empty() {
            events.insert(0, (0, Kind::Meta(Meta::TrackName(merged.as_bytes()))));
        }
        events.push((end, Kind::Meta(Meta::EndOfTrack)));
        events.sort_by_key(|e| e.0);
        let mut output = Smf::new(midly::Header::new(
            midly::Format::SingleTrack,
            input.header.timing,
        ));
        let mut previous = 0;
        output.tracks.push(
            events
                .into_iter()
                .map(|(t, kind)| {
                    let delta = (t - previous).into();
                    previous = t;
                    TrackEvent { delta, kind }
                })
                .collect(),
        );
        let mut out = vec![];
        output.write_std(&mut out).map_err(|e| e.to_string())?;
        Ok(out)
    }
    fn tempo_clock(&self) -> Vec<(u32, u64, u32)> {
        let mut points = vec![(0, 0u64, 60000000 / self.bpm)];
        for t in &self.tempos {
            let &(at, time, us) = points.last().unwrap();
            points.push((t.tick, time + (t.tick - at) as u64 * us as u64, t.us));
        }
        points
    }
    fn elapsed(points: &[(u32, u64, u32)], t: u32) -> u128 {
        let (at, time, us) = points[points.partition_point(|v| v.0 <= t) - 1];
        time as u128 + (t - at) as u128 * us as u128
    }
    fn wav(&self, from: u32, to: u32) -> Result<Vec<u8>, String> {
        self.render_pcm(from, to, false)
    }
    fn render_pcm(&self, from: u32, to: u32, measure: bool) -> Result<Vec<u8>, String> {
        self.render_output(from, to, measure, false)
    }
    fn render_output(
        &self,
        from: u32,
        to: u32,
        measure: bool,
        strip: bool,
    ) -> Result<Vec<u8>, String> {
        let sounds = if self.notes.iter().any(|n| n.voice >= 13) {
            recorded::bank()
        } else {
            None
        };
        self.render_bank(from, to, measure, strip, sounds)
    }
    fn render_bank(&self, from: u32, to: u32, measure: bool, strip: bool,
                   sounds: Option<&recorded::Bank>) -> Result<Vec<u8>, String> {
        const RATE: u32 = 44100;
        let points = self.tempo_clock();
        let sample = |t: u32| (Self::elapsed(&points, t) * RATE as u128 / 960000000) as usize;
        let a = sample(from);
        let b = sample(to);
        if b <= a || b - a > RATE as usize * 900 {
            return Err("書き出し範囲は15分以内にしてください".into());
        }
        let mut out = Cursor::new(vec![]);
        let mut writer = hound::WavWriter::new(
            &mut out,
            hound::WavSpec {
                channels: 2,
                sample_rate: RATE,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        let mut mixer = mixer::Mixer::new(&self.channels, sample);
        mixer.tempo_map(
            points
                .iter()
                .map(|&(tick, _, us)| (sample(tick), tick, 960000000. / (us as f64 * RATE as f64)))
                .collect(),
        );
        let mut levels = vec![];
        if measure {
            if b - a > 44100 * 5 {
                return Err("音量を測る区間が長すぎます。区間を短くしてください".into());
            }
            mixer.measure_from = Some(a);
        }
        let pre = if self.channels.is_empty() && sounds.is_none() {
            a
        } else {
            a.saturating_sub(88200)
        };
        let mut streams = self
            .regions
            .iter()
            .map(|r| media::Stream::open(r, sample(r.start), pre))
            .collect::<Result<Vec<_>, _>>()?;
        let controls = performance::channels(self, sample);
        let mut pressure = std::collections::HashMap::new();
        for &(tick, ch, kind, key, value) in self.controls.iter().flatten() {
            if kind == 2 {
                pressure
                    .entry((ch, key))
                    .or_insert_with(Vec::new)
                    .push((sample(tick), value as f32 / 127.));
            }
        }
        for events in pressure.values_mut() {
            events.sort_by_key(|x| x.0);
        }
        let mut active = vec![];
        let mut bank = sampler::Bank::load(&self.zones)?;
        let mut sorted = self.notes.iter().collect::<Vec<_>>();
        sorted.sort_by_key(|n| n.start);
        let mut notes: Vec<_> = sorted
            .into_iter()
            .map(|n| {
                let omega = std::f64::consts::TAU
                    * 440.
                    * 2f64.powf((n.pitch as f64 + n.detune / 100. - 69.) / 12.)
                    / RATE as f64;
                (
                    sample(n.start),
                    sample(n.start + n.len),
                    omega,
                    n,
                    bank.trigger(n),
                    None::<recorded::Voice>,
                )
            })
            .collect();
        notes.sort_by_key(|n| n.0);
        let mut sounding: Vec<std::collections::VecDeque<usize>> = (0..256)
            .map(|_| std::collections::VecDeque::new())
            .collect();
        for idx in 0..notes.len() {
            let (start, end, _, note, ref mut voice, _) = notes[idx];
            let Some(voice) = voice else { continue };
            voice.gate = end - start;
            let limit = voice.polyphony();
            let release = voice.release_frames();
            notes[idx].1 += release;
            let queue = &mut sounding[note.track as usize];
            if limit != 0 {
                queue.retain(|&i| notes[i].1 > start);
                while queue.len() >= limit {
                    let old = queue.pop_front().unwrap();
                    notes[old].1 = start;
                }
            }
            queue.push_back(idx);
        }
        let recorded_gain = sounds.map_or(1., |bank| bank.gain);
        if let Some(bank) = sounds {
            let mut next = std::collections::HashMap::new();
            for (start, end, _, n, sample, recorded) in notes.iter_mut().rev() {
                if sample.is_none() && n.voice >= 13 && *start < b {
                    *recorded = bank.voice(n, *end - *start);
                    *end = recorded.as_mut().map_or(*start, |v| v.limit(*start, n.track, &mut next));
                }
            }
        }
        let mut queue = notes.into_iter().peekable();
        let mut work = 0;
        let mut synthesis = 0;
        for base in (pre..b).step_by(2048) {
            let stop = b.min(base + 2048);
            let mut buf = [[0f32; 2]; 2048];
            while queue.peek().is_some_and(|n| n.0 < stop) {
                active.push(queue.next().unwrap())
            }
            active.retain(|n| n.1 > base);
            if let Some(bank) = sounds {
                let mut pending: Vec<_> = active.iter_mut().filter_map(|n| n.5.as_mut())
                    .filter(|v| v.pending()).collect();
                if !pending.is_empty() {
                    bank.prepare(&mut pending, &mut synthesis)?;
                    for n in &mut active {
                        if let Some(v) = &n.5 { n.1 = n.1.min(v.end(n.0)); }
                    }
                }
            }
            for &(start, end, w, n, ref voice, ref recorded) in &active {
                let (bus, line) = mixer.panned_channel(n.track);
                let gain = if recorded.is_some() {
                    n.gain * recorded_gain
                } else {
                    n.gain * n.vel as f32 / 127. * 0.21
                };
                let timbre = recorded::fallback(n.voice);

                let channel = self
                    .midi_channels
                    .get(n.track as usize)
                    .copied()
                    .unwrap_or(n.track % 16) as usize
                    % 16;
                let cc = &controls[channel];
                let keys = pressure
                    .get(&(channel as u8, n.pitch))
                    .map(Vec::as_slice)
                    .unwrap_or_default();
                let mut key_idx = keys.partition_point(|x| x.0 <= base.max(start));
                let origin = cc[cc.partition_point(|x| x.at <= start) - 1].position(start);
                let mut index = cc.partition_point(|x| x.at <= base.max(start)) - 1;
                let range = base.max(start)..stop.min(end);
                work += range.len();
                if work > 500_000_000 {
                    return Err("音数が多すぎます。トラックを分けてください".into());
                }
                for i in range {
                    while index + 1 < cc.len() && cc[index + 1].at <= i {
                        index += 1
                    }
                    let state = cc[index];
                    if state.silence.is_some_and(|at| at > start) {
                        break;
                    }
                    while key_idx < keys.len() && keys[key_idx].0 <= i {
                        key_idx += 1;
                    }
                    let gain = if key_idx > 0 && keys[key_idx - 1].0 >= start.max(state.reset) {
                        gain * (1. + 0.25 * keys[key_idx - 1].1)
                    } else {
                        gain
                    };
                    let pan = (line.as_ref().map_or(n.pan, |f| f(i)) + state.pan).clamp(-1., 1.);
                    let l = gain * state.gain * (1. - pan).sqrt();
                    let r = gain * state.gain * (1. + pan).sqrt();
                    let position = state.position(i) - origin;
                    if let Some(v) = recorded {
                        v.mix(&mut bus[i - base], i, position, [l, r]);
                        continue;
                    }
                    if let Some(voice) = voice {
                        let pair = voice.sample(i - start, end - 1 - i, position);
                        bus[i - base][0] += l * pair[0] * 4.;
                        bus[i - base][1] += r * pair[1] * 4.;
                        continue;
                    }
                    let x = position * w;
                    let t = (i - start) as f32 / RATE as f32;
                    let wave = match timbre {
                        1 => x.sin() as f32,
                        2 => {
                            ((x.sin() + 0.32 * (3. * x).sin() + 0.16 * (5. * x).sin()) as f32)
                                * (t * 6.).min(1.)
                        }
                        4..=12 => synth::sample(
                            timbre,
                            n.pitch,
                            i - start,
                            if i == start || cc.len() == 1 {
                                w
                            } else {
                                x / (i - start) as f64
                            },
                        ),
                        3 => (x.sin() + 0.5 * (2. * x).sin()) as f32,
                        _ => {
                            (x.sin() as f32 + 0.38 * (2. * x).sin() as f32 * (-4. * t).exp())
                                * (-2.3 * t).exp()
                        }
                    };
                    let v = wave * (t * 240.).min(1.) * ((end - i) as f32 / 800.).min(1.);
                    bus[i - base][0] += l * v;
                    bus[i - base][1] += r * v;
                }
            }
            for stream in &mut streams {
                let (bus, line) = mixer.panned_channel(stream.region.track);
                if let Some(pan) = line {
                    let mut raw = [[0.; 2]; 2048];
                    stream.mix(base, &mut raw[..stop - base])?;
                    for j in 0..stop - base {
                        let p = pan(base + j);
                        bus[j][0] += raw[j][0] * (1. - p).sqrt();
                        bus[j][1] += raw[j][1] * (1. + p).sqrt();
                    }
                } else {
                    stream.mix(base, &mut bus[..stop - base])?
                }
            }
            mixer.process(base, &mut buf[..stop - base]);
            if stop <= a {
                continue;
            }
            let frames = &mut buf[a.saturating_sub(base)..stop - base];
            let peak = song_volume::apply(frames, self.song_volume, strip, measure);
            if measure {
                levels.push((base.saturating_sub(a), std::mem::take(&mut mixer.peaks), peak));
            }
            for &v in frames.iter().flatten() {
                let signal = if strip { v.clamp(-1., 1.) } else { v.tanh() };
                writer.write_sample((signal * 32767.) as i16).unwrap()
            }
        }
        writer.finalize().unwrap();
        if measure {
            let json = serde_json::to_vec(&levels).map_err(|e| e.to_string())?;
            let mut packet = (json.len() as u32).to_le_bytes().to_vec();
            packet.extend_from_slice(&json);
            packet.extend_from_slice(out.get_ref());
            return Ok(packet);
        }
        Ok(out.into_inner())
    }
}

mod songs;
mod records;
mod moments;
mod beside;
#[path = "net-refs.rs"]
mod net_refs;
mod takes;
fn api(path: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    if path == "/sounds" {
        return Ok(recorded::status(recorded::bank()));
    }
    let _active = takes::admit(path)?;
    if let Some(action) = path.strip_prefix("/moments/") {
        return moments::handle(action, data);
    }
    if let Some(action) = path.strip_prefix("/takes/") {
        let root = library::root();
        return takes::handle(root.parent().unwrap(), action, data);
    }
    if let Some(action) = path.strip_prefix("/keys/") {
        return keys::handle(action, data);
    }
    if let Some(action) = path.strip_prefix("/codex/") {
        return codex::handle(action, data);
    }
    if let Some(kind) = path.strip_prefix("/records/") {
        return records::handle(kind, data).map_err(|e| e.to_string());
    }
    if path == "/songs/exported" {
        let folder = EXPORTED.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let folder = folder.filter(|f| f.is_dir()).ok_or("保存した場所が見つかりません")?;
        net_refs::launch(folder.as_os_str())?;
        return Ok(Vec::new());
    }
    if let Some(action) = path.strip_prefix("/songs/") {
        return songs::handle(action, data).map_err(|e| e.to_string());
    }
    if path == "/separate/check-worker" {
        return library::worker_python().map(|_| Vec::new());
    }
    if let Some(action) = path.strip_prefix("/separate/") {
        return separate::handle(action, data);
    }
    if path.starts_with("/speech/") {
        return speech::handle(path);
    }
    if path.starts_with("/native/") {
        return native::handle(path, data);
    }
    if let Some(id) = path.strip_prefix("/sf2/") {
        if id.len() != 32 || !id.bytes().all(|x| x.is_ascii_hexdigit()) {
            return Err("SoundFontを識別できません。ファイルを選び直してください".into());
        }
        return std::fs::read(library::root().join(format!("{id}.sf2")))
            .map_err(|_| "SoundFont が見つかりません。音源・素材で元のSF2ファイルを選び直すか、内蔵音源を使ってください。".into());
    }
    if path == "/sf2" {
        return std::panic::catch_unwind(|| soundfont::handle(data))
            .map_err(|_| "SoundFontを読み込めません。別のSF2ファイルを選んでください")?;
    }
    if path == "/encode/check" {
        return encode::check(data);
    }
    if let Some(fmt) = path.strip_prefix("/encode/") {
        return encode::convert(fmt, data);
    }
    if path.starts_with("/control/") {
        return control::handle(path, data);
    }
    if let Some(id) = path.strip_prefix("/asset/") {
        return library::read(id);
    }
    if let Some(id) = path.strip_prefix("/voice-state/") {
        return library::export_state(id);
    }
    if matches!(path, "/plugin" | "/asset" | "/voice-state") {
        return library::run(path, data);
    }
    if path == "/import" {
        return import::read(data);
    }
    if let Some(s) = path.strip_prefix("/import/") {
        return import::read_sequence(
            data,
            Some(s.parse().map_err(|_| "シーケンス番号が不正です")?),
        );
    }
    let mut p: Plan = serde_json::from_slice(data).map_err(|e| e.to_string())?;
    if !p.valid() {
        return Err("演奏データが範囲外です".into());
    }
    // Stream::mix applies the fixed balance. Automated regions are balanced per frame.
    for region in &mut p.regions {
        if p.channels.iter().any(|c| c.pan_track() == Some(region.track)) {
            region.pan = 0.;
        }
    }
    match path {
        "/midi" => p.midi(),
        "/mpe" => p.export_midi(true),
        "/midi0" => p.single_track(),
        "/wav" => p.wav(0, p.end),
        "/strip" => p.render_output(0, p.end, false, true),
        _ => {
            let mut parts = path.split('/');
            if parts.nth(1) != Some("audio") {
                return Err("unknown route".into());
            }
            let mut tick = || parts.next().and_then(|s| s.parse().ok()).ok_or("tick");
            let from = tick()?;
            let to = tick()?;
            if parts.next() == Some("levels") {
                p.render_pcm(from, to, true)
            } else {
                p.wav(from, to)
            }
        }
    }
}
// The parser and the one-line difference, without anything that needs the page.
const TAKE_WORKER: &str = concat!(
    include_str!("feel-model.js"),
    "\n",
    include_str!("language.js"),
    "\n",
    include_str!("pattern.js"),
    "\n",
    include_str!("functions.js"),
    "\n",
    include_str!("model.js"),
    "\n",
    include_str!("volume-move.js"),
    "\n",
    include_str!("volume-line.js"),
    "\n",
    include_str!("bar-names.js"),
    "\n",
    include_str!("repeat-changes.js"),
    "\n",
    include_str!("repeat-model.js"),
    "\n",
    include_str!("song-changes.js"),
    "\n",
    include_str!("earlier-takes.js"),
);

fn html() -> &'static [u8] {
    static PAGE: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| {
        let mut text = include_str!("index.html").replace("{save-door}", save_door::address());
        macro_rules! embed {
            ($name:literal,$file:literal) => {
                text = text.replace(
                    concat!("<script src=\"/", $name, ".js\"></script>"),
                    concat!("<script>\n", include_str!($file), "\n</script>"),
                );
            };
        }
        embed!("fflate", "vendor/fflate.js");
        embed!("feel-model", "feel-model.js");
        embed!("language", "language.js");
        embed!("functions", "functions.js");
        embed!("model", "model.js");
        embed!("export-tail", "export-tail.js");
        embed!("export-loudness", "export-loudness.js");
        embed!("finish-tools", "finish-tools.js");
        embed!("song-volume", "song-volume.js");
        embed!("bounce", "bounce.js");
        embed!("records", "records.js");
        embed!("instruments", "instruments.js");
        embed!("live-effects", "live-effects.js");
        embed!("sound-catalog", "sound-catalog.js");
        embed!("sound-preview", "sound-preview.js");
        embed!("studio", "studio.js");
        embed!("moments", "moments.js");
        embed!("slow-reference", "slow-reference.js");
        embed!("melody", "melody.js");
        embed!("reference", "reference.js");
        embed!("net-refs", "net-refs.js");
        embed!("net-refs-wide", "net-refs-wide.js");
        embed!("recovery", "recovery.js");
        embed!("project", "project.js");
        embed!("recent-songs", "recent-songs.js");
        embed!("speech", "speech.js");
        embed!("assistant", "assistant.js");
        embed!("song-reading", "song-reading.js");
        embed!("codex", "codex.js");
        embed!("review", "review.js");
        embed!("control", "control.js");
        embed!("devices", "devices.js");
        embed!("workspace", "workspace.js");
        embed!("musicxml", "musicxml.js");
        embed!("exchange", "exchange.js");
        embed!("pattern", "pattern.js");
        embed!("selection", "selection.js");
        embed!("menus", "menus.js");
        text = text.replace("<script src=\"/theo-keys.js\"></script>", &format!(
            "<script>const TheoKeys = (() => {{\n{}\nreturn {{chord, find, focus, label}}; }})();</script>",
            include_str!("../crates/theocore/js/keys.js").replace("export function ", "function ")
        ));
        embed!("commands", "commands.js");
        embed!("follow-notes", "follow-notes.js");
        embed!("play-along", "play-along.js");
        embed!("pickup", "pickup.js");
        embed!("listening", "listening.js");
        embed!("repeat-notes", "repeat-notes.js");
        embed!("bar-names", "bar-names.js");
        embed!("bar-names-ui", "bar-names-ui.js");
        embed!("linked-clips", "linked-clips.js");
        embed!("beat-rest", "beat-rest.js");
        embed!("wave-overview", "wave-overview.js");
        embed!("repeat-changes", "repeat-changes.js");
        embed!("repeat-model", "repeat-model.js");
        embed!("range-model", "range-model.js");
        embed!("song-changes", "song-changes.js");
        embed!("restore-bars", "restore-bars.js");
        embed!("fade-bars", "fade-bars.js");
        embed!("shift-bars", "shift-bars.js");
        embed!("range-edit", "range-edit.js");
        embed!("carry-bars", "carry-bars.js");
        embed!("part-bars", "part-bars.js");
        embed!("repeat-bars", "repeat-bars.js");
        embed!("volume-move", "volume-move.js");
        embed!("volume-line", "volume-line.js");
        embed!("effect-lines", "effect-lines.js");
        embed!("show-notes", "show-notes.js");
        embed!("clip-edit", "clip-edit.js");
        embed!("clip-menu", "clip-menu.js");
        embed!("clip-shape", "clip-shape.js");
        embed!("takes-store", "takes-store.js");
        embed!("earlier-takes", "earlier-takes.js");
        embed!("audio-clips", "audio-clips.js");
        embed!("audio-lanes", "audio-lanes.js");
        embed!("song-lanes", "song-lanes.js");
        embed!("song-tools", "song-tools.js");
        embed!("sound-panel", "sound-panel.js");
        embed!("midi-import", "midi-import.js");
        embed!("app", "app.js");
        embed!("beside", "beside.js");
        embed!("chord-rhythm", "chord-rhythm.js");
        embed!("chord-model", "chord-model.js");
        embed!("chord-tap", "chord-tap.js");
        embed!("retake", "retake.js");
        embed!("bare-bars", "bare-bars.js");
        embed!("bass-line", "bass-line.js");
        embed!("bass-part", "bass-part.js");
        embed!("continue-bars", "continue-bars.js");
        embed!("chord-follow", "chord-follow.js");
        embed!("chord-panel", "chord-panel.js");
        embed!("chord-tones", "chord-tones.js");
        embed!("feel-panel", "feel-panel.js");
        embed!("harmony", "harmony.js");
        embed!("kept-ideas", "kept-ideas.js");
        embed!("even-loudness", "even-loudness.js");
        embed!("reference-score", "reference-score.js");
        embed!("view-menu", "view-menu.js");
        embed!("note-tools", "note-tools.js");
        embed!("velocity-lane", "velocity-lane.js");
        embed!("drum-beats", "drum-beats.js");
        embed!("source-tools", "source-tools.js");
        text
    });
    PAGE.as_bytes()
}
mod save_door;
mod startup;
mod vst_bus;
fn main() {
    if net_refs::called() {
        return;
    }
    if let Some(code) = control::cli() {
        std::process::exit(code);
    }
    if std::env::args().nth(1).as_deref() == Some("--vst-bus") {
        return vst_bus::worker();
    }
    // The editor key is only for the command line. Programs started from here must not inherit it.
    // SAFETY: no other thread has started yet.
    unsafe { std::env::remove_var("THEORENONE_SESSION") };
    let headless = std::env::args().any(|s| s == "--headless");
    let Some((server, address)) = startup::open(headless) else { return };
    std::thread::spawn(recorded::bank);
    std::thread::spawn(net_refs::follow_version);
    let host = address.as_str();
    save_door::open(host);
    if headless {
        startup::watch_parent();
        serve(server, host);
        net_refs::shutdown();
        codex::shutdown();
        takes::shutdown();
        return;
    }
    let server_host = address.clone();
    std::thread::spawn(move || serve(server, &server_host));
    let result = desktop::run(host);
    speech::WINDOW_OPEN.store(false, std::sync::atomic::Ordering::Relaxed);
    takes::shutdown();
    net_refs::shutdown();
    codex::shutdown();
    if let Err(error) = result {
        let hint = if cfg!(windows) {
            "Microsoft Edge WebView2 Runtimeを https://developer.microsoft.com/microsoft-edge/webview2/ から入れ、ユーザー用フォルダーに書き込めるか確認してください。"
        } else if cfg!(target_os = "linux") {
            "WebKitGTK 4.1を確認してください。"
        } else {
            ""
        };
        desktop::alert(&format!("画面を開けません。{hint}\n\n詳しい内容: {error}"));
        std::process::exit(1);
    }
}
/// 最後に書き出した物を入れたフォルダ。「保存した場所を開く」で開く。
static EXPORTED: std::sync::Mutex<Option<std::path::PathBuf>> = std::sync::Mutex::new(None);
fn serve(server: Server, host: &str) {
    let server = std::sync::Arc::new(server);
    std::thread::scope(|scope| {
        for _ in 0..4 {
            let server = server.clone();
            scope.spawn(move || {
                for mut req in server.incoming_requests() {
                    let named = host.replacen("127.0.0.1", "localhost", 1);
                    if req.method() == &tiny_http::Method::Get
                        && req.headers().iter().any(|h| h.field.equiv("Host") && h.value.as_str() == named)
                        && let Some(page) = net_refs::nico(req.url(), host)
                    {
                        let _ = req.respond(Response::from_string(page).with_header(
                            Header::from_bytes("Content-Type", "text/html; charset=utf-8").unwrap(),
                        ));
                        continue;
                    }
                    if !req.headers().iter().any(|h| h.field.equiv("Host")) || req.headers().iter().any(|h| {
                        (h.field.equiv("Host") && h.value.as_str() != host)
                            || (h.field.equiv("Origin")
                                && h.value.as_str() != format!("http://{host}"))
                    }) {
                        let _ = req.respond(Response::empty(403));
                        continue;
                    }
                    let path = req.url().to_owned();
                    if path.starts_with("/refs/") {
                        net_refs::dispatch(req, host);
                        continue;
                    }
                    if path.starts_with("/beside/") {
                        beside::dispatch(req);
                        continue;
                    }
                    if path == "/sounds" && req.method() != &tiny_http::Method::Post {
                        let _ = req.respond(Response::empty(405));
                        continue;
                    }
                    if (path.starts_with("/codex/")
                        || path.starts_with("/speech/")
                        || path.starts_with("/keys/")
                        || path.starts_with("/control/")
                        || path.starts_with("/takes/")
                        || path.starts_with("/records/")
                        || path.starts_with("/moments/")
                        || path.starts_with("/songs/"))
                        && (!req
                            .headers()
                            .iter()
                            .any(|h| h.field.equiv("X-Theorenone") && h.value.as_str() == "1")
                            || req.method() != &tiny_http::Method::Post)
                    {
                        let _ = req.respond(Response::empty(403));
                        continue;
                    }
                    if path == "/health" {
                        let _ = req.respond(startup::health());
                        continue;
                    }
                    let (mime, body) = match path.as_str() {
                        "/" => ("text/html; charset=utf-8", html().to_vec()),
                        "/tick.wav" => ("audio/wav", include_bytes!("tick.wav").to_vec()),
                        "/takes-store.js" => ("text/javascript", include_bytes!("takes-store.js").to_vec()),
                        "/take-worker.js" => {
                            ("text/javascript", TAKE_WORKER.as_bytes().to_vec())
                        }
                        "/analysis.js" => {
                            ("text/javascript", include_bytes!("analysis.js").to_vec())
                        }
                        _ => {
                            if (path.starts_with("/codex/")
                                || path.starts_with("/speech/")
                                || path.starts_with("/keys/")
                                || path.starts_with("/takes/")
                                || path.starts_with("/records/")
                                || path.starts_with("/moments/")
                                || path.starts_with("/songs/") || path.starts_with("/separate/")
                                || path.starts_with("/native/")
                                || path.starts_with("/sf2")
                                || path.starts_with("/voice-state")
                                || path.starts_with("/asset")
                                || path.starts_with("/encode/")
                                || (path.starts_with("/control/") && !matches!(path.as_str(), "/control/run" | "/control/status"))
                                || path == "/plugin")
                                && (!req.headers().iter().any(|h| {
                                    h.field.equiv("Origin")
                                        && h.value.as_str() == format!("http://{host}")
                                }) || req.method() != &tiny_http::Method::Post)
                            {
                                let _ = req.respond(Response::empty(403));
                                continue;
                            }
                            let mut data = vec![];
                            let limit = if path.starts_with("/records/") || path.starts_with("/moments/") || path.starts_with("/takes/") || path.starts_with("/songs/") || path.starts_with("/separate/start/")
                                || path == "/control/commit"
                                || path == "/native/open"
                                || path == "/sf2"
                            {
                                350000000
                            } else if matches!(path.as_str(), "/asset" | "/voice-state")
                                || path.starts_with("/encode/")
                            {
                                160000000
                            } else {
                                16000000
                            };
                            if req
                                .as_reader()
                                .take(limit + 1)
                                .read_to_end(&mut data)
                                .is_err()
                                || data.len() > limit as usize
                            {
                                let _ = req.respond(Response::empty(413));
                                continue;
                            }
                            if matches!(path.as_str(), "/control/run" | "/control/status") {
                                control::respond(req, path, data);
                                continue;
                            }
                            match api(&path, &data) {
                                Ok(bytes) if path.starts_with("/moments/") && path != "/moments/audio" => ("application/json", bytes),
                                Ok(bytes) => ("application/octet-stream", bytes),
                                Err(e) => {
                                    let _ =
                                        req.respond(Response::from_string(e).with_status_code(400));
                                    continue;
                                }
                            }
                        }
                    };
                    let _ = req.respond(
                        Response::from_data(body)
                            .with_header(Header::from_bytes("Content-Type", mime).unwrap())
                            .with_header(Header::from_bytes("Cache-Control", "no-store").unwrap()),
                    );
                }
            });
        }
    });
}

#[cfg(test)]
#[test]
fn sound_panel_precedes_app() {
    let page = std::str::from_utf8(html()).unwrap();
    assert!(
        page.find("const soundPicker =").unwrap() < page.find("function chosenVoice()").unwrap()
    );
}

#[cfg(test)]
mod tests;

#[test]
fn pan_line_replaces_track_before_cc_and_survives_seeking() {
    let mut song = serde_json::json!({
        "bpm":120,"beats":4,"end":3840,"controls":[[0,0,0,10,96]],
        "notes":[{"start":0,"len":3840,"pitch":60,"vel":90,"track":0,"voice":1,"gain":0.8,"pan":-0.3}],
        "channels":[{"track":0,"lowpass":22000,"send":0,"delay":0,"drive":0,"invert":false,"mono":false,
                     "automation":[]}]
    });
    let render = |data: &serde_json::Value| -> Plan { serde_json::from_value(data.clone()).unwrap() };
    let fixed = render(&song).wav(0, 3840).unwrap();
    song["channels"][0]["automation"] = serde_json::json!([{"lane":5,"tick":960,"value":-0.3,"curve":2}]);
    assert_eq!(fixed, render(&song).wav(0, 3840).unwrap());
    song["channels"][0]["automation"][0]["value"] = serde_json::json!(-1);
    song["channels"][0]["automation"].as_array_mut().unwrap().push(
        serde_json::json!({"lane":5,"tick":2880,"value":1,"curve":1})
    );
    let plan = render(&song);
    let full = plan.wav(0, 3840).unwrap();
    assert_ne!(fixed, full);
    assert_eq!(&full[44 + 44100 * 4..], &plan.wav(1920, 3840).unwrap()[44..]);
    assert!(full[44 + 66150 * 4..].as_chunks::<4>().0.iter().all(|f| f[..2] == [0, 0]));
}

#[test]
fn exports_pan_as_cc10() {
    let p: Plan = serde_json::from_value(serde_json::json!({
        "bpm":120,"beats":4,"end":960,"notes":[],"midi_channels":[3],
        "channels":[{"track":0,"lowpass":22000,"send":0,"delay":0,"drive":0,"invert":false,"mono":false,
          "automation":[{"lane":5,"tick":0,"value":-1,"curve":0},
                        {"lane":5,"tick":960,"value":1,"curve":0}]}]
    })).unwrap();
    let midi = p.midi().unwrap();
    let smf = Smf::parse(&midi).unwrap();
    let values: Vec<_> = smf.tracks.iter().flatten().filter_map(|e| match e.kind {
        Kind::Midi { channel, message: Msg::Controller { controller, value } }
            if channel.as_int() == 3 && controller.as_int() == 10 => Some(value.as_int()),
        _ => None,
    }).collect();
    assert_eq!(values.first(), Some(&0));
    assert!(values.contains(&64));
    assert_eq!(values.last(), Some(&127));
}

#[test]
fn embeds_sound_preview_after_live_effects() {
    let page = std::str::from_utf8(html()).unwrap();
    let effects = page.find("const liveEffects =").unwrap();
    let preview = page.find("const soundPreview =").unwrap();
    assert!(effects < preview);
    assert!(!page.contains("src=\"/sound-preview.js\""));
}

#[test]
fn embeds_slow_reference_before_player() {
    let page = std::str::from_utf8(html()).unwrap();
    assert!(page.find("function* stretchReference").unwrap()
        < page.find("function referencePanel(").unwrap());
    assert!(!page.contains("src=\"/slow-reference.js\""));
}

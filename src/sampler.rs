use crate::library;
use serde::Deserialize;
use std::{collections::HashMap, sync::Arc};
#[derive(Deserialize)]
pub struct Zone {
    pub track: u8,
    id: String,
    root: u8,
    low: u8,
    high: u8,
    min: u8,
    max: u8,
    offset: u32,
    length: u32,
    attack: u16,
    release: u16,
    repeat: bool,
    #[serde(default)]
    decay: u16,
    #[serde(default = "full")]
    sustain: u8,
    #[serde(default)]
    reverse: bool,
    #[serde(default)]
    transpose: i8,
    #[serde(default)]
    loop_start: u32,
    #[serde(default)]
    loop_end: u32,
    #[serde(default)]
    voices: u8,
}
fn full() -> u8 {
    100
}
impl Zone {
    pub fn valid(&self) -> bool {
        self.id.len() == 32
            && self.id.bytes().all(|c| c.is_ascii_hexdigit())
            && self.root < 128
            && self.low <= self.high
            && self.high < 128
            && self.min <= self.max
            && self.max < 128
            && self.sustain <= 100
            && (-48..=48).contains(&self.transpose)
            && self.voices <= 128
            && self.loop_start < self.length
            && (self.loop_end == 0
                || (self.loop_end <= self.length && self.loop_end > self.loop_start))
            && self.length <= 44100 * 120
            && self.offset <= 44100 * 900
    }
}
type Audio = Arc<Vec<[f32; 2]>>;
pub struct Bank<'a> {
    zones: Vec<(&'a Zone, Audio)>,
    counts: HashMap<(u8, u8), usize>,
}
pub struct Voice<'a> {
    zone: &'a Zone,
    data: Audio,
    ratio: f64,
    pub gate: usize,
}
impl<'a> Bank<'a> {
    pub fn load(zones: &'a [Zone]) -> Result<Self, String> {
        let mut cache: HashMap<(&str, u32, u32), Audio> = HashMap::new();
        let mut size = 0usize;
        let mut loaded = vec![];
        for z in zones {
            let key = (z.id.as_str(), z.offset, z.length);
            if let std::collections::hash_map::Entry::Vacant(slot) = cache.entry(key) {
                let mut file =
                    hound::WavReader::open(library::root().join(format!("{}.wav", z.id)))
                        .map_err(|_| "サンプルが見つかりません")?;
                let len = file.duration().saturating_sub(z.offset).min(z.length) as usize;
                size += len;
                if len != z.length as usize || len == 0 || size > 44100 * 300 {
                    return Err("サンプルの開始・長さ・合計時間を確認してください".into());
                }
                file.seek(z.offset).map_err(|e| e.to_string())?;
                let mut input = file.samples::<i16>();
                let mut get = || {
                    input
                        .next()
                        .ok_or("サンプルが短すぎます".to_owned())?
                        .map(|x| x as f32 / 32768.)
                        .map_err(|e| e.to_string())
                };
                let mut frames = Vec::with_capacity(len);
                for _ in 0..len {
                    frames.push([get()?, get()?]);
                }
                slot.insert(Arc::new(frames));
            }
            loaded.push((z, cache[&key].clone()))
        }
        Ok(Self {
            zones: loaded,
            counts: HashMap::new(),
        })
    }
    pub fn trigger(&mut self, n: &crate::Note) -> Option<Voice<'a>> {
        let mut matches = self.zones.iter().filter(|(z, _)| {
            z.track == n.track
                && (z.low..=z.high).contains(&n.pitch)
                && (z.min..=z.max).contains(&n.vel)
        });
        let count = matches.clone().count();
        if count == 0 {
            return None;
        }
        let counter = self.counts.entry((n.track, n.pitch)).or_default();
        let (zone, data) = matches.nth(*counter % count)?;
        *counter += 1;
        Some(Voice {
            gate: usize::MAX,
            zone,
            data: data.clone(),
            ratio: 2f64.powf(
                (n.pitch as f64 + n.detune / 100. - zone.root as f64 + zone.transpose as f64) / 12.,
            ),
        })
    }
}
impl Voice<'_> {
    pub fn polyphony(&self) -> usize {
        self.zone.voices as usize
    }
    pub fn release_frames(&self) -> usize {
        (self.zone.release as f64 * 44.1).round() as usize
    }
    pub fn sample(&self, i: usize, remaining: usize, position: f64) -> [f32; 2] {
        let pos = position * self.ratio;
        let len = self.data.len();
        if !self.zone.repeat && pos >= len as f64 {
            return [0.; 2];
        }

        let first = self.zone.loop_start as usize;
        let end = if self.zone.loop_end == 0 {
            len
        } else {
            self.zone.loop_end as usize
        };
        let index = |i: usize| {
            let point = if self.zone.repeat && i >= end {
                first + (i - first) % (end - first)
            } else {
                i.min(len - 1)
            };
            if self.zone.reverse {
                len - 1 - point
            } else {
                point
            }
        };
        let a = index(pos as usize);
        let b = index(pos as usize + 1);
        let x = pos.fract() as f32;
        let ramp = |samples: usize, ms: u16| {
            if ms == 0 {
                1.
            } else {
                (samples as f32 / (ms as f32 * 44.1)).min(1.)
            }
        };

        let held = i.min(self.gate);
        let after_attack = held.saturating_sub((self.zone.attack as f32 * 44.1) as usize);
        let sustain = self.zone.sustain as f32 / 100.;
        let env = ramp(held, self.zone.attack)
            * (1. - (1. - sustain) * ramp(after_attack, self.zone.decay))
            * ramp(remaining, self.zone.release);
        std::array::from_fn(|k| (self.data[a][k] * (1. - x) + self.data[b][k] * x) * env)
    }
}

#[test]
fn reverse_subloop_sustain_and_release() {
    let zone:Zone=serde_json::from_value(serde_json::json!({"track":0,"id":"0".repeat(32),"root":60,"low":0,"high":127,"min":1,"max":127,"offset":0,"length":4,"attack":0,"release":10,"repeat":true,"reverse":true,"sustain":50,"loop_start":1,"loop_end":3,"voices":1})).unwrap();
    assert!(zone.valid());
    let v = Voice {
        zone: &zone,
        data: Arc::new(vec![[0.; 2], [0.25; 2], [0.5; 2], [1.; 2]]),
        ratio: 1.,
        gate: 40,
    };
    assert_eq!(v.sample(0, 500, 0.), [0.5; 2]);
    assert_eq!(v.sample(3, 490, 3.), [0.25; 2]);
    assert_eq!(v.sample(4, 482, 4.), [0.125; 2]);
    assert_eq!(v.sample(480, 0, 480.), [0.; 2]);
    assert_eq!(v.polyphony(), 1);
}

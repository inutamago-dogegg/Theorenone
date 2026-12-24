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
                if len == 0 || size > 44100 * 300 {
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
            zone,
            data: data.clone(),
            ratio: 2f64.powf((n.pitch as f64 - zone.root as f64) / 12.),
        })
    }
}
impl Voice<'_> {
    pub fn sample(&self, i: usize, remaining: usize) -> [f32; 2] {
        let pos = i as f64 * self.ratio;
        let len = self.data.len();
        if !self.zone.repeat && pos >= len as f64 {
            return [0.; 2];
        }
        let a = pos as usize % len;
        let b = if a + 1 == len {
            if self.zone.repeat { 0 } else { a }
        } else {
            a + 1
        };
        let x = pos.fract() as f32;
        let ramp = |samples: usize, ms: u16| {
            if ms == 0 {
                1.
            } else {
                (samples as f32 / (ms as f32 * 44.1)).min(1.)
            }
        };
        let env = ramp(i, self.zone.attack) * ramp(remaining, self.zone.release);
        std::array::from_fn(|k| (self.data[a][k] * (1. - x) + self.data[b][k] * x) * env)
    }
}

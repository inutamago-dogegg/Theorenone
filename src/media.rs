fn hundred() -> u16 {
    100
}
use serde::Deserialize;
use std::{fs::File, io::BufReader};

#[derive(Deserialize)]
pub struct Region {
    pub id: String,
    #[serde(default = "hundred")]
    pub stretch: u16,
    #[serde(default)]
    pub shift: i8,
    #[serde(default = "hundred")]
    clip_gain: u16,
    #[serde(default)]
    fade_in: u32,
    #[serde(default)]
    fade_out: u32,
    #[serde(default)]
    reverse: bool,
    pub start: u32,
    pub offset: u32,
    pub length: u32,
    pub pan: f32,
    pub gain: f32,
    pub track: u8,
}
impl Region {
    pub fn valid(&self) -> bool {
        self.length > 0
            && self.length <= 39690000
            && (25..=400).contains(&self.stretch)
            && self.shift.abs_diff(0) <= 24
            && self.clip_gain <= 10000
            && self.length as u64 * self.stretch as u64 <= 3969000000
            && self.offset <= 39690000
            && self.start <= 20000000
            && self.pan.abs() <= 1.
            && (0.0..=2.0).contains(&self.gain)
            && self.id.len() == 32
            && self.id.bytes().all(|b| b.is_ascii_hexdigit())
    }
}
pub struct Stream<'a> {
    file: hound::WavReader<BufReader<File>>,
    source_offset: u32,
    start: usize,
    end: usize,
    pub region: &'a Region,
}
impl<'a> Stream<'a> {
    pub fn open(region: &'a Region, start: usize, from: usize) -> Result<Self, String> {
        let (path, source_offset, length) = crate::warp::prepare(region)?;
        let mut file = hound::WavReader::open(path).map_err(|_| {
            format!(
                "Track {} 素材を再指定してください",
                region.track as usize + 1
            )
        })?;
        let spec = file.spec();
        if spec.sample_rate != 44100 || spec.channels != 2 || spec.bits_per_sample != 16 {
            return Err("素材形式を確認してください".into());
        }
        let offset = source_offset as usize + from.saturating_sub(start);
        let end = start + length.min(file.duration().saturating_sub(source_offset)) as usize;
        if end > from {
            file.seek(offset as u32).map_err(|e| e.to_string())?
        }
        Ok(Self {
            file,
            source_offset,
            start,
            end,
            region,
        })
    }
    pub fn mix(&mut self, base: usize, buf: &mut [[f32; 2]]) -> Result<(), String> {
        let from = self.start.max(base);
        let to = self.end.min(base + buf.len());
        if from >= to {
            return Ok(());
        }
        if self.region.reverse {
            self.file
                .seek(self.source_offset + (self.end - to) as u32)
                .map_err(|e| e.to_string())?
        }
        let mut input = self.file.samples::<i16>();
        for j in from..to {
            let t = if self.region.reverse {
                to - 1 - (j - from)
            } else {
                j
            };
            let frame = &mut buf[t - base];
            let fade = if self.region.fade_in == 0 {
                1.
            } else {
                ((t - self.start) as f32 / self.region.fade_in as f32).min(1.)
            } * if self.region.fade_out == 0 {
                1.
            } else {
                ((self.end - 1 - t) as f32 / self.region.fade_out as f32).min(1.)
            };
            for (ch, value) in frame.iter_mut().enumerate() {
                let pan = if ch == 0 {
                    -self.region.pan
                } else {
                    self.region.pan
                };
                let sample = input
                    .next()
                    .ok_or("素材が途中で切れています")?
                    .map_err(|e| e.to_string())?;
                *value += sample as f32 / 32768.
                    * fade
                    * (self.region.clip_gain as f32 / 100.)
                    * self.region.gain
                    * (1. + pan).sqrt();
            }
        }
        Ok(())
    }
}

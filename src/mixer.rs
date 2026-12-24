use serde::Deserialize;
pub type Frame = [f32; 2];
#[derive(Deserialize)]
pub struct Point {
    tick: u32,
    value: f32,
    curve: u8,
}
#[derive(Deserialize)]
pub struct Channel {
    track: u8,
    lowpass: u16,
    drive: u8,
    send: u8,
    delay: u8,
    mono: bool,
    invert: bool,
    automation: Vec<Point>,
}
impl Channel {
    pub fn valid(&self) -> bool {
        self.lowpass >= 20
            && self.lowpass <= 22000
            && self.drive <= 100
            && self.send <= 100
            && self.delay <= 100
            && self.automation.len() <= 10000
            && self
                .automation
                .iter()
                .all(|p| p.tick <= 20000000 && p.curve <= 2 && (0.0..=2.0).contains(&p.value))
            && self.automation.windows(2).all(|p| p[0].tick < p[1].tick)
    }
}
struct Strip<'a> {
    config: &'a Channel,
    filter: Frame,
    control: Vec<(usize, f32, u8)>,
}
impl Strip<'_> {
    fn level(&self, time: usize) -> f32 {
        let n = self.control.partition_point(|x| x.0 <= time);
        if n == 0 {
            return self.control.first().map_or(1., |p| p.1);
        }
        let (at, value, curve) = self.control[n - 1];
        if n == self.control.len() || curve == 1 {
            return value;
        }
        let (next, target, _) = self.control[n];
        let t = (time - at) as f32 / (next - at) as f32;
        value + (target - value) * if curve == 2 { t * t * (3. - 2. * t) } else { t }
    }
}
pub struct Mixer<'a> {
    pub tracks: Vec<Vec<Frame>>,
    strips: Vec<Strip<'a>>,
    room: Vec<Frame>,
    echo: Vec<Frame>,
}
impl<'a> Mixer<'a> {
    pub fn new(settings: &'a [Channel], sample: impl Fn(u32) -> usize) -> Self {
        Self {
            tracks: (0..256).map(|_| vec![]).collect(),
            strips: settings
                .iter()
                .map(|config| Strip {
                    config,
                    filter: [0.; 2],
                    control: config
                        .automation
                        .iter()
                        .map(|p| (sample(p.tick), p.value, p.curve))
                        .collect(),
                })
                .collect(),
            room: vec![[0.; 2]; 44100],
            echo: vec![[0.; 2]; 44100],
        }
    }
    pub fn channel(&mut self, id: u8) -> &mut [Frame] {
        let frames = &mut self.tracks[id as usize];
        if frames.is_empty() {
            frames.resize(2048, [0.; 2])
        }
        frames
    }
    pub fn process(&mut self, base: usize, out: &mut [Frame]) {
        let mut wet = [[0.; 2]; 2048];
        let mut echo = [[0.; 2]; 2048];
        for (i, frames) in self
            .tracks
            .iter_mut()
            .enumerate()
            .filter(|(_, f)| !f.is_empty())
        {
            if let Some(strip) = self
                .strips
                .iter_mut()
                .find(|s| s.config.track as usize == i)
            {
                let c = strip.config;
                let alpha = if c.lowpass == 22000 {
                    1.
                } else {
                    1. - (-std::f32::consts::TAU * c.lowpass as f32 / 44100.).exp()
                };
                for (j, frame) in frames.iter_mut().take(out.len()).enumerate() {
                    let level = strip.level(base + j) * if c.invert { -1. } else { 1. };
                    if c.mono {
                        *frame = [(frame[0] + frame[1]) * 0.5; 2]
                    }
                    for (k, x) in frame.iter_mut().enumerate() {
                        strip.filter[k] += alpha * (*x - strip.filter[k]);
                        *x = strip.filter[k] * level;
                        if c.drive != 0 {
                            *x = (*x * (1. + c.drive as f32 / 20.)).tanh()
                        }
                        wet[j][k] += *x * c.send as f32 / 100.;
                        echo[j][k] += *x * c.delay as f32 / 100.;
                    }
                }
            }
            for (sum, x) in out.iter_mut().zip(frames.iter_mut()) {
                sum[0] += x[0];
                sum[1] += x[1];
                *x = [0.; 2]
            }
        }
        if self.strips.is_empty() {
            return;
        }
        for (j, frame) in out.iter_mut().enumerate() {
            let at = (base + j) % 44100;
            self.room[at] = wet[j];
            self.echo[at] = echo[j];
            for (k, x) in frame.iter_mut().enumerate() {
                for (tap, amp) in [
                    (1319, 0.19),
                    (2221, 0.16),
                    (3659, 0.15),
                    (5953, 0.13),
                    (10259, 0.1),
                    (16319, 0.08),
                    (24109, 0.05),
                    (39239, 0.03),
                ] {
                    *x += self.room[(at + 44100 - tap - 173 * k) % 44100][k] * amp;
                }
                *x += self.echo[(at + 33075) % 44100][1 - k] * 0.5
                    + self.echo[(at + 22050) % 44100][k] * 0.25
                    + self.echo[(at + 11025) % 44100][1 - k] * 0.125;
            }
        }
    }
}

use serde::Deserialize;
pub type Frame = [f32; 2];
#[derive(Deserialize)]
pub struct Point {
    #[serde(default)]
    lane: usize,
    tick: u32,
    value: f32,
    curve: u8,
}

#[derive(Deserialize)]
struct Modulator {
    lane: usize,
    period: f64,
    depth: f32,
    wave: String,
    seed: u32,
    steps: Vec<f32>,
}
impl Modulator {
    fn valid(&self) -> bool {
        self.lane < 5
            && (1.0..=20_000_000.).contains(&self.period)
            && (0.0..=1.).contains(&self.depth)
            && self.steps.len() <= 256
            && self.steps.iter().all(|x| (0.0..=1.).contains(x))
            && match self.wave.as_str() {
                "steps" | "draw" => !self.steps.is_empty(),
                "sine" | "triangle" | "square" | "saw" | "random" => true,
                _ => false,
            }
    }
    fn gain(&self, tick: f64) -> f32 {
        let x = tick / self.period;
        let phase = x.fract();
        let y = match self.wave.as_str() {
            "sine" => 0.5 + 0.5 * (phase * std::f64::consts::TAU).cos() as f32,
            "triangle" => (phase * 2. - 1.).abs() as f32,
            "square" => {
                if phase < 0.5 {
                    1.
                } else {
                    0.
                }
            }
            "saw" => phase as f32,
            "random" => {
                let mut n = (x as u32).wrapping_add(self.seed).wrapping_mul(0x9e3779b1);
                n ^= n >> 16;
                n = n.wrapping_mul(0x85ebca6b);
                n as f32 / u32::MAX as f32
            }
            _ => {
                let len = self.steps.len();
                let pos = phase * len as f64;
                let i = (pos as usize) % len;
                let a = self.steps[i];
                if self.wave == "steps" {
                    a
                } else {
                    a + (self.steps[(i + 1) % len] - a) * pos.fract() as f32
                }
            }
        };
        1. - self.depth * (1. - y)
    }
}
fn interpolate(a: f32, b: f32, t: f32, curve: u8) -> f32 {
    let eased = match curve {
        1 => 0.,
        2 => t * t * (3. - 2. * t),
        3 => t * t,
        4 => t * (2. - t),
        5 => (2_f32.powf(5. * t) - 1.) / 31.,
        6 => 3. * (1. - t).powi(2) * t * 0.15 + 3. * (1. - t) * t * t * 0.95 + t * t * t,
        7 if a > 0. && b > 0. => return a * (b / a).powf(t),
        _ => t,
    };
    a + (b - a) * eased
}
fn unity() -> f32 {
    1.
}
#[derive(Deserialize)]
pub struct Channel {
    track: u8,
    #[serde(default)]
    modulators: Vec<Modulator>,
    #[serde(default = "unity")]
    bus_gain: f32,
    #[serde(default)]
    depth: u8,
    #[serde(default)]
    sidechain: Option<u8>,
    tone: Option<Tone>,
    lowpass: u16,
    drive: u8,
    send: u8,
    space: Option<String>,
    delay: u8,
    mono: bool,
    invert: bool,
    automation: Vec<Point>,
}
impl Channel {
    pub fn sends_to_hall(&self) -> bool {
        self.space.as_deref() == Some("hall")
            && (self.send > 0 || self.automation.iter().any(|p| p.lane == 1 && p.value > 0.))
    }
    pub fn pan_track(&self) -> Option<u8> {
        self.automation.iter().any(|p| p.lane == 5).then_some(self.track)
    }
    pub fn pan_events(&self, time: impl Fn(u32) -> f64) -> Vec<(u32, u8)> {
        let mut events = Vec::new();
        let mut previous: Option<&Point> = None;
        let cc = |pan: f32| (64. + pan * if pan < 0. { 64. } else { 63. }).round() as u8;
        for p in self.automation.iter().filter(|p| p.lane == 5) {
            if let Some(a) = previous {
                if a.curve != 1 && a.value != p.value {
                    let start = time(a.tick);
                    let duration = time(p.tick) - start;
                    // Limit redundant events on long ramps and retain exact endpoints.
                    let step = ((p.tick - a.tick) / 256).max(10);
                    for tick in (a.tick + step..p.tick).step_by(step as usize) {
                        let t = ((time(tick) - start) / duration) as f32;
                        let v = cc(interpolate(a.value, p.value, t, a.curve));
                        if events.last().is_some_and(|&(_, last)| last != v) {
                            events.push((tick, v));
                        }
                    }
                }
            } else if p.tick > 0 {
                events.push((0, cc(p.value)));
            }
            events.push((p.tick, cc(p.value)));
            previous = Some(p);
        }
        events
    }
    pub fn valid(&self) -> bool {
        (0.0..=2.0).contains(&self.bus_gain)
            && self.tone.as_ref().is_none_or(Tone::valid)
            && self.modulators.len() <= 5
            && self.modulators.iter().all(Modulator::valid)
            && self.depth <= 100
            && self.sidechain != Some(self.track)
            && self.lowpass >= 20
            && self.lowpass <= 22000
            && self.drive <= 100
            && self.send <= 100
            && self.delay <= 100
            && self.automation.len() <= 10000
            && self.automation.iter().all(|p| {
                p.lane < 6
                    && p.tick <= 20000000
                    && p.curve <= 7
                    && match p.lane {
                        0 => (0.0..=2.0).contains(&p.value),
                        4 => (20.0..=22000.0).contains(&p.value),
                        5 => (-1.0..=1.0).contains(&p.value),
                        _ => (0.0..=1.0).contains(&p.value),
                    }
            })
            && (0..6).all(|i| {
                self.automation
                    .iter()
                    .filter(|p| p.lane == i)
                    .map(|p| p.tick)
                    .is_sorted_by(|a, b| a < b)
            })
    }
}
struct Strip<'a> {
    config: &'a Channel,
    shaping: Shaping,
    filter: Frame,
    envelope: f32,
    duck: Vec<f32>,
    control: [Vec<(usize, f32, u8)>; 6],
}
impl Strip<'_> {
    fn value(&self, lane: usize, time: usize, default: f32, tick: f64) -> f32 {
        let mut v = self.base_value(lane, time, default);
        for m in &self.config.modulators {
            if m.lane == lane {
                v *= m.gain(tick)
            }
        }
        if lane == 4 { v.max(20.) } else { v }
    }
    fn base_value(&self, lane: usize, time: usize, default: f32) -> f32 {
        let control = &self.control[lane];
        let n = control.partition_point(|x| x.0 <= time);
        if n == 0 {
            return control.first().map_or(default, |p| p.1);
        }
        let (at, value, curve) = control[n - 1];
        if n == control.len() || curve == 1 {
            return value;
        }
        let (next, target, _) = control[n];
        let t = (time - at) as f32 / (next - at) as f32;
        interpolate(value, target, t, curve)
    }
}
struct Line {
    data: Vec<f32>,
    pos: usize,
}
impl Line {
    fn new(n: usize) -> Self {
        Self { data: vec![0.; n], pos: 0 }
    }
    fn push(&mut self, x: f32) {
        self.data[self.pos] = flush(x);
        self.pos += 1;
        if self.pos == self.data.len() { self.pos = 0; }
    }
}
fn flush(x: f32) -> f32 {
    if x.abs() < 1e-20 { 0. } else { x }
}

struct Hall {
    low: Frame,
    diffuse: [[Line; 4]; 2],
    lines: [Line; 8],
    gain: [f32; 8],
    damp: [f32; 8],
}
impl Hall {
    fn new() -> Self {
        let lengths = [1151, 1283, 1429, 1559, 1699, 1867, 2017, 2203];
        Self {
            low: [0.; 2],
            diffuse: [[113, 181, 307, 443], [127, 211, 337, 479]].map(|ns| ns.map(Line::new)),
            lines: lengths.map(Line::new),
            gain: lengths.map(|n| 0.001_f32.powf(n as f32 / (44100. * 1.8))),
            damp: [0.; 8],
        }
    }
    fn step(&mut self, mut input: Frame) -> Frame {
        for (k, x) in input.iter_mut().enumerate() {
            self.low[k] = flush(self.low[k] + 0.0281 * (*x - self.low[k]));
            *x -= self.low[k];
            for line in &mut self.diffuse[k] {
                let y = line.data[line.pos] - 0.65 * *x;
                line.push(*x + 0.65 * y);
                *x = y;
            }
        }
        // Householder reflection across the plane normal to (1, ..., 1).
        let y = self.lines.each_ref().map(|l| l.data[l.pos]);
        let twice_mean = y.iter().sum::<f32>() * 0.25;
        for i in 0..8 {
            self.damp[i] = flush(0.8 * (y[i] - twice_mean) + 0.2 * self.damp[i]);
            self.lines[i].push(input[i % 2] + self.gain[i] * self.damp[i]);
        }
        let [a,b,c,d,e,f,g,h] = y;
        [0.22 * (a+b-c-d+e-f+g-h), 0.22 * (a-b+c-d-e-f+g+h)]
    }
}

const HALL_HOP: usize = 4 * 44100;

pub fn hall_pre(start: usize) -> usize {
    // The previous Hall still rings. Warm up the strips and pre-delay before it starts.
    (start / HALL_HOP * HALL_HOP).saturating_sub(HALL_HOP + 88200)
}

struct HallPair {
    current: Hall,
    previous: Hall,
}
impl HallPair {
    fn step(&mut self, time: usize, input: Frame) -> Frame {
        let offset = time % HALL_HOP;
        if offset == 0 && time != 0 {
            self.previous = std::mem::replace(&mut self.current, Hall::new());
        }
        // Crossfade the send for 0.4 s, leaving 3.6 s for the old tail.
        let old = if time >= HALL_HOP && offset < 17640 {
            let t = offset as f32 / 17640.;
            let gain = 1. - t * t * (3. - 2. * t);
            input.map(|x| x * gain)
        } else {
            [0.; 2]
        };
        let a = self.current.step([input[0] - old[0], input[1] - old[1]]);
        if time < HALL_HOP {
            return a;
        }
        let b = self.previous.step(old);
        [a[0] + b[0], a[1] + b[1]]
    }
}

pub struct Mixer<'a> {
    pub tracks: Vec<Vec<Frame>>,
    pub peaks: Vec<(u8, Frame)>,
    pub measure_from: Option<usize>,
    strips: Vec<Strip<'a>>,
    clock: Vec<(usize, u32, f64)>,
    room: Vec<Frame>,
    hall: Option<HallPair>,
    echo: Vec<Frame>,
}
impl<'a> Mixer<'a> {
    pub fn new(settings: &'a [Channel], sample: impl Fn(u32) -> usize) -> Self {
        Self {
            clock: vec![(0, 0, 960. / 22050.)],
            peaks: vec![],
            measure_from: None,
            tracks: (0..256).map(|_| vec![]).collect(),
            strips: settings
                .iter()
                .map(|config| Strip {
                    config,
                    shaping: Shaping::default(),
                    filter: [0.; 2],
                    envelope: 0.,
                    duck: if config.sidechain.is_some() {
                        vec![1.; 2048]
                    } else {
                        vec![]
                    },
                    control: std::array::from_fn(|lane| {
                        config
                            .automation
                            .iter()
                            .filter(|p| p.lane == lane)
                            .map(|p| (sample(p.tick), p.value, p.curve))
                            .collect()
                    }),
                })
                .collect(),
            room: vec![[0.; 2]; 44100],
            hall: None,
            echo: vec![[0.; 2]; 44100],
        }
    }

    pub fn enable_hall(&mut self) {
        self.hall = Some(HallPair { current: Hall::new(), previous: Hall::new() });
    }
    pub fn tempo_map(&mut self, clock: Vec<(usize, u32, f64)>) {
        self.clock = clock;
    }
    pub fn panned_channel(&mut self, id: u8) -> (&mut [Frame], Option<impl Fn(usize) -> f32 + '_>) {
        self.channel(id);
        let strip = self.strips.iter().find(|s| s.config.track == id && !s.control[5].is_empty());
        (&mut self.tracks[id as usize], strip.map(|s| move |time| s.base_value(5, time, 0.)))
    }
    pub fn channel(&mut self, id: u8) -> &mut [Frame] {
        let frames = &mut self.tracks[id as usize];
        if frames.is_empty() {
            frames.resize(2048, [0.; 2])
        }
        frames
    }
    pub fn process(&mut self, base: usize, out: &mut [Frame]) {
        // Capture all keys before any strip is processed or cleared.
        for strip in &mut self.strips {
            if let Some(key) = strip.config.sidechain {
                let source = &self.tracks[key as usize];
                for (j, gain) in strip.duck.iter_mut().take(out.len()).enumerate() {
                    let peak = source.get(j).map_or(0., |p| p[0].abs().max(p[1].abs()));
                    let coeff = if peak > strip.envelope {
                        0.005
                    } else {
                        0.00025
                    };
                    strip.envelope += (peak - strip.envelope) * coeff;
                    *gain = 1. - (strip.envelope * 4.).min(1.) * strip.config.depth as f32 / 100.;
                }
            }
        }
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
                let gains = c.tone.as_ref().map(Tone::gains);
                let alpha = if c.lowpass == 22000 {
                    1.
                } else {
                    1. - (-std::f32::consts::TAU * c.lowpass as f32 / 44100.).exp()
                };
                for (j, frame) in frames.iter_mut().take(out.len()).enumerate() {
                    let time = base + j;
                    let tick = if c.modulators.is_empty() {
                        0.
                    } else {
                        let (at, t, step) =
                            self.clock[self.clock.partition_point(|x| x.0 <= time) - 1];
                        t as f64 + (time - at) as f64 * step
                    };
                    let send = strip.value(1, time, c.send as f32 / 100., tick);
                    let delay = strip.value(2, time, c.delay as f32 / 100., tick);
                    let drive = strip.value(3, time, c.drive as f32 / 100., tick);
                    let alpha = if strip.control[4].is_empty() && c.modulators.is_empty() {
                        alpha
                    } else {
                        let hz = strip.value(4, time, c.lowpass as f32, tick);
                        if hz >= 22000. {
                            1.
                        } else {
                            1. - (-std::f32::consts::TAU * hz / 44100.).exp()
                        }
                    };
                    let level = strip.value(0, time, 1., tick) * if c.invert { -1. } else { 1. };
                    if c.mono {
                        *frame = [(frame[0] + frame[1]) * 0.5; 2]
                    }
                    for (k, x) in frame.iter_mut().enumerate() {
                        strip.filter[k] += alpha * (*x - strip.filter[k]);
                        *x = strip.filter[k] * level;
                        if drive != 0. {
                            *x = (*x * (1. + drive * 5.)).tanh()
                        }
                    }
                    if let Some(g) = gains {
                        strip.shaping.apply(frame, g);
                    }
                    for (k, x) in frame.iter_mut().enumerate() {
                        *x *= c.bus_gain * strip.duck.get(j).copied().unwrap_or(1.);
                        wet[j][k] += *x * send;
                        echo[j][k] += *x * delay;
                    }
                }
            }
            if let Some(start) = self.measure_from {
                let mut peak = [0f32; 2];
                for v in frames
                    .iter()
                    .take(out.len())
                    .skip(start.saturating_sub(base))
                {
                    peak[0] = peak[0].max(v[0].abs());
                    peak[1] = peak[1].max(v[1].abs());
                }
                if peak != [0.; 2] {
                    self.peaks.push((i as u8, peak));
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
            let hall = self.hall.as_mut().map(|h| {
                h.step(base + j, self.room[(at + 44100 - 750) % 44100])
            });
            for (k, x) in frame.iter_mut().enumerate() {
                if let Some(returned) = hall {
                    *x += returned[k];
                } else {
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
                }
                *x += self.echo[(at + 33075) % 44100][1 - k] * 0.5
                    + self.echo[(at + 22050) % 44100][k] * 0.25
                    + self.echo[(at + 11025) % 44100][1 - k] * 0.125;
            }
        }
    }
}

#[test]
fn hall_impulse() {
    use std::io::Write;
    let render = |space: Option<&str>, send: u8, count: u8, block: usize, seconds: usize| {
        let channels: Vec<Channel> = (0..count).map(|track| serde_json::from_value(serde_json::json!({
            "track":track,"lowpass":22000,"send":send,"space":space,"delay":0,
            "drive":0,"invert":false,"mono":false,"automation":[]
        })).unwrap()).collect();
        let mut mixer = Mixer::new(&channels, |_| 0);
        if channels.iter().any(Channel::sends_to_hall) {
            mixer.enable_hall();
        }
        for i in 0..count {
            mixer.channel(i)[0] = [1. / count as f32; 2];
        }
        let mut out = vec![[0.; 2]; 44100 * seconds];
        let start = std::time::Instant::now();
        for (i, chunk) in out.chunks_mut(block).enumerate() {
            mixer.process(i * block, chunk);
        }
        if count == 32 {
            let _ = writeln!(std::io::stderr(), "32 tracks, 1 s: {:?}", start.elapsed());
        }
        out
    };
    let hall = Some("hall");
    let y = render(hall, 100, 1, 2048, 3);
    assert_eq!(y, render(hall, 100, 1, 137, 3));
    let tail = &y[4410..22050];
    assert!(tail.iter().filter(|p| p[0].abs() > 1e-6).count() > tail.len() * 9 / 10);
    let energy = |p: &Frame| (p[0] as f64).powi(2) + (p[1] as f64).powi(2);
    let diff: f64 = tail.iter().map(|p| ((p[0] - p[1]) as f64).powi(2)).sum();
    assert!(diff > 0.3 * tail.iter().map(energy).sum::<f64>());
    // Integrate backwards, excluding the dry impulse.
    let total: f64 = y[1..].iter().map(energy).sum();
    let mut remaining = 0.;
    let last = (1..y.len()).rev().find(|&i| {
        remaining += energy(&y[i]);
        remaining >= total * 1e-6
    }).unwrap();
    let rt = (last - 750 - 1151) as f64 / 44100.;
    let _ = writeln!(std::io::stderr(), "RT60 {rt:.3} s, wet {:.2} dB", 10. * (total / 2.).log10());
    assert!((1.35..=2.25).contains(&rt));
    let dry = render(None, 0, 1, 512, 1);
    assert_eq!(dry, render(hall, 0, 1, 512, 1));
    let mut room = dry;
    for (tap, amp) in [(1319, 0.19), (2221, 0.16), (3659, 0.15), (5953, 0.13),
                       (10259, 0.1), (16319, 0.08), (24109, 0.05), (39239, 0.03)] {
        room[tap][0] = amp;
        room[tap + 173][1] = amp;
    }
    assert_eq!(room, render(None, 100, 1, 512, 1));
    let mut fx = Hall::new();
    let start = std::time::Instant::now();
    for p in &y[..44100] {
        std::hint::black_box(fx.step(*p));
    }
    let _ = writeln!(std::io::stderr(), "Hall, 1 s: {:?}", start.elapsed());
    std::hint::black_box(render(hall, 100, 32, 2048, 1));
}

#[test]
fn pan_uses_absolute_frames() {
    let channels: Vec<Channel> = serde_json::from_value(serde_json::json!([{
        "track":0,"lowpass":22000,"send":0,"delay":0,"drive":0,"invert":false,"mono":false,
        "automation":[{"lane":5,"tick":100,"value":-1,"curve":0},
                      {"lane":5,"tick":200,"value":1,"curve":1}]
    }])).unwrap();
    assert!(channels[0].valid());
    for speed in [1, 2] {
        let mut mixer = Mixer::new(&channels, |t| t as usize * speed);
        assert!(mixer.panned_channel(1).1.is_none());
        let (_, pan) = mixer.panned_channel(0);
        let pan = pan.unwrap();
        assert_eq!(pan(175 * speed), 0.5);
        assert_eq!(pan(0), -1.);
        assert_eq!(pan(200 * speed), 1.);
    }
}
#[test]
fn muted_key_controls_bus_independently_of_strip_order() {
    for key in [0, 1] {
        let target = 1 - key;
        let config:Vec<Channel>=serde_json::from_value(serde_json::json!([
 {"track":key,"bus_gain":0,"lowpass":22000,"send":0,"delay":0,"drive":0,"invert":false,"mono":false,"automation":[]},
 {"track":target,"bus_gain":0.5,"sidechain":key,"depth":75,"lowpass":22000,"send":0,"delay":0,"drive":0,"invert":false,"mono":false,"automation":[]}
 ])).unwrap();
        let mut mixer = Mixer::new(&config, |_| 0);
        mixer.channel(key).fill([1., 1.]);
        mixer.channel(target).fill([0.5, 0.5]);
        let mut out = [[0.; 2]; 1024];
        mixer.process(0, &mut out);
        assert!(out[0][0] > 0.23 && out[0][0] < 0.25);
        assert_eq!(out[1023], [0.0625; 2]);
    }
}

#[derive(Deserialize)]
struct Tone {
    eq: [i8; 3],
    threshold: i8,
    ratio: u8,
    attack: u16,
    release: u16,
    makeup: i8,
}
impl Tone {
    fn valid(&self) -> bool {
        self.eq.iter().all(|v| (-18..=18).contains(v))
            && (-60..=0).contains(&self.threshold)
            && (1..=20).contains(&self.ratio)
            && (1..=200).contains(&self.attack)
            && (5..=2000).contains(&self.release)
            && (-12..=24).contains(&self.makeup)
    }
    fn gains(&self) -> Gains {
        let amp = |db: i8| 10f32.powf(db as f32 / 20.);
        let slew = |ms: u16| 1. - (-1. / (44.1 * ms as f32)).exp();
        Gains {
            eq: self.eq.map(amp),
            threshold: amp(self.threshold),
            slope: 1. / self.ratio as f32 - 1.,
            attack: slew(self.attack),
            release: slew(self.release),
            makeup: amp(self.makeup),
        }
    }
}
#[derive(Clone, Copy)]
struct Gains {
    eq: [f32; 3],
    threshold: f32,
    slope: f32,
    attack: f32,
    release: f32,
    makeup: f32,
}
#[derive(Default)]
struct Shaping {
    low: Frame,
    mid: Frame,
    reduction: f32,
}
impl Shaping {
    fn apply(&mut self, frame: &mut Frame, g: Gains) {
        // Complementary first-order bands split at 200 Hz and 4 kHz.
        for (i, x) in frame.iter_mut().enumerate() {
            self.low[i] += 0.028093 * (*x - self.low[i]);
            self.mid[i] += 0.43442 * (*x - self.mid[i]);
            *x = *x * g.eq[2]
                + self.mid[i] * (g.eq[1] - g.eq[2])
                + self.low[i] * (g.eq[0] - g.eq[1]);
        }
        let peak = frame[0].abs().max(frame[1].abs());
        let target = if peak > g.threshold {
            1. - (peak / g.threshold).powf(g.slope)
        } else {
            0.
        };
        self.reduction += (target - self.reduction)
            * if target > self.reduction {
                g.attack
            } else {
                g.release
            };
        for x in frame {
            *x *= (1. - self.reduction) * g.makeup;
        }
    }
}
#[test]
fn stereo_compression_and_eq() {
    let mut s = Shaping::default();
    let mut t = Tone {
        eq: [0; 3],
        threshold: -20,
        ratio: 2,
        attack: 1,
        release: 50,
        makeup: 0,
    };
    let mut out = [0.; 2];
    for _ in 0..2048 {
        out = [1., 0.25];
        s.apply(&mut out, t.gains());
    }
    assert!((out[0] - 0.31623).abs() < 0.001);
    assert_eq!(out[0], 4. * out[1]);
    t.eq = [-6, 0, 0];
    t.ratio = 1;
    let mut s = Shaping::default();
    for _ in 0..2048 {
        out = [1., 0.];
        s.apply(&mut out, t.gains());
    }
    assert!((out[0] - 0.50119).abs() < 0.001);
}

#[test]
fn musical_curves_and_repeatable_modulation() {
    assert_eq!(interpolate(100., 10000., 0.5, 7), 1000.);
    assert_eq!(interpolate(100., 10000., 0.5, 0), 5050.);
    for k in 0..=7 {
        assert!((0.0..=1.0).contains(&interpolate(0., 1., 0.4, k)))
    }
    let m = Modulator {
        lane: 0,
        period: 960.,
        depth: 1.,
        seed: 42,
        wave: "steps".into(),
        steps: vec![1., 0.],
    };
    assert_eq!(m.gain(480.), 0.);
    assert_eq!(m.gain(960.), 1.);
}

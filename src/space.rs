// 部屋とホールの響き。決まった響きの形を音に畳み込む。
// 形は2秒より短いので、曲の途中から鳴らしても、頭から鳴らした時と同じ響きになる。
use crate::mixer::Frame;
use serde::Deserialize;
use std::sync::LazyLock;

pub const BLOCK: usize = 2048;
const SIZE: usize = BLOCK * 2;
const RATE: f32 = 44100.;

#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Space {
    Room,
    Hall,
}

type C = [f32; 2];
fn mul(a: C, b: C) -> C {
    [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]
}

static TURNS: LazyLock<Vec<C>> = LazyLock::new(|| {
    (0..SIZE / 2)
        .map(|k| {
            let (s, c) = (-std::f64::consts::TAU * k as f64 / SIZE as f64).sin_cos();
            [c as f32, s as f32]
        })
        .collect()
});

fn fft(x: &mut [C]) {
    let n = x.len();
    let bits = n.trailing_zeros();
    for i in 0..n {
        let j = i.reverse_bits() >> (usize::BITS - bits);
        if i < j {
            x.swap(i, j);
        }
    }
    let turns = &*TURNS;
    let mut half = 1;
    while half < n {
        let step = n / 2 / half;
        for part in x.chunks_exact_mut(half * 2) {
            let (a, b) = part.split_at_mut(half);
            for (k, (a, b)) in a.iter_mut().zip(b).enumerate() {
                let t = mul(*b, turns[k * step]);
                *b = [a[0] - t[0], a[1] - t[1]];
                *a = [a[0] + t[0], a[1] + t[1]];
            }
        }
        half *= 2;
    }
}

/// 左右それぞれの響きの形。
fn shape(space: Space) -> [Vec<f32>; 2] {
    // 長さ、前の間、立ち上がり、低・中・高の60 dB減衰(秒)
    let (length, gap, rise, decay) = match space {
        Space::Room => (0.7, 0.006, 0.006, [0.62, 0.5, 0.3]),
        Space::Hall => (1.9, 0.02, 0.045, [2.1, 1.8, 0.95]),
    };
    let n = (length * RATE) as usize;
    let first = (gap * RATE) as usize;
    let mut seed = 0x9e37_79b9_u32;
    let mut noise = || {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        seed as f32 / u32::MAX as f32 * 2. - 1.
    };
    let split = |hz: f32| 1. - (-std::f32::consts::TAU * hz / RATE).exp();
    let (cut, low, high) = (split(160.), split(400.), split(3500.));
    [0, 1].map(|side| {
        let mut data = vec![0.; n];
        let (mut bottom, mut lows, mut mids) = (0f32, 0f32, 0f32);
        for (i, y) in data.iter_mut().enumerate().skip(first) {
            let t = (i - first) as f32 / RATE;
            let x = noise();
            // 低すぎる響きは曲を濁らせるので、形から抜いておく。
            bottom += cut * (x - bottom);
            let x = x - bottom;
            lows += low * (x - lows);
            mids += high * (x - mids);
            let fall = decay.map(|s| 0.001f32.powf(t / s));
            let end = ((n - i) as f32 / (0.15 * n as f32)).min(1.);
            *y = (lows * fall[0] + (mids - lows) * fall[1] + (x - mids) * fall[2] * 0.6)
                * (t / rise).min(1.) * end;
        }
        // 壁からの早い返り。左右で時刻をずらす。
        let energy = |v: &[f32]| v.iter().map(|x| x * x).sum::<f32>();
        let level = energy(&data).sqrt();
        let scale = match space { Space::Room => 0.45, Space::Hall => 1.3 };
        for (k, (ms, gain)) in [(11., 0.34), (17., -0.27), (23., 0.24), (31., 0.19), (41., -0.15)]
            .into_iter().enumerate()
        {
            let shift = if side == 0 { 0. } else { [1.7, -2.1, 2.6, -1.3, 1.9][k] };
            let at = first + ((ms + shift) * scale * RATE / 1000.) as usize;
            data[at] += gain * level * 0.7;
        }
        // 前からの響きと同じ大きさにそろえ、「残響」の値の感覚を変えない。
        let gain = (0.121 / energy(&data)).sqrt();
        data.iter_mut().for_each(|x| *x *= gain);
        data
    })
}

struct Spectra(Vec<[Vec<C>; 2]>);
fn spectra(space: Space) -> &'static Spectra {
    static ROOM: LazyLock<Spectra> = LazyLock::new(|| Spectra::new(Space::Room));
    static HALL: LazyLock<Spectra> = LazyLock::new(|| Spectra::new(Space::Hall));
    match space {
        Space::Room => &ROOM,
        Space::Hall => &HALL,
    }
}
impl Spectra {
    fn new(space: Space) -> Self {
        let sides = shape(space);
        Self((0..sides[0].len().div_ceil(BLOCK)).map(|part| [0, 1].map(|side| {
            let mut x = vec![[0.; 2]; SIZE];
            for (x, &y) in x.iter_mut().zip(sides[side].iter().skip(part * BLOCK).take(BLOCK)) {
                x[0] = y / SIZE as f32;
            }
            fft(&mut x);
            x
        })).collect())
    }
}

pub struct Reverb {
    parts: &'static Spectra,
    // 左の音と右の音それぞれの、過去の区切りの周波数の形。
    past: Vec<Option<[Vec<C>; 2]>>,
    now: usize,
    rest: Vec<Frame>,
}
impl Reverb {
    pub fn new(space: Space) -> Self {
        let parts = spectra(space);
        Self { parts, past: parts.0.iter().map(|_| None).collect(), now: 0, rest: vec![[0.; 2]; BLOCK] }
    }
    /// 送った音の響きを足す。最後の一回のほかは BLOCK ずつ呼ぶ。
    pub fn add(&mut self, input: &[Frame], out: &mut [Frame]) {
        let count = self.past.len();
        self.now = (self.now + 1) % count;
        self.past[self.now] = input.iter().any(|x| *x != [0.; 2]).then(|| {
            let mut z = vec![[0.; 2]; SIZE];
            for (z, x) in z.iter_mut().zip(input) {
                // 端に置いた音の響きも、反対側から少し返る。
                *z = [x[0] * 0.8 + x[1] * 0.2, x[1] * 0.8 + x[0] * 0.2];
            }
            fft(&mut z);
            // z = 左 + i×右 から、二つの形を取り出す。右は i を掛けたまま持つ。
            let mut sides = [vec![[0.; 2]; SIZE], vec![[0.; 2]; SIZE]];
            for k in 0..SIZE {
                let (a, b) = (z[k], z[(SIZE - k) % SIZE]);
                sides[0][k] = [(a[0] + b[0]) * 0.5, (a[1] - b[1]) * 0.5];
                sides[1][k] = [(a[0] - b[0]) * 0.5, (a[1] + b[1]) * 0.5];
            }
            sides
        });
        let mut sum = vec![[0f32; 2]; SIZE];
        let mut any = false;
        for (part, shape) in self.parts.0.iter().enumerate() {
            let Some(past) = &self.past[(self.now + count - part) % count] else { continue };
            any = true;
            for (((s, l), r), (hl, hr)) in sum.iter_mut().zip(&past[0]).zip(&past[1])
                .zip(shape[0].iter().zip(&shape[1]))
            {
                let (a, b) = (mul(*l, *hl), mul(*r, *hr));
                s[0] += a[0] + b[0];
                s[1] += a[1] + b[1];
            }
        }
        if any {
            // 逆変換は、入れる前と後で上下をひっくり返せば同じ計算で済む。
            sum.iter_mut().for_each(|x| x[1] = -x[1]);
            fft(&mut sum);
            sum.iter_mut().for_each(|x| x[1] = -x[1]);
        }
        for (i, y) in out.iter_mut().enumerate() {
            for k in 0..2 {
                y[k] += sum[i][k] + self.rest[i][k];
            }
        }
        self.rest.copy_from_slice(&sum[BLOCK..]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn play(space: Space, hits: &[(usize, Frame)], frames: usize, from: usize) -> Vec<Frame> {
        let mut reverb = Reverb::new(space);
        let mut out = vec![[0.; 2]; frames - from];
        for (i, part) in out.chunks_mut(BLOCK).enumerate() {
            let mut send = vec![[0.; 2]; part.len()];
            for &(at, x) in hits {
                if let Some(y) = at.checked_sub(from + i * BLOCK).and_then(|k| send.get_mut(k)) {
                    *y = x;
                }
            }
            reverb.add(&send, part);
        }
        out
    }
    fn energy(v: &[Frame]) -> f64 {
        v.iter().flatten().map(|x| (*x as f64).powi(2)).sum()
    }

    #[test]
    fn it_matches_plain_convolution() {
        let sides = shape(Space::Room);
        let y = play(Space::Room, &[(700, [1., 0.5])], 40000, 0);
        for i in (0..39000).step_by(37) {
            for k in 0..2 {
                let want = sides[k].get(i).unwrap_or(&0.) * [0.9, 0.6][k];
                assert!((y[700 + i][k] - want).abs() < 1e-5, "{i} {k}: {} {want}", y[700 + i][k]);
            }
        }
    }

    #[test]
    fn rooms_die_away_smoothly_and_fit_the_run_up() {
        for (space, seconds) in [(Space::Room, 0.35..0.75), (Space::Hall, 1.3..2.0)] {
            let y = play(space, &[(0, [1.; 2])], 44100 * 3, 0);
            // 途中から鳴らす時の2秒の助走に収まる。
            assert!(y[88200 - BLOCK..].iter().flatten().all(|x| x.abs() < 1e-6));
            let total = energy(&y);
            let mut left = total;
            let fall = |db: f64, left: &mut f64, i: &mut usize| {
                while *left > total * 10f64.powf(-db / 10.) {
                    *left -= energy(&y[*i..*i + 1]);
                    *i += 1;
                }
                *i as f64 / 44100.
            };
            let mut i = 0;
            let (a, b) = (fall(5., &mut left, &mut i), fall(35., &mut left, &mut i));
            assert!(seconds.contains(&((b - a) * 2.)), "{space:?} {}", (b - a) * 2.);
            // こだまのように途切れず、左右に広がる。
            let tail = &y[4410..4410 * 3];
            for part in tail.chunks(441) {
                assert!(energy(part) > energy(tail) * 1e-5);
            }
            let same: f64 = tail.iter().map(|p| (p[0] * p[1]) as f64).sum();
            assert!(same.abs() < 0.2 * energy(tail));
        }
    }

    #[test]
    fn starting_in_the_middle_sounds_the_same() {
        let hits = [(300, [1., 0.2]), (50000, [0.3, 1.]), (91000, [1.; 2]), (130001, [0.5; 2])];
        for space in [Space::Room, Space::Hall] {
            let full = play(space, &hits, 200000, 0);
            let from = 140123;
            let cut = play(space, &hits, 200000, from - 88200);
            for (a, b) in full[from..].iter().zip(&cut[88200..]) {
                assert!((a[0] - b[0]).abs() < 2e-5 && (a[1] - b[1]).abs() < 2e-5);
            }
        }
    }

    #[test]
    fn it_is_much_faster_than_playing() {
        let mut reverb = Reverb::new(Space::Hall);
        let start = std::time::Instant::now();
        let mut out = vec![[0.; 2]; BLOCK];
        for _ in 0..215 {
            reverb.add(&vec![[0.1; 2]; BLOCK], &mut out);
        }
        eprintln!("ホールの響き10秒: {:?}", start.elapsed());
        assert!(start.elapsed().as_secs_f32() < 5.);
    }
}

// Stateless synthesis for seeking, preview chunks and deterministic stems.
pub fn sample(voice: u8, pitch: u8, frame: usize, w: f64) -> f32 {
    let t = frame as f64 / 44100.;
    let x = frame as f64 * w;
    let decay = |speed: f64| (-speed * t).exp();
    let rise = |speed: f64| 1. - decay(speed);
    let partial = |ratio: f64| {
        if w * ratio < std::f64::consts::PI {
            (x * ratio).sin()
        } else {
            0.
        }
    };
    let vibrato = 0.13 * rise(4.) * (t * 32.).sin();
    let noise = || {
        let mut seed = (frame as u32).wrapping_add(pitch as u32 * 7919);
        seed = (seed ^ (seed >> 16)).wrapping_mul(0x7feb352d);
        seed = (seed ^ (seed >> 15)).wrapping_mul(0x846ca68b);
        (seed ^ (seed >> 16)) as f64 / 2147483648. - 1.
    };
    let value = match voice {
        4 => {
            rise(13.)
                * (0.47 * partial(0.997)
                    + 0.47 * partial(1.003)
                    + 0.29 * partial(2.)
                    + 0.2 * partial(3.)
                    + 0.1 * partial(5.))
        }
        5 => {
            rise(38.)
                * (0.72 * partial(1.)
                    + rise(16.)
                        * (0.46 * partial(2.)
                            + 0.33 * partial(3.)
                            + 0.21 * partial(4.)
                            + 0.12 * partial(5.)))
        }
        6 => rise(28.) * ((x + vibrato).sin() + 0.09 * partial(2.) + 0.025 * noise()),
        7 => {
            decay(2.9)
                * (partial(1.)
                    + 0.42 * partial(2.)
                    + decay(13.) * (0.35 * partial(3.) + 0.19 * partial(5.)))
        }
        8 => {
            decay(1.4) * partial(1.)
                + 0.42 * decay(3.1) * partial(2.76)
                + 0.27 * decay(4.8) * partial(5.41)
        }
        9 => {
            decay(3.8) * (partial(1.) + 0.53 * partial(2.012) + 0.23 * partial(3.04))
                + decay(27.) * (0.3 * partial(6.11) + 0.18 * noise())
        }
        10 => {
            rise(17.)
                * ((x + 2. * vibrato).sin()
                    + 0.18 * partial(2.)
                    + (0.08 + 0.22 * decay(16.)) * noise())
        }
        11 => {
            decay(6.) * ((x + 3.2 * rise(65.)).sin() + 0.44 * partial(1.57))
                + 0.32 * decay(41.) * noise()
        }
        12 => match pitch {
            35 | 36 => 1.3 * decay(11.) * (330. * t + 7. * rise(55.)).sin(),
            38 | 40 => decay(19.) * (0.75 * (1170. * t).sin() + noise()),
            42 | 44 | 46 => noise() * decay(if pitch == 46 { 11. } else { 49. }),
            49 | 51 | 52 | 55 | 57 => noise() * decay(4.),
            _ => decay(10.) * (partial(1.) + 0.35 * noise()),
        },
        _ => 0.,
    };
    value as f32
}

//! Channel controls are indexed once per render, including the pre-seek state.
#[derive(Clone, Copy)]
pub struct State {
    pub at: usize,
    phase: f64,
    speed: f64,
    vibrato: f64,
    pressure: f32,
    pub reset: usize,
    pub silence: Option<usize>,
    volume: f32,
    expression: f32,
    pub gain: f32,
    pub pan: f32,
}
impl State {
    fn initial() -> Self {
        Self {
            at: 0,
            phase: 0.,
            speed: 1.,
            vibrato: 0.,
            pressure: 0.,
            reset: 0,
            silence: None,
            volume: 1.,
            expression: 1.,
            gain: 1.,
            pan: 0.,
        }
    }
    pub fn position(self, time: usize) -> f64 {
        let mut position = self.phase + (time - self.at) as f64 * self.speed;
        if self.vibrato != 0. {
            let rate = std::f64::consts::TAU * 5. / 44100.;
            position +=
                self.vibrato * ((self.at as f64 * rate).cos() - (time as f64 * rate).cos()) / rate;
        }
        position
    }
}
pub fn channels(plan: &crate::Plan, sample: impl Fn(u32) -> usize) -> [Vec<State>; 16] {
    let mut out: [Vec<State>; 16] = std::array::from_fn(|_| vec![State::initial()]);
    let mut events = plan.controls.clone().unwrap_or_default();
    events.sort_by_key(|e| e.0);
    let mut rpn = [(127, 127); 16];
    let mut range = [(2, 0); 16];
    let mut bend = [8192u16; 16];
    let side = |v: u8| (v as f32 - 64.) / if v >= 64 { 63. } else { 64. };
    let levels: [_; 16] = std::array::from_fn(|i| plan.midi_levels.get(i).copied().flatten());
    for (list, level) in out.iter_mut().zip(&levels) {
        if let Some((level, pan)) = level {
            // MIDIの音量は、書かれていなければ100。
            list[0].volume = 100. / 127.;
            list[0].gain = 100. / (*level).max(1) as f32;
            list[0].pan = -side(*pan);
        }
    }
    for (tick, ch, kind, param, value) in events {
        let level = levels[ch as usize & 15];
        if plan.midi_mix && level.is_none() && tick == 0 && kind == 0 && matches!(param, 7 | 10) {
            continue;
        }
        let i = ch as usize;
        let list = &mut out[ch as usize];
        let mut state = *list.last().unwrap();
        let at = sample(tick);
        let phase = state.position(at);
        match (kind, param) {
            (0, 1) => state.vibrato = value as f64 / 127. * 0.015,
            (0, 101) => {
                rpn[i].0 = value;
                continue;
            }
            (0, 100) => {
                rpn[i].1 = value;
                continue;
            }
            (0, 98 | 99) => {
                rpn[i] = (127, 127);
                continue;
            }
            (0, 6) if rpn[i] == (0, 0) => range[i].0 = value,
            (0, 38) if rpn[i] == (0, 0) => range[i].1 = value.min(99),
            (0, 120 | 123) => state.silence = Some(at),
            (3, _) => state.pressure = value as f32 / 127.,
            (0, 7) => state.volume = value as f32 / 127.,
            (0, 11) => state.expression = value as f32 / 127.,
            (0, 10) => state.pan = side(value as u8) - level.map_or(0., |l| side(l.1)),
            (0, 121) => {
                state.expression = 1.;
                state.vibrato = 0.;
                state.pressure = 0.;
                state.reset = at;
                rpn[i] = (127, 127);
                bend[i] = 8192;
            }
            (1, _) => bend[i] = value,
            _ => continue,
        }
        let depth = range[i].0 as f64 + range[i].1 as f64 / 100.;
        state.speed = 2f64.powf((bend[i] as f64 - 8192.) * depth / (8192. * 12.));
        state.at = at;
        state.phase = phase;
        state.gain = state.volume * state.expression * (1. + 0.25 * state.pressure)
            * level.map_or(1., |l| 127. / l.0.max(1) as f32);
        list.push(state);
    }
    out
}

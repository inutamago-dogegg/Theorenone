//! Channel controls are indexed once per render, including the pre-seek state.
#[derive(Clone, Copy)]
pub struct State {
    pub at: usize,
    phase: f64,
    speed: f64,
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
            volume: 1.,
            expression: 1.,
            gain: 1.,
            pan: 0.,
        }
    }
    pub fn position(self, time: usize) -> f64 {
        self.phase + (time - self.at) as f64 * self.speed
    }
}
pub fn channels(plan: &crate::Plan, sample: impl Fn(u32) -> usize) -> [Vec<State>; 16] {
    let mut out: [Vec<State>; 16] = std::array::from_fn(|_| vec![State::initial()]);
    let mut events = plan.controls.clone().unwrap_or_default();
    events.sort_by_key(|e| e.0);
    for (tick, ch, kind, param, value) in events {
        let list = &mut out[ch as usize];
        let mut state = *list.last().unwrap();
        let at = sample(tick);
        let phase = state.position(at);
        match (kind, param) {
            (0, 7) => state.volume = value as f32 / 127.,
            (0, 11) => state.expression = value as f32 / 127.,
            (0, 10) => state.pan = (value as f32 - 64.) / if value >= 64 { 63. } else { 64. },
            (0, 121) => {
                state.expression = 1.;
                state.speed = 1.;
            }
            (1, _) => state.speed = 2f64.powf((value as f64 - 8192.) / (8192. * 6.)),
            _ => continue,
        }
        state.at = at;
        state.phase = phase;
        state.gain = state.volume * state.expression;
        list.push(state);
    }
    out
}

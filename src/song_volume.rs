// Intermediate strips feed effects and must stay independent of the final level.
pub fn apply(frames: &mut [[f32; 2]], volume: Option<u8>, strip: bool, measure: bool) -> [f32; 2] {
    let mut peak = [0_f32; 2];
    let value = volume.unwrap_or(100);
    if strip || (value == 100 && !measure) {
        return peak;
    }
    let gain = f32::from(value) / 100.;
    for frame in frames {
        for (sample, max) in frame.iter_mut().zip(&mut peak) {
            *sample *= gain;
            if measure {
                *max = max.max(sample.abs());
            }
        }
    }
    peak
}

#[cfg(test)]
#[path = "song_volume_tests.rs"]
mod tests;

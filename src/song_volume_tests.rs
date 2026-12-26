use super::apply;

#[test]
fn volume_precedes_saturation_and_skips_intermediate_strips() {
    let mut frames = [[-1.6, 0.4], [0.2, -0.8]];
    let original = frames;
    apply(&mut frames, Some(0), true, false);
    assert_eq!(frames, original);
    assert_eq!(apply(&mut frames, None, false, true), [1.6, 0.8]);
    assert_eq!(frames, original);
    assert_eq!(apply(&mut frames, Some(50), false, true), [0.8, 0.4]);
    assert_eq!(frames, [[-0.8, 0.2], [0.1, -0.4]]);
}

#[test]
fn default_wav_and_metered_output_match_and_eight_parts_overload() {
    let mut p: crate::Plan = serde_json::from_str(
        r#"{"bpm":120,"beats":4,"end":960,"notes":[]}"#,
    ).unwrap();
    for track in 0..8 {
        p.notes.push(crate::Note {
            track, pitch: 60, start: 0, len: 960, vel: 127,
            voice: 1, gain: 1., pan: 0., detune: 0.,
        });
    }
    let wav = p.wav(0, 960).unwrap();
    p.song_volume = Some(100);
    assert_eq!(wav, p.wav(0, 960).unwrap());
    for volume in [100, 50] {
        p.song_volume = Some(volume);
        let packet = p.render_pcm(0, 960, true).unwrap();
        let end = 4 + u32::from_le_bytes(packet[..4].try_into().unwrap()) as usize;
        let levels: serde_json::Value = serde_json::from_slice(&packet[4..end]).unwrap();
        let loud = levels.as_array().unwrap().iter().any(|row| row[2][0].as_f64().unwrap() >= 1.);
        assert_eq!(loud, volume == 100);
        assert_eq!(&packet[end..], p.wav(0, 960).unwrap());
    }
}

use super::*;
fn fixture() -> Plan {
    Plan {
        bpm: 120,
        beats: 4,
        end: 3840,
        notes: vec![Note {
            start: 240,
            len: 720,
            pitch: 60,
            vel: 80,
            track: 0,
            voice: 0,
            gain: 0.7,
            pan: -1.0,
        }],
    }
}
#[test]
fn midi_ticks_survive_roundtrip() {
    let plan = fixture();
    let data = import::read(&plan.midi()).unwrap();
    let read: serde_json::Value = serde_json::from_slice(&data).unwrap();
    assert_eq!(
        read["tracks"][0][0],
        serde_json::json!({"start":240,"len":720,"pitch":60,"vel":80})
    );
    assert_eq!(read["end"], plan.end);
    assert_eq!(read["beats"], plan.beats);
    assert_eq!(read["bpm"], plan.bpm);
}
#[test]
fn preview_matches_export() {
    let p = fixture();
    let full = p.wav(0, p.end).unwrap();
    let split = p.wav(480, 1440).unwrap();
    let byte = |tick: usize| 44 + tick * 44100 / 1920 * 4;
    assert_eq!(split[44..], full[byte(480)..byte(1440)]);
    assert!(full[44..byte(240)].iter().all(|x| *x == 0));
    assert!(full[byte(960)..].iter().all(|x| *x == 0));
    assert!(full[44..].chunks_exact(4).all(|frame| frame[2..] == [0, 0]));
}
#[test]
fn reject_invalid_inputs() {
    assert!(import::read(b"invalid").is_err());
    let mut p = fixture();
    p.bpm = 0;
    assert!(!p.valid());
    assert!(api("/wav", b"{}").is_err());
}

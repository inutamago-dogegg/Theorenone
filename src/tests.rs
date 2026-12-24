use super::*;
fn fixture() -> Plan {
    Plan {
        zones: vec![],
        channels: vec![],
        regions: vec![],
        bpm: 120,
        denominator: 4,
        tempos: vec![],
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

#[test]
fn meter_and_tempo_changes() {
    let mut p = fixture();
    p.beats = 6;
    p.denominator = 8;
    p.tempos = vec![Tempo {
        tick: 960,
        us: 1000000,
    }];
    let data = import::read(&p.midi()).unwrap();
    let read: serde_json::Value = serde_json::from_slice(&data).unwrap();
    assert_eq!(read["denominator"], 8);
    assert_eq!(read["tempos"][1]["us"], 1000000);
    assert_eq!(p.wav(0, 1920).unwrap().len(), 44 + 66150 * 4);
}

#[test]
fn fx_seek_matches_full_render() {
    let mut p = fixture();
    p.channels=serde_json::from_str(r#"[{"track":0,"lowpass":800,"drive":20,"send":40,"delay":60,"mono":false,"invert":true,"automation":[{"tick":0,"value":0.5,"curve":2},{"tick":1920,"value":1.0,"curve":0}]}]"#).unwrap();
    let all = p.wav(0, 3840).unwrap();
    let sub = p.wav(960, 1920).unwrap();
    assert_eq!(&all[44 + 22050 * 4..44 + 44100 * 4], &sub[44..]);
    assert!(sub[44..].iter().any(|x| *x != 0));
}

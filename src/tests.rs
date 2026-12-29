use super::*;
fn fixture() -> Plan {
    Plan {
        song_volume: None,
        original: String::new(),
        midi_channels: vec![],
        track_names: vec![],
        track_name_bytes: vec![],
        controls: None,
        midi_mix: false,
        zones: vec![],
        channels: vec![],
        regions: vec![],
        bpm: 120,
        denominator: 4,
        tempos: vec![],
        meters: vec![],
        beats: 4,
        end: 3840,
        notes: vec![Note {
            start: 240,
            len: 720,
            pitch: 60,
            detune: 0.,
            vel: 80,
            track: 0,
            voice: 0,
            gain: 0.7,
            pan: -1.0,
        }],
    }
}
#[test]
fn hall_seeks_match_full_wav() {
    let mut plan = fixture();
    plan.end = 20 * 1920;
    plan.notes[0].start = 0;
    plan.notes[0].len = plan.end;
    plan.notes[0].voice = 1;
    plan.channels.push(serde_json::from_value(serde_json::json!({
        "track":0,"lowpass":22000,"send":90,"space":"hall","delay":0,
        "drive":0,"invert":false,"mono":false,"automation":[]
    })).unwrap());
    assert!(plan.channels[0].sends_to_hall());
    let full = plan.wav(0, plan.end).unwrap();
    for from in [11 * 1920 + 1440, 12 * 1920, 16 * 1920 + 240] {
        let cut = plan.wav(from, from + 1920).unwrap();
        let byte = 44 + from as usize * 44100 / 1920 * 4;
        assert!(cut[44..].iter().any(|&b| b != 0));
        assert_eq!(&full[byte..byte + 44100 * 4], &cut[44..]);
    }
}

#[test]
fn imported_mix_only_skips_initial_playback_controls() {
    let mut plan = fixture();
    plan.midi_mix = true;
    let events = vec![(0, 0, 0, 7, 64), (0, 0, 0, 10, 127), (120, 0, 0, 7, 0)];
    plan.controls = Some(events.clone());
    let states = performance::channels(&plan, |tick| tick as usize);
    assert_eq!(states[0].len(), 2);
    assert_eq!(states[0][0].gain, 1.);
    assert_eq!(states[0][0].pan, 0.);
    assert_eq!(states[0][1].gain, 0.);
    let data = import::read(&plan.midi().unwrap()).unwrap();
    let doc: serde_json::Value = serde_json::from_slice(&data).unwrap();
    assert_eq!(doc["controls"], serde_json::json!(events));
}
#[test]
fn midi_ticks_survive_roundtrip() {
    let plan = fixture();
    let data = import::read(&plan.midi().unwrap()).unwrap();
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
    assert!(
        full[44..]
            .as_chunks::<4>()
            .0
            .iter()
            .all(|frame| frame[2..] == [0, 0])
    );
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
    let data = import::read(&p.midi().unwrap()).unwrap();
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

#[test]
fn preserve_controller_and_marker() {
    let mut plan = fixture();
    let file = plan.midi().unwrap();
    let mut smf = Smf::parse(&file).unwrap();
    smf.tracks[1].insert(
        0,
        TrackEvent {
            delta: 0.into(),
            kind: Kind::Midi {
                channel: 0.into(),
                message: Msg::Controller {
                    controller: 64.into(),
                    value: 127.into(),
                },
            },
        },
    );
    smf.tracks[0].insert(
        0,
        TrackEvent {
            delta: 0.into(),
            kind: Kind::Meta(Meta::Marker(b"intro")),
        },
    );
    let mut original = Vec::new();
    smf.write_std(&mut original).unwrap();
    let data: serde_json::Value =
        serde_json::from_slice(&import::read(&original).unwrap()).unwrap();
    plan.original = data["original"].as_str().unwrap().to_owned();
    let roundtrip = plan.midi().unwrap();
    let smf = Smf::parse(&roundtrip).unwrap();
    assert!(smf.tracks[1].iter().any(|e|matches!(e.kind,Kind::Midi{message:Msg::Controller{controller,value},..} if controller==64&&value==127)));
    assert!(
        smf.tracks[0]
            .iter()
            .any(|e| matches!(e.kind, Kind::Meta(Meta::Marker(b"intro"))))
    );
}

#[test]
fn both_midi_formats_keep_meter_changes() {
    let mut p = fixture();
    p.meters = vec![(1920, 6, 8), (3360, 3, 4)];
    for data in [p.midi().unwrap(), p.single_track().unwrap()] {
        let doc: serde_json::Value = serde_json::from_slice(&import::read(&data).unwrap()).unwrap();
        assert_eq!(doc["meters"], serde_json::json!(p.meters));
    }
    let bytes = p.single_track().unwrap();
    assert_eq!(Smf::parse(&bytes).unwrap().tracks.len(), 1);
}

#[test]
fn level_packet_preserves_pcm_and_pan() {
    let p = fixture();
    let packet = p.render_pcm(0, 3840, true).unwrap();
    let len = u32::from_le_bytes(packet[..4].try_into().unwrap()) as usize;
    let points: serde_json::Value = serde_json::from_slice(&packet[4..4 + len]).unwrap();
    assert_eq!(&packet[4 + len..], p.wav(0, 3840).unwrap().as_slice());
    let frames = points.as_array().unwrap();
    assert!(
        frames
            .iter()
            .any(|f| f[1][0][1][0].as_f64().unwrap_or(0.) > 0.01)
    );
    assert!(
        frames
            .iter()
            .all(|f| f[1][0][1][1].as_f64().unwrap_or(0.) < 0.001)
    );
}

#[test]
fn timbres_seek_without_phase_reset() {
    let mut p = fixture();
    let mut prev = vec![];
    for voice in 4..=12 {
        p.notes[0].voice = voice;
        let whole = p.wav(0, 960).unwrap();
        let cut = p.wav(480, 960).unwrap();
        assert_eq!(&whole[44 + 11025 * 4..], &cut[44..]);
        assert_ne!(prev, whole);
        assert!(whole[44..].iter().any(|v| *v != 0));
        prev = whole;
    }
}

#[test]
fn independent_midi_sequences_are_not_layered() {
    let mut a = fixture();
    let mut b = fixture();
    a.bpm = 90;
    b.bpm = 150;
    let x = a.single_track().unwrap();
    let y = b.single_track().unwrap();
    let mut songs = Smf::parse(&x).unwrap();
    songs.header.format = midly::Format::Sequential;
    songs.tracks.extend(Smf::parse(&y).unwrap().tracks);
    let mut bytes = vec![];
    songs.write_std(&mut bytes).unwrap();
    let menu: serde_json::Value = serde_json::from_slice(&import::read(&bytes).unwrap()).unwrap();
    assert_eq!(menu["sequences"].as_array().unwrap().len(), 2);
    for (i, bpm) in [90, 150].into_iter().enumerate() {
        let doc: serde_json::Value =
            serde_json::from_slice(&import::read_sequence(&bytes, Some(i)).unwrap()).unwrap();
        assert_eq!(doc["bpm"], bpm);
    }
    assert!(import::read_sequence(&bytes, Some(2)).is_err());
}

#[test]
fn controller_edits_replace_original_once() {
    let mut p = fixture();
    let events = vec![
        (0, 0, 0, 64, 127),
        (1, 0, 1, 0, 8500),
        (2, 0, 2, 61, 90),
        (3, 0, 3, 0, 33),
        (4, 0, 4, 0, 9),
    ];
    p.controls = Some(events.clone());
    let raw = p.midi().unwrap();
    p.original = URL_SAFE.encode(&raw);
    let doc: serde_json::Value =
        serde_json::from_slice(&import::read(&p.midi().unwrap()).unwrap()).unwrap();
    assert_eq!(doc["controls"], serde_json::json!(events));
    p.controls = Some(vec![]);
    let doc: serde_json::Value =
        serde_json::from_slice(&import::read(&p.midi().unwrap()).unwrap()).unwrap();
    assert_eq!(doc["controls"], serde_json::json!([]));
}

#[test]
fn channel_automation_survives_seeking() {
    let mut p = fixture();
    p.controls = Some(vec![
        (0, 0, 0, 10, 64),
        (250, 0, 1, 0, 12288),
        (500, 0, 0, 11, 0),
    ]);
    let full = p.wav(0, 960).unwrap();
    let muted = p.wav(500, 960).unwrap();
    assert!(full[44..].iter().any(|v| *v != 0));
    assert!(muted[44..].iter().all(|v| *v == 0));
    assert!(full.ends_with(&muted[44..]));
}

#[test]
fn mpe_independent_tuning_and_capacity() {
    let mut p = fixture();
    p.notes[0].detune = 25.;
    let mut other = fixture().notes.remove(0);
    other.detune = -25.;
    p.notes.push(other);
    let bytes = p.export_midi(true).unwrap();
    let file = Smf::parse(&bytes).unwrap();
    let bends = file.tracks[1]
        .iter()
        .filter_map(|e| match e.kind {
            Kind::Midi {
                channel,
                message: Msg::PitchBend { bend },
            } => Some((channel.as_int(), bend.0.as_int())),
            _ => None,
        })
        .collect::<Vec<_>>();
    assert_eq!(bends, vec![(1, 8235), (2, 8149)]);
    for _ in 0..14 {
        p.notes.push(fixture().notes.remove(0));
    }
    assert!(p.export_midi(true).is_err());
    assert!(p.midi().is_ok());
}

#[test]
fn pressure_vibrato_and_bend_range_seek() {
    let mut p = fixture();
    p.controls = Some(vec![
        (0, 0, 0, 101, 0),
        (0, 0, 0, 100, 0),
        (0, 0, 0, 6, 24),
        (240, 0, 1, 0, 12288),
    ]);
    let states = performance::channels(&p, |x| x as usize);
    let last = states[0].last().unwrap();
    assert_eq!(last.position(250) - last.position(240), 20.);
    let plain = p.wav(0, 960).unwrap();
    p.controls.as_mut().unwrap().extend([(400, 0, 2, 61, 127)]);
    assert_eq!(plain, p.wav(0, 960).unwrap());
    p.controls.as_mut().unwrap().extend([
        (400, 0, 2, 60, 127),
        (480, 0, 3, 0, 96),
        (540, 0, 0, 1, 100),
        (800, 0, 0, 120, 0),
    ]);
    let changed = p.wav(0, 960).unwrap();
    assert_ne!(plain, changed);
    assert!(changed.ends_with(&p.wav(620, 960).unwrap()[44..]));
    assert!(p.wav(801, 960).unwrap()[44..].iter().all(|x| *x == 0));
}

#[test]
fn note_off_strength_follows_only_the_same_event() {
    let mut plan = fixture();
    let base = plan.midi().unwrap();
    let mut file = Smf::parse(&base).unwrap();
    for e in &mut file.tracks[1] {
        if let Kind::Midi {
            message: Msg::NoteOff { vel, .. },
            ..
        } = &mut e.kind
        {
            *vel = 75.into();
        }
    }
    let mut bytes = vec![];
    file.write_std(&mut bytes).unwrap();
    plan.original = URL_SAFE.encode(bytes);
    for expected in [75, 0] {
        let out = plan.midi().unwrap();
        let parsed = Smf::parse(&out).unwrap();
        assert!(
            parsed.tracks[1].iter().any(
                |e| matches!(e.kind,Kind::Midi{message:Msg::NoteOff{vel,..},..}if vel==expected)
            )
        );
        plan.notes[0].start += 1;
    }
}

#[test]
fn imported_song_with_an_added_part_keeps_its_utf8_label() {
    let mut plan = fixture();
    let original = plan.midi().unwrap();
    let data: serde_json::Value =
        serde_json::from_slice(&import::read(&original).unwrap()).unwrap();
    plan.original = data["original"].as_str().unwrap().to_owned();
    assert_eq!(plan.midi().unwrap(), original);
    plan.track_names.push("Keys".into());
    let mut added = fixture().notes.remove(0);
    added.track = 1;
    added.pitch = 67;
    plan.notes.push(added);
    plan.track_names.push("弦 2".into());
    let bytes = plan.midi().unwrap();
    let read: serde_json::Value = serde_json::from_slice(&import::read(&bytes).unwrap()).unwrap();
    assert_eq!(read["names"][1], serde_json::json!("弦 2".as_bytes()));
    assert_eq!(read["tracks"][1][0]["pitch"], 67);
    for bytes in [
        plan.single_track().unwrap(),
        plan.export_midi(true).unwrap(),
    ] {
        let file = Smf::parse(&bytes).unwrap();
        let names: Vec<_> = file
            .tracks
            .iter()
            .flatten()
            .filter_map(|e| match e.kind {
                Kind::Meta(Meta::TrackName(name)) => Some(name),
                _ => None,
            })
            .collect();
        assert_eq!(names, vec!["Keys / 弦 2".as_bytes()]);
    }
}

#[test]
fn renamed_import_keeps_other_name_bytes_and_text() {
    let mut plan = fixture();
    let mut second = fixture().notes.remove(0);
    second.track = 1;
    plan.notes.push(second);
    let sjis = vec![0x83, 0x73, 0x83, 0x41, 0x83, 0x6d];
    let bytes = plan.midi().unwrap();
    let mut file = Smf::parse(&bytes).unwrap();
    for (track, name) in [(1, sjis.as_slice()), (2, b"Old".as_slice())] {
        file.tracks[track].insert(
            0,
            TrackEvent {
                delta: 0.into(),
                kind: Kind::Meta(Meta::TrackName(name)),
            },
        );
    }
    file.tracks[1].insert(
        0,
        TrackEvent {
            delta: 0.into(),
            kind: Kind::Meta(Meta::Text(b"memo")),
        },
    );
    let mut original = vec![];
    file.write_std(&mut original).unwrap();
    plan.original = URL_SAFE.encode(original);
    plan.notes[0].vel += 1;
    let names = |bytes: Vec<u8>| {
        let file = Smf::parse(&bytes).unwrap();
        assert!(
            file.tracks
                .iter()
                .flatten()
                .any(|e| matches!(e.kind, Kind::Meta(Meta::Text(t)) if t == b"memo"))
        );
        file.tracks
            .iter()
            .flatten()
            .filter_map(|e| match e.kind {
                Kind::Meta(Meta::TrackName(n)) => Some(n.to_vec()),
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(names(plan.midi().unwrap()), [sjis.clone(), b"Old".to_vec()]);
    plan.track_names = vec!["ピアノ".into(), "弦 A".into()];
    plan.track_name_bytes = vec![Some(sjis.clone()), None];
    let out = plan.midi().unwrap();
    let data: serde_json::Value = serde_json::from_slice(&import::read(&out).unwrap()).unwrap();
    assert_eq!(data["names"], serde_json::json!([sjis, "弦 A".as_bytes()]));
    for out in [
        plan.single_track().unwrap(),
        plan.export_midi(true).unwrap(),
    ] {
        assert_eq!(names(out), ["ピアノ / 弦 A".as_bytes().to_vec()]);
    }
    plan.track_names.reverse();
    plan.track_name_bytes.reverse();
    assert_eq!(
        names(plan.midi().unwrap()),
        ["弦 A".as_bytes().to_vec(), sjis]
    );
    plan.notes.pop();
    plan.track_names.pop();
    assert_eq!(names(plan.midi().unwrap()), ["弦 A".as_bytes().to_vec()]);
}
#[test]
fn renamed_channel_of_a_split_track_reopens_separately() {
    let mut plan = fixture();
    let mut second = fixture().notes.remove(0);
    second.track = 1;
    plan.notes.push(second);
    plan.track_names = vec!["Pair".into()];
    plan.original = URL_SAFE.encode(plan.single_track().unwrap());
    plan.track_names = vec!["Pair_ch1".into(), "Lead".into()];
    let out = plan.midi().unwrap();
    let data: serde_json::Value = serde_json::from_slice(&import::read(&out).unwrap()).unwrap();
    assert_eq!(data["names"], serde_json::json!([b"Pair_ch1", b"Lead"]));
    assert_eq!(data["split"], serde_json::json!([false, false]));
}

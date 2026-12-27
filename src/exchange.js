// DAWproject 1.0. Exchange musical positions in quarter notes, media lengths in seconds.
async function exportDAW(song, includeAudio) {
  let { plan, tracks } = song;
  let zip = {},
    structure = "",
    lanes = "";
  let tm = timeline(plan);
  let duration = plan.end / 960;
  for (let [i, t] of tracks.entries()) {
    const events = plan.notes.filter((n) => n.track === i);
    const notes = events
      .map(
        (n) =>
          '<Note channel="' +
          plan.midi_channels[i] +
          '" key="' +
          n.pitch +
          '" vel="' +
          n.vel / 127 +
          '" time="' +
          n.start / 960 +
          '" duration="' +
          n.len / 960 +
          '"/>',
      )
      .join("");
    structure +=
      '<Track id="t' +
      i +
      '" name="' +
      xmlTrackLabel(t) +
      '" contentType="notes"><Channel id="c' +
      i +
      '" role="regular" destination="master" audioChannels="2" solo="' +
      !!t.solo +
      '"><Mute value="' +
      !!t.mute +
      '"/><Pan unit="normalized" value="' +
      (t.pan + 100) / 200 +
      '"/><Volume unit="linear" value="' +
      t.gain / 100 +
      '"/></Channel></Track>';
    lanes +=
      '<Lanes track="t' +
      i +
      '"><Clips><Clip time="0" duration="' +
      duration +
      '"><Notes>' +
      notes +
      "</Notes></Clip></Clips></Lanes>";
    if (
      includeAudio &&
      (events.length || plan.regions.some((r) => r.track === i))
    ) {
      let path = "audio/stem_" + i + ".wav";
      const wav = await request("wav", {
        ...plan,
        notes: events,
        regions: plan.regions.filter((r) => r.track === i),
      });
      zip[path] = new Uint8Array(wav);
      structure +=
        '<Track id="a' +
        i +
        '" name="' +
        xmlTrackLabel(t) +
        '_stem" contentType="audio"><Channel id="ac' +
        i +
        '" role="regular" destination="master" audioChannels="2"><Mute value="' +
        !!notes +
        '"/></Channel></Track>';
      lanes +=
        '<Lanes track="a' +
        i +
        '"><Clips><Clip time="0" duration="' +
        duration +
        '" contentTimeUnit="seconds"><Audio channels="2" sampleRate="44100" duration="' +
        tm.seconds(plan.end) +
        '"><File path="' +
        path +
        '"/></Audio></Clip></Clips></Lanes>';
    }
  }
  let tempo = plan.tempos.length
    ? '<TempoAutomation unit="bpm"><Target parameter="tempo"/>' +
      plan.tempos
        .map(
          (t) =>
            '<RealPoint time="' +
            t.tick / 960 +
            '" interpolation="hold" value="' +
            60000000 / t.us +
            '"/>',
        )
        .join("") +
      "</TempoAutomation>"
    : "";
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?><Project version="1.0"><Application name="Theorenone" version="0.1.0"/><Transport><Tempo id="tempo" unit="bpm" value="' +
    plan.bpm +
    '"/><TimeSignature numerator="' +
    plan.beats +
    '" denominator="' +
    plan.denominator +
    '"/></Transport><Structure>' +
    structure +
    '<Track id="masterTrack" name="Master"><Channel role="master" id="master" audioChannels="2"/></Track></Structure><Arrangement><Lanes timeUnit="beats">' +
    lanes +
    "</Lanes>" +
    tempo +
    "</Arrangement></Project>";
  zip["project.xml"] = fflate.strToU8(xml);
  zip["metadata.xml"] = fflate.strToU8(
    '<?xml version="1.0" encoding="UTF-8"?><MetaData/>',
  );
  return fflate.zipSync(zip, { level: 0 });
}
async function importDAW(file) {
  let total = 0;
  const dir = fflate.unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => {
      if (f.name !== "project.xml" && !/\.(wav|mp3|flac|ogg)$/i.test(f.name))
        return false;
      total += f.originalSize;
      if (
        f.originalSize > 160000000 ||
        total > 600000000 ||
        (f.name === "project.xml" && f.originalSize > 16000000)
      )
        throw Error("DAWproject の展開サイズが大きすぎます");
      return true;
    },
  });
  if (!dir["project.xml"]) throw Error("project.xml がありません");
  let raw = fflate.strFromU8(dir["project.xml"]);
  if (raw.includes("<!DOCTYPE")) throw Error("未対応のXMLです");
  let doc = new DOMParser().parseFromString(raw, "application/xml");
  if (
    doc.documentElement.tagName !== "Project" ||
    doc.querySelector("parsererror")
  )
    throw Error("プロジェクト XML が不正です");
  if (
    doc.querySelector(
      'TimeSignatureAutomation, Arrangement > Lanes[timeUnit="seconds"], Clip[loopStart], Clip[reference]',
    )
  )
    throw Error(
      "拍子変更・秒基準・反復・共有クリップは展開してから読み込んでください",
    );
  const val = (el, key, def) =>
    el?.hasAttribute(key) ? Number(el.getAttribute(key)) : def;
  let bpm = Math.round(val(doc.querySelector("Transport Tempo"), "value", 120));
  let sig = doc.querySelector("Transport TimeSignature"),
    beats = val(sig, "numerator", 4),
    den = val(sig, "denominator", 4);
  let lines = ["tempo " + bpm, "meter " + beats + "/" + den];
  for (let t of doc.querySelectorAll("TempoAutomation RealPoint")) {
    lines.push(
      "tempo_at " +
        Math.round(val(t, "time", 0) * 960) +
        " " +
        Math.round(60000000 / val(t, "value", 120)),
    );
  }
  let clock = timeline(
    parse(lines.join("\n") + "\n" + trackText("probe")).plan,
  );
  let i = 0;
  for (let track of doc.querySelectorAll("Structure Track")) {
    let ch = track.querySelector(":scope > Channel");
    if (!ch || ch.getAttribute("role") === "master") continue;
    let notes = [],
      regions = [],
      end = 0;
    for (let lane of doc.querySelectorAll("Arrangement Lanes[track]")) {
      if (lane.getAttribute("track") !== track.id) continue;
      for (let clip of lane.querySelectorAll(":scope > Clips > Clip")) {
        if (clip.getAttribute("enable") === "false") continue;
        let start = val(clip, "time", 0),
          offset = val(clip, "playStart", 0),
          len = val(clip, "duration", 0);
        end = Math.max(end, (start + len) * 960);
        for (let n of clip.querySelectorAll(":scope > Notes > Note")) {
          let at = start + val(n, "time", 0) - offset;
          if (at < start || (len && at >= start + len)) continue;
          let note = {
            pitch: val(n, "key", -1),
            start: Math.round(at * 960),
            len: Math.max(1, Math.round(val(n, "duration", 0) * 960)),
            vel: clamp(Math.round(val(n, "vel", 0.8) * 127), 1, 127),
          };
          if (
            !Number.isInteger(note.pitch) ||
            note.pitch < 0 ||
            note.pitch > 127
          )
            throw Error("ノートの音域が不正です");
          end = Math.max(end, note.start + note.len);
          notes.push("    " + noteText(note));
        }
        for (let audio of clip.querySelectorAll(":scope > Audio")) {
          let name = audio.querySelector("File")?.getAttribute("path");
          if (!Object.hasOwn(dir, name))
            throw Error("埋め込み音声がありません　" + name);
          let buf = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(
            dir[name].slice().buffer,
          );
          let key = await storeAudio(buf);
          let tick = Math.round(start * 960);
          let begin = Math.round(
            44100 *
              (clip.getAttribute("contentTimeUnit") === "seconds"
                ? offset
                : clock.seconds(offset * 960)),
          );
          let size = Math.min(
            buf.length - begin,
            len
              ? Math.round(
                  44100 *
                    (clock.seconds((start + len) * 960) - clock.seconds(tick)),
                )
              : buf.length,
          );
          regions.push(
            "  region " + key + " " + tick + " " + begin + " " + size,
          );
        }
      }
    }
    if (!notes.length && !regions.length) continue;
    let name =
      (track.getAttribute("name") || "Track").replace(/[^\wぁ-龥ー-]/g, "_") +
      "_" +
      ++i;
    let gain = clamp(
      Math.round(val(ch.querySelector("Volume"), "value", 1) * 100),
      0,
      150,
    );
    let pan = clamp(
      Math.round(val(ch.querySelector("Pan"), "value", 0.5) * 200 - 100),
      -100,
      100,
    );
    let mix = [
      "mix",
      gain,
      pan,
      Number(ch.querySelector("Mute")?.getAttribute("value") === "true"),
      Number(ch.getAttribute("solo") === "true"),
    ].join(" ");
    let bars = Math.max(1, Math.ceil(end / ((3840 * beats) / den)));
    lines.push(
      trackText(name)
        .replace("mix 80 0 0 0", [mix, ...regions].join("\n"))
        .replace("bars 4", ["bars " + bars, ...notes].join("\n")),
    );
  }
  if (!i) throw Error("対応するクリップが見つかりません");
  let text = lines.join("\n");
  parse(text);
  return text;
}

// Partwise interchange uses quarter-note divisions. A bar boundary splits sustained notes into tied segments.
function writeMusicXML(song) {
  const { plan, grid, tracks } = song;
  let xml =
    '<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><part-list>';
  tracks.forEach(
    (t, i) =>
      (xml +=
        '<score-part id="P' +
        (i + 1) +
        '"><part-name>' +
        t.name +
        "</part-name></score-part>"),
  );
  xml += "</part-list>";
  const count = grid.position(plan.end - 1).bar;
  const signatures = new Map([
    [0, [plan.beats, plan.denominator]],
    ...plan.meters.map(([at, n, d]) => [at, [n, d]]),
  ]);
  if (count * tracks.length > 100000) throw Error("小節数が多すぎます");
  const events = tracks.map(() => new Map());
  let pieces = 0;
  for (const event of plan.notes) {
    const n =
      event.scoreStart == null
        ? event
        : { ...event, start: event.scoreStart, len: event.scoreLen };
    for (
      let j = grid.position(n.start).bar - 1;
      j < count && grid.at(j + 1) < n.start + n.len;
      j++
    ) {
      if (++pieces > 200000) throw Error("タイの分割数が多すぎます");
      let map = events[n.track];
      if (!map.has(j)) map.set(j, []);
      map.get(j).push(n);
    }
  }
  tracks.forEach((track, i) => {
    xml += '<part id="P' + (i + 1) + '">';
    let tempoIndex = 0,
      sig = signatures.get(0);
    const tempos =
      plan.tempos[0]?.tick === 0
        ? plan.tempos
        : [{ tick: 0, us: 60000000 / plan.bpm }, ...plan.tempos];
    for (let j = 0; j < count; j++) {
      let begin = grid.at(j + 1),
        stop = Math.min(plan.end, grid.at(j + 2)),
        cursor = begin;
      if (signatures.has(begin)) sig = signatures.get(begin);
      const bar = (sig[0] * 3840) / sig[1];
      xml +=
        '<measure number="' +
        (j + 1) +
        '"' +
        (stop - begin < bar ? ' implicit="yes"' : "") +
        ">";
      if (signatures.has(begin))
        xml +=
          "<attributes><divisions>960</divisions><time><beats>" +
          sig[0] +
          "</beats><beat-type>" +
          sig[1] +
          "</beat-type></time></attributes>";
      if (!i)
        while (tempoIndex < tempos.length && tempos[tempoIndex].tick < stop) {
          const t = tempos[tempoIndex++];
          xml +=
            '<sound tempo="' +
            60000000 / t.us +
            '"><offset>' +
            (t.tick - begin) +
            "</offset></sound>";
        }
      function move(to) {
        if (cursor === to) return;
        const tag = to < cursor ? "backup" : "forward";
        xml +=
          "<" +
          tag +
          "><duration>" +
          Math.abs(to - cursor) +
          "</duration></" +
          tag +
          ">";
        cursor = to;
      }
      for (const n of events[i].get(j) ?? []) {
        const beginNote = Math.max(n.start, begin),
          endNote = Math.min(stop, n.start + n.len);
        move(beginNote);
        const name =
          n.spelling && n.writtenPitch === n.pitch
            ? n.spelling
            : label(n.pitch);
        const alter = accidental(name[1]);
        xml +=
          '<note dynamics="' +
          (n.vel * 100) / 90 +
          '"><pitch><step>' +
          name[0] +
          "</step>" +
          (alter ? "<alter>" + alter + "</alter>" : "") +
          "<octave>" +
          name.slice(alter ? 2 : 1) +
          "</octave></pitch><duration>" +
          (endNote - beginNote) +
          "</duration>";
        if (n.start < begin) xml += '<tie type="stop"/>';
        if (n.start + n.len > stop) xml += '<tie type="start"/>';
        xml += "</note>";
        cursor = endNote;
      }
      move(stop);
      xml += "</measure>";
    }
    xml += "</part>";
  });
  return xml + "</score-partwise>";
}

async function readMusicXML(file) {
  if (file.size > 16000000) throw Error("MusicXML が大きすぎます");
  let content = await file.text();
  if (/<!ENTITY/i.test(content))
    throw Error("XML 内の実体宣言には対応していません");
  const root = new DOMParser().parseFromString(
    content,
    "application/xml",
  ).documentElement;
  if (root.localName !== "score-partwise")
    throw Error("パート別 MusicXML を指定してください");
  const get = (el, k) => el.querySelector(k)?.textContent?.trim();
  let meters = new Map(),
    tempo = new Map(),
    parts = [],
    end = 0,
    total = 0;
  for (const part of root.querySelectorAll(":scope > part")) {
    let meter = null,
      division = 1,
      at = 0,
      tied = new Map(),
      notes = [];
    const id = part.getAttribute("id"),
      info = [...root.querySelectorAll("score-part")].find((x) => x.id === id);
    const name = (get(info ?? part, "part-name") || "Part").replace(
      /[^\wぁ-龥ー-]/g,
      "_",
    );
    for (const measure of part.querySelectorAll(":scope > measure")) {
      meter = meters.get(at) ?? meter;
      let start = at,
        high = at,
        last = at;
      for (const el of measure.children) {
        let tag = el.localName;
        if (tag === "attributes") {
          division = Number(get(el, "divisions") ?? division);
          if (!Number.isFinite(division) || division <= 0)
            throw Error("divisions を確認してください");
          if (get(el, "beats")) {
            const sig = [
              Number(get(el, "beats")),
              Number(get(el, "beat-type")),
            ];
            if (at !== start) throw Error("小節途中の拍子指定には未対応です");
            if (meters.has(at) && meters.get(at).join("/") !== sig.join("/"))
              throw Error("同時刻に異なる拍子があります");
            if (!meter || meter.join("/") !== sig.join("/"))
              meters.set(at, sig);
            meter = sig;
          }
          continue;
        }
        const scale = 960 / division;
        if (tag === "direction" || tag === "sound") {
          const sound = tag === "sound" ? el : el.querySelector("sound");
          const bpm = Number(sound?.getAttribute("tempo"));
          if (bpm > 0)
            tempo.set(
              Math.round(at + Number(get(el, "offset") ?? 0) * scale),
              Math.round(60000000 / bpm),
            );
          continue;
        }
        const duration = Number(get(el, "duration") ?? 0) * scale;
        if (tag === "backup") at -= duration;
        if (tag === "forward") at += duration;
        if (tag === "note" && !el.querySelector("grace")) {
          const chord = el.querySelector("chord");
          if (!chord) last = at;
          const from = Math.round(last),
            to = Math.round(last + duration);
          if (!el.querySelector("rest")) {
            const step = get(el, "pitch step"),
              oct = Number(get(el, "pitch octave"));
            if (!step || !Number.isInteger(oct))
              throw Error("音高のないパートには未対応です");
            const pitch =
              (oct + 1) * 12 +
              pitchClass(step) +
              Number(get(el, "pitch alter") ?? 0);
            if (
              !Number.isInteger(pitch) ||
              pitch < 0 ||
              pitch > 127 ||
              to <= from
            )
              throw Error("音域と音価を確認してください");
            const key = [pitch, get(el, "voice"), get(el, "staff")].join("/");
            let note = tied.get(key);
            if (
              note &&
              el.querySelector('tie[type="stop"]') &&
              note.start + note.len === from
            )
              note.len = to - note.start;
            else {
              note = {
                start: from,
                len: to - from,
                pitch,
                vel: clamp(
                  Math.round(Number(el.getAttribute("dynamics") ?? 100) * 0.9),
                  1,
                  127,
                ),
              };
              if (++total > 100000) throw Error("ノートが多すぎます");
              notes.push(note);
            }
            if (el.querySelector('tie[type="start"]')) tied.set(key, note);
            else tied.delete(key);
          }
          high = Math.max(high, last + duration);
          if (!chord) at += duration;
        }
        high = Math.max(high, at);
      }
      const [beats, den] = meter ?? [4, 4];
      at =
        measure.getAttribute("implicit") === "yes"
          ? high
          : Math.max(high, start + (beats * 3840) / den);
    }
    end = Math.max(end, Math.round(at));
    parts.push({ name, notes });
  }
  if (!end || !parts.length) throw Error("小節がありません");
  const [beats, den] = meters.get(0) ?? [4, 4],
    bars = Math.ceil((end * den) / (beats * 3840));
  const lines = [
    "tempo " + Math.round(60000000 / (tempo.get(0) ?? 500000)),
    "meter " + beats + "/" + den,
  ];
  for (const [at, sig] of [...meters].sort((a, b) => a[0] - b[0]))
    if (at > 0) lines.push("meter_at " + at + " " + sig.join("/"));
  for (const [tick, us] of [...tempo].sort((a, b) => a[0] - b[0]))
    lines.push("tempo_at " + tick + " " + us);
  const used = new Set();
  for (let { name, notes } of parts) {
    while (used.has(name)) name += "_";
    used.add(name);
    lines.push(
      trackText(name).replace(
        "bars 4",
        ["bars " + bars, "span " + end, ...notes.map(noteText)].join("\n    "),
      ),
    );
  }
  const text = lines.join("\n");
  parse(text);
  return text;
}

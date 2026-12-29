// ほかのパートが鳴らしている和音の音を、マス目に薄く敷く。どの高さがその小節に合うかが、弾く前に見える。
const ChordTones = (() => {
  let song, track, segments = [];
  // 和音のパートは、同時に鳴る音が一番多いパート。三つ重なる所がなければ、和音はないとみなす。
  function source(own) {
    let best = -1, most = 0;
    model.tracks.forEach((t, i) => {
      if (i === own || t.mute || drumTrack(t)) return;
      const starts = new Map();
      for (const n of t.performance ?? []) starts.set(n.start, (starts.get(n.start) ?? 0) + 1);
      const count = [...starts.values()].filter(v => v > 2).length;
      if (count > most) { best = i; most = count; }
    });
    return best;
  }
  function find() {
    const own = tr.performance ?? [], stacked = new Map();
    for (const n of own) stacked.set(n.start, (stacked.get(n.start) ?? 0) + 1);
    // 和音を弾いているパート自身には敷かない。
    if ([...stacked.values()].some(v => v > 2)) return [];
    const from = source(ti);
    if (from < 0) return [];
    const beat = 3840 / model.plan.denominator, ranges = [];
    const stop = Math.min(p.stop, p.start + c.bars * model.bar * p.factor);
    for (let a = p.start; a < stop; a += beat) ranges.push({ti:from, a, b:Math.min(stop, a + beat)});
    const list = [];
    ChordModel.names(model, ranges).forEach((name, i) => {
      const {a, b} = ranges[i], last = list.at(-1);
      // 休みの拍では、前の和音が続いているとみなす。
      if (last && (!name || name === "—" || name === last.name)) last.b = b;
      else if (name && name !== "—") list.push({name, a, b});
    });
    return list.map(s => ({...s, pcs:new Set(chord(s.name, model.key).map(n => (n - (p.transpose ?? 0) % 12 + 120) % 12))}));
  }
  function paint(pcs) {
    const parts = [];
    for (let i = 0; i < 12; i++) {
      const color = pcs.has((rowPitch(i) % 12 + 12) % 12) ? "var(--chordTone)" : "transparent";
      parts.push(color + " calc(var(--row) * " + i + ") calc(var(--row) * " + (i + 1) + ")");
    }
    return "repeating-linear-gradient(" + parts.join(",") + ")";
  }
  function draw() {
    const layer = $("chordTones");
    if (!layer) return;
    if (!showParts || drumRows || p.invert != null || p.reverse) return layer.replaceChildren();
    if (song !== model || track !== p) {
      song = model;
      track = p;
      segments = find();
    }
    const unit = zoom / (960 * p.factor);
    layer.replaceChildren(...segments.map(s => {
      const el = document.createElement("i");
      el.dataset.chord = s.name;
      el.style.cssText = "left:" + (54 + (s.a - p.start) * unit) + "px;width:" + (s.b - s.a) * unit + "px;height:" + 128 * rowHeight + "px";
      el.style.backgroundImage = paint(s.pcs);
      return el;
    }));
  }
  draw();
  return {draw};
})();

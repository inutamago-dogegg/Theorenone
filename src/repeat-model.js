// One-based bars, exclusive end. Work only on a private parse until everything fits.
function repeatBars(source, first, last) {
  const song = parse(source);
  const { lines, grid, bar, plan, arrangement } = song;
  const count = last - first, begin = grid.at(first), end = grid.at(last);
  const width = end - begin;
  function stop(reason) {
    throw Error(reason + "。曲は変更していません");
  }
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || count <= 0)
    stop("もう一度小節を選んでください");
  if (plan.meters.length) stop("拍子が変わる曲はまだ繰り返せません");
  if (song.tempoPoints.length) stop("テンポが変わる曲はまだ繰り返せません");
  if (song.progressions.length) stop("コード進行のある曲はまだ繰り返せません");
  if (song.controllerRows.length || plan.original && song.controlRow == null)
    stop("録った演奏のペダルや音色の変化を一緒に移せません");
  if (arrangement.markers.length) stop("構成のマーカーを一緒に移せません");
  const used = new Set(source.match(/[\wぁ-龥ー-]+/g));
  function fresh(stem) {
    let name, serial = 1;
    do name = stem + ++serial; while (used.has(name));
    used.add(name);
    return name;
  }
  const sections = new Map();
  const inside = at => begin <= at && at < end;
  const crosses = (a, b) => a < begin && b > begin || a < end && b > end;
  for (const s of arrangement.sections) {
    if (s.stop <= begin || s.begin >= end) continue;
    if (crosses(s.begin, s.stop) || last > arrangement.bars + 1)
      stop("セクションの途中です。セクション全体を選んでください");
    sections.set(s.name, fresh(s.name + "_"));
  }
  if (sections.size) {
    const tail = arrangement.sections.find(s => s.stop === end);
    for (const s of arrangement.sections)
      if (sections.has(s.name))
        lines[tail.row] += "\n  section " + sections.get(s.name) + " " + s.bars + "bars";
  }
  const time = timeline(plan);
  for (const t of song.tracks) {
    if (t.automation || t.clipPoints || t.modulators || t.parameters)
      stop("小節ごとの音量やオートメーションを同じ変化で繰り返せません");
    if (t.vst && t.vst.freeze !== "-") stop("音声に固定したトラックの固定を解除してください");
    if (t.manual || t.follow) stop("伴奏の小節ごとの変更を一緒に移せません");
    const extra = [];
    for (const d of t.designs ?? []) {
      const memo = (a, b) => "design " + JSON.stringify([a, b, ...d.values]);
      if (d.from >= last)
        patch(lines, d.row, memo(d.from + count, d.to + count));
      else if (d.to >= first) {
        if (d.to >= last) {
          patch(lines, d.row, memo(d.from, last - 1));
          extra.push(memo(last + count, d.to + count));
        }
        extra.push(memo(Math.max(first, d.from) + count, Math.min(last - 1, d.to) + count));
      }
    }
    for (const r of t.regions ?? []) {
      const seconds = Math.round(r.length * r.stretch / 100) / 44100;
      if (crosses(r.start, time.tick(time.seconds(r.start) + seconds) - 1e-6))
        stop("範囲の端をまたぐ音声があります。音声全体を選んでください");
      const moved = lines[r.row].replace(/(region\s+\S+\s+)\d+/, (_, prefix) => prefix + (r.start + width));
      if (inside(r.start)) extra.push(moved.trim());
      else if (r.start >= end) lines[r.row] = moved;
    }
    for (const p of t.places) {
      if (t.apply && (p.start % bar || p.stop % bar))
        stop("ステップの型が小節の途中で切れる配置は繰り返せません");
      const notes = [...placedNotes(p, bar, () => {})];
      for (const n of notes) {
        const delta = Math.round((n.offsetMs || 0) * plan.bpm * 960 / 60000);
        if (n.start + delta < 0 && inside(n.start))
          stop("曲の先頭より早く鳴る音があります。音のずれを調整してください");
        if (crosses(n.start, n.start + n.len) ||
            crosses(n.start + delta, n.start + n.len + delta) ||
            [begin, end].some(x => (n.start < x) !== (n.start + delta < x)))
          stop("範囲の端をまたぐ音があります。音の始まりと終わりを含めてください");
      }
      if (p.section && (sections.has(p.section) !== inside(p.start) ||
          (p.start >= end) !== (arrangement.sections.find(s => s.name === p.section).begin >= end)))
        stop("セクションからずらしたクリップが範囲をまたいでいます");
      if (p.start >= end) {
        if (!p.section)
          lines[p.row] = lines[p.row].replace(/bar\s+\d+/, "bar " + (p.bar + count));
        continue;
      }
      if (p.stop <= begin) continue;
      // Write what actually plays, including local edits and each loop iteration.
      function piece(a, b, shift) {
        const name = fresh("part"), length = b - a;
        if (a % bar || length > 1024 * bar)
          stop("小節の途中から始まる配置や1024小節を超える配置は分けられません");
        extra.push("clip " + name + " {", "  bars " + Math.ceil(length / bar));
        if (length % bar) extra.push("  span " + length);
        for (const n of notes)
          if (a <= n.start && n.start < b)
            extra.push("  " + noteText({ ...n, start: n.start - a }));
        extra.push("}");
        const section = shift && sections.get(p.section);
        return "at " + (section && !p.offset ? section : "bar " + grid.number(a + shift)) + " use " + name;
      }
      if (p.stop > end) {
        if (p.section) stop("セクションからはみ出すクリップを一緒に移せません");
        const left = piece(p.start, end, 0);
        if (p.implicit) extra.push(left);
        else patch(lines, p.row, left);
        extra.push(piece(end, p.stop, width));
      } else if (p.implicit) extra.push("at bar 1 use " + p.name);
      extra.push(piece(Math.max(begin, p.start), Math.min(end, p.stop), width));
    }
    if (extra.length) lines[t.end] = "  " + extra.join("\n  ") + "\n" + lines[t.end];
  }
  const result = lines.join("\n");
  if (result === source) stop("繰り返したいクリップのある小節を選んでください");
  try { parse(result); }
  catch { stop("この長さや音の並びでは繰り返せません。範囲を短くしてください"); }
  return result;
}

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
  const nextGrid = repeatMeter(song, begin, end);
  repeatScoreEvents(song, begin, end, stop);
  const used = new Set(source.match(/[\wぁ-龥ー-]+/g));
  function fresh(stem) {
    let name, serial = 1;
    do name = stem + ++serial; while (used.has(name));
    used.add(name);
    return name;
  }
  const inside = at => begin <= at && at < end;
  const position = repeatSections(song, first, last, nextGrid, fresh);
  const time = repeatTempo(song, begin, end);
  for (const t of song.tracks) {
    if (t.vst && t.vst.freeze !== "-") stop("音声に固定したトラックの固定を解除してください");
    const extra = [];
    repeatBacking(song, t, begin, end, extra, fresh, stop);
    repeatControls(song, t, begin, end, extra, stop);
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
      const moved = lines[r.row].replace(/(region\s+\S+\s+)\d+/, (_, prefix) => prefix + (r.start + width));
      if (inside(r.start)) extra.push(moved.trim());
      else if (r.start >= end) lines[r.row] = moved;
    }
    const writeNote = repeatNoteWriter(t, end, width, time);
    for (const p of t.places) {
      const notes = [...placedNotes(p, bar, () => {})];
      const anchor = p.section && arrangement.sections.find(s=>s.name===p.section);
      if (p.start >= end) {
        if (anchor && anchor.begin < end) patch(lines,p.row,piece(p.start,p.stop,width));
        else if (!p.section)
          lines[p.row] = lines[p.row].replace(/bar\s+\d+/, "bar " + (p.bar + count));
        continue;
      }
      if (anchor && anchor.begin >= end && p.stop <= end) patch(lines,p.row,piece(p.start,p.stop,0));
      if (p.stop <= begin) continue;
      // Write what actually plays, including local edits and each loop iteration.
      function piece(a, b, shift) {
        const name = fresh("part"), length = b - a;
        if (length > 1024 * bar)
          stop("1024小節を超える配置は分けられません");
        extra.push("clip " + name + " {", "  bars " + Math.ceil(length / bar));
        if (length % bar) extra.push("  span " + length);
        for (const point of t.clipPoints ?? [])
          if (point.tick >= a && point.tick < b && p.clip.automation?.some(q => q.row === point.row))
            extra.push("  " + repeatPoint(point, point.tick - a));
        for (const n of notes)
          if (a <= n.start && n.start < b)
            extra.push("  " + writeNote(n, a, shift));
        extra.push("}");
        return "at " + position(p,a,shift) + " use " + name;
      }
      if (p.stop > end) {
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
  try {
    const next = parse(result);
    for (const t of next.tracks)
      if (t.automation?.some(p=>fadeTag.test(next.lines[p.row])))
        arrangeFades(next,t,t,null,null);
  }
  catch (err) {
    if (/フェード|音量の点/.test(err.message)) stop("フェードと音量の点が重なります。線を開いて調整してください");
    stop("この長さや音の並びでは繰り返せません。範囲を短くしてください");
  }
  return result;
}

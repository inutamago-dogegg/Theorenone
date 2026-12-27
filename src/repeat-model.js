// A clip cut away from the bar line keeps its distance from that line.
function placeLine(anchor,name,grid,tick) {
  if (anchor) return "at "+anchor+" use "+name;
  const bar = Math.floor(grid.number(tick));
  return "at bar "+bar+" use "+name+" offset="+(tick-grid.at(bar));
}
// One-based bars, exclusive end. Work only on a private parse until everything fits.
function takeBars(parts, first, last) {
  const result = [];
  let at = 1;
  for (const part of parts) {
    const to = at + part.size;
    const start = Math.max(first, at), size = Math.min(last, to) - start;
    if (size > 0) result.push({...part, from:part.from + (start-at), size});
    at = to;
  }
  return result;
}
function removeBars(parts, first, last) {
  return [...takeBars(parts,1,first), ...takeBars(parts,last,Infinity)];
}
function insertBars(parts, at, fragment) {
  return [...takeBars(parts,1,at), ...fragment, ...takeBars(parts,at,Infinity)];
}
// Resolve the order once, before rewriting the meter or any events.
function barSlices({grid,plan},parts) {
  let at = 1, dest = 0, gapEnd = 0;
  const slices = [];
  for (const part of parts) {
    const {from,size,empty} = part;
    part.at = at;
    if (empty) {
      const previousEnd = slices.at(-1)?.[1] ?? 0;
      const previous = slices.at(-1)?.[3]?.plan ?? plan;
      const [,n,d] = previous.meters.findLast(m=>m[0]<previousEnd) ?? [0,previous.beats,previous.denominator];
      dest += size*n*3840/d;
      gapEnd = dest;
    } else {
      const sourceGrid = part.owner?.grid ?? grid;
      const lo = sourceGrid.at(from), hi = sourceGrid.at(from+size);
      slices.push([lo,hi,dest-lo,part.owner]);
      dest += hi-lo;
    }
    at += size;
  }
  return {slices,gapEnd};
}
// A bar boundary refers to the same absolute output sample on both sides.
function writeAudioSlices(r,extra,lines,time,slices,stop) {
  const sample=t=>Math.floor(time.seconds(t)*44100+1e-7);
  const origin=sample(r.start);
  const frame=t=>t===Infinity?r.length:Math.max(0,Math.min(r.length,
    Math.round((sample(t)-origin)*100/r.stretch)));
  const row=lines[r.row];
  lines[r.row]="";
  for (const [lo,hi,shift] of slices) {
    const a=frame(lo), b=frame(hi);
    if (a>=b) continue;
    const start=Math.max(r.start,lo)+shift;
    if (!a && b===r.length) {
      extra.push(row.trim().replace(/^(region\s+\S+\s+)\d+/,(_,prefix)=>prefix+start));
      continue;
    }
    const left=Math.round(a*r.stretch/100), right=Math.round((r.length-b)*r.stretch/100);
    if (a && left<r.fade_in || b<r.length && right<r.fade_out)
      stop("フェードの途中です。音声全体を選んでください");
    extra.push(["region",r.id,start,r.offset+(r.reverse?r.length-b:a),b-a,
      a?0:r.fade_in,b===r.length?r.fade_out:0,+r.reverse,r.clip_gain,r.stretch,r.shift].join(" "));
  }
}
function repeatBars(source, first, last) {
  const parts = [{from:1,size:Infinity}];
  return writeBars(source,first,last,insertBars(parts,last,takeBars(parts,first,last)),true);
}
function writeBars(source, first, last, parts, repeat = false) {
  const song = parse(source);
  const { lines, grid, bar, plan, arrangement } = song;
  const count = last - first, begin = grid.at(first), end = grid.at(last);
  const width = end - begin;
  function stop(reason) {
    throw Error(reason + "。曲は変更していません");
  }
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || count <= 0)
    stop("もう一度小節を選んでください");
  if (!repeat) parts = rangeSources(song,parts,stop);
  const {slices,gapEnd} = barSlices(song,parts);
  const take = parts.find(p=>p.restore)?.restore;
  take?.capture(song);
  if (song.arrangement.barNames || parts.some(p=>p.owner?.arrangement.barNames))
    rewriteBarNames(song,parts);
  const edit = repeat ? null : rangeLayout(song,parts,slices,gapEnd,stop);
  if (plan.original && plan.controls == null)
    stop("録った演奏のペダルや音色の変化が元のファイルにしかありません");
  const {grid:nextGrid,bar:outputBar} = edit?.restore?.sameMeter ? song : repeatMeter(song,slices);
  if (edit) edit.score(outputBar);
  else repeatScoreEvents(song, begin, end, stop);
  const used = new Set(source.match(/[\wぁ-龥ー-]+/g));
  function fresh(stem) {
    let name, serial = 1;
    do name = stem + ++serial; while (used.has(name));
    used.add(name);
    return name;
  }
  const inside = at => begin <= at && at < end;
  const position = edit ? edit.sections(nextGrid,fresh) : repeatSections(song, first, last, nextGrid, fresh);
  const time = edit?.restore?.sameTempo ? timeline(plan) : repeatTempo(song,slices);
  for (const target of song.tracks) {
    if (take && edit.restore.skip(target)) continue;
    const extra = [];
    const tracks = edit ? edit.inputs(target) : [{owner:song,t:target,own:slices}];
    for (const track of tracks) writeTrack(track,extra);
    edit?.finish(extra,fresh);
    if (extra.length) lines[target.end] = "  " + extra.join("\n  ") + "\n" + lines[target.end];
  }
  function writeTrack({owner,t,own},extra) {
    if (t.vst && t.vst.freeze !== "-") stop("トラックのフリーズを解除してください");
    if (edit) edit.track(owner,t,own,extra,fresh);
    else repeatBacking(song, t, begin, end, extra, fresh, stop, slices);
    repeatControls(owner, t, begin, end, extra, stop, own, edit);
    if (!edit) for (const d of t.designs ?? []) {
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
    if (!edit && t.regions) {
      const clock=timeline(owner.plan);
      for (const r of t.regions) writeAudioSlices(r,extra,lines,clock,slices,stop);
    }
    const writeNote = edit ? edit.note : repeatNoteWriter(t, end, width, time);
    for (const p of t.places) {
      const feel = typeof FeelModel !== "undefined" ? FeelModel.slice(p) : null;
      const notes = [...placedNotes(feel?.score ?? p, owner.bar, () => {})];
      if (edit) {
        edit.place(p,piece,extra,notes);
        continue;
      }
      const anchor = p.section && arrangement.sections.find(s=>s.name===p.section);
      if (p.start >= end) {
        if (anchor && anchor.begin < end) patch(lines,p.row,piece(p.start,p.stop,width));
        else if (!p.section)
          lines[p.row] = lines[p.row].replace(/bar\s+(\d+)/, (_,n) => "bar " + (+n + count));
        continue;
      }
      if (anchor && anchor.begin >= end && p.stop <= end) patch(lines,p.row,piece(p.start,p.stop,0));
      if (p.stop <= begin) continue;
      // Write what actually plays, including local edits and each loop iteration.
      function piece(a, b, shift, limit, name = fresh("part")) {
        const length = b - a;
        const whole = feel?.whole(a,b,owner.bar,outputBar,name);
        if (whole && (limit==null || !notes.some(n=>n.start+n.len>limit))) {
          extra.push(...whole.lines.map(line=>line.slice(2)));
          return placeLine(null,name,nextGrid,a+shift)+whole.suffix;
        }
        if (length > 1024 * outputBar)
          stop("1024小節を超える配置は分けられません");
        extra.push("clip " + name + " {", "  bars " + Math.ceil(length / outputBar));
        if (length % outputBar) extra.push("  span " + length);
        for (const point of t.clipPoints ?? [])
          if (point.tick >= a && point.tick < b && p.clip.automation?.some(q => q.row === point.row))
            extra.push("  " + repeatPoint(point, point.tick - a));
        for (const n of edit?.restore ? edit.restore.notes(notes,a) : notes)
          if (a <= n.start && n.start < b)
            extra.push("  " + writeNote(n, a, shift, limit));
        extra.push("}");
        return placeLine(feel?.suffix ? null : position(p,a,shift),name,nextGrid,a+shift)+(feel?.suffix ?? "");
      }
      if (p.stop > end) {
        const left = piece(p.start, end, 0);
        if (p.implicit) extra.push(left);
        else patch(lines, p.row, left);
        extra.push(piece(end, p.stop, width));
      } else if (p.implicit) extra.push("at bar 1 use " + p.name);
      extra.push(piece(Math.max(begin, p.start), Math.min(end, p.stop), width));
    }
  }
  const result = lines.join("\n");
  if (repeat && result === source) stop("繰り返したいクリップのある小節を選んでください");
  try {
    const next = parse(result);
    take?.capture(next);
    for (const t of next.tracks)
      if (t.automation?.some(p=>fadeTag.test(next.lines[p.row])))
        arrangeFades(next,t,t,null,null);
  }
  catch (err) {
    if (/フェード|音量の点/.test(err.message)) stop("フェードと音量の点が重なります。線を開いて調整してください");
    stop(repeat ? "この長さや音の並びでは繰り返せません。範囲を短くしてください" :
      "この長さや音の並びでは小節を編集できません。範囲を短くしてください");
  }
  return result;
}

const noteGroup = new Set();
let localCopy = null;
const noteKey = (n) => n.key ?? n.row;
function gridShift(place=p,drums=drumRows) {
  return drums || place?.invert!=null ? 0 : place?.transpose??0;
}
function gridLabel(pitch,shift=gridShift()) {
  const key=pitch+shift;
  return key<0 || key>127 ? "" : label(key);
}
function selectedNotes() {
  return gridNotes.filter(
    (n) => noteGroup.has(noteKey(n)) || noteKey(n) === selected,
  );
}
function clearNoteSelection() {
  if (selected===-1 && !noteGroup.size) return;
  noteGroup.clear();
  selected = -1;
  draw(true);
}
function toggleNote(n) {
  if (selected !== -1) noteGroup.add(selected);
  let id = noteKey(n);
  if (noteGroup.has(id)) noteGroup.delete(id);
  else noteGroup.add(id);
  selected = [...noteGroup].at(-1) ?? -1;
  draw();
  msg(noteGroup.size + " 音を選択");
}
function batchNotes(items, transform) {
  if (!items.length || showA) return;
  const changed = new Map(items.map((n) => [n, transform(n)]));
  const next = (n) => (changed.has(n) ? changed.get(n) : n);
  const valid = gridNotes.map(next).filter(Boolean);
  if (
    valid.some(
      (n) =>
        n.pitch < 0 ||
        n.pitch > 127 || !gridLabel(n.pitch) ||
        n.start < 0 ||
        n.start >= (c.span ?? c.bars * model.bar) ||
        n.len <= 0,
    )
  )
    return msg("クリップの長さか音域を超えます。範囲を狭めてください");
  if (drumRows) {
    const changed = items.map(next).filter(Boolean);
    // 続けて直せるよう、選んだ打音をそのまま選んでおく。
    return drumEdit(items,changed,changed);
  }
  if (onlyHere || p.overrides) {
    const ids=new Set(items.filter(next).map(n=>n.localKey));
    if (writeOverrides(items,next) && ids.size) {
      for (const n of gridNotes) if (ids.has(n.localKey)) noteGroup.add(noteKey(n));
      selected=[...noteGroup].at(-1)??-1;
      draw(true);
    }
    return;
  }
  const indices = c.notes
    .map((n, i) => (changed.has(n) ? i : -1))
    .filter((i) => i >= 0);
  const keep = valid.length === c.notes.length;
  const picked = items.map(next).filter(Boolean);
  const rows = new Set(items.map((n) => n.row));
  selected = -1;
  if (
    !edit((lines) => {
      if (c.generated) return detachClip(lines, valid);
      for (let row of rows) {
        const notes = c.notes
          .filter((n) => n.row === row)
          .map(next)
          .filter(Boolean);
        rewriteNoteRow(lines,c,row,notes);
      }
    })
  )
    return;
  if (keep && picked.length) {
    for (let i of indices) noteGroup.add(noteKey(c.notes[i]));
    selected = [...noteGroup].at(-1);
    draw();
  }
}
function pasteNotes(notes, at, fromShift=0) {
  const start = Math.min(...notes.map((n) => n.start));
  const delta=fromShift-gridShift();
  const copies = notes.map((n) => ({ ...n, pitch:n.pitch+delta, start: at + n.start - start }));
  if (copies.some(n=>n.pitch<0 || n.pitch>127 || !gridLabel(n.pitch)))
    return msg("貼り付ける音が音域を超えます");
  const end = Math.max(...copies.map((n) => n.start + n.len));
  if (at < 0 || end > model.bar * 1024)
    return msg("貼り付け位置を確認してください");
  if (onlyHere || p.overrides) return writeOverrides([], null, copies);
  let bars = Math.max(c.bars, Math.ceil(end / model.bar));
  // 次のクリップへ響きが届く音は、クリップを延ばさずに残す。
  const next = Math.min(...tr.places.filter(q=>q.start>=p.stop).map(q=>q.start));
  if (p.start+bars*model.bar*p.factor > next && copies.every(n=>p.start+n.start*p.factor<next))
    bars = Math.max(c.bars, Math.floor((next-p.start)/p.factor/model.bar));
  const index = c.notes.length;
  if (
    edit((lines) => {
      if (c.generated) return detachClip(lines, [...c.notes, ...copies], bars);
      if (c.span && end > c.span) patch(lines, c.spanRow, "");
      if (c.size != null) patch(lines, c.size, "bars " + bars);
      lines.splice(c.end, 0, ...copies.map((n) => "    " + noteText(n)));
    })
  ) {
    for (let n of c.notes.slice(index)) noteGroup.add(noteKey(n));
    selected = noteKey(c.notes.at(-1));
    draw();
  }
}
// クリップをまたぐ音は、それぞれの場所のクリップへ分けて入れる。一度のCtrl+Zで全部戻る。
function pasteAcross(notes, at, shift, [before,...from]=[src,ti,pi]) {
  const first = Math.min(...notes.map(n=>n.start)), origin = p.start, factor = p.factor;
  let rest = notes.map(n=>({...n,start:origin+Math.round((at+n.start-first)*factor)})).sort((a,b)=>a.start-b.start), done = true;
  while (rest.length && done) {
    const head = rest[0].start;
    done = clipEdit.toward(head);
    if (!done) break;
    const next = Math.min(...tr.places.filter(q=>q.start>head).map(q=>q.start));
    const here = rest.filter(n=>n.start<next).map(n=>({...n,start:Math.round((n.start-p.start)/p.factor)})), was = src;
    rest = rest.filter(n=>n.start>=next);
    pasteNotes(here,Math.min(...here.map(n=>n.start)),shift);
    done = src!==was;
  }
  const step = past.lastIndexOf(before);
  if (src!==before && step>=0) {
    past.length = step+1;
    if (!done && update(past.pop(),false,true)) select(...from,true);
  }
  return done;
}
function editKey(e,id) {
  if (id && !Object.hasOwn(editNames,id)) return false;
  if (!id && (primaryModifier(e) || e.altKey || e.shiftKey || e.metaKey)) return false;
  const notes = selectedNotes();
  if (id === "copy" && window.getSelection()?.toString())
    return false;
  if (id === "select-all") {
    for (let n of gridNotes) noteGroup.add(noteKey(n));
    selected = [...noteGroup].at(-1) ?? -1;
    draw();
    return true;
  }
  if (!id && e.code === "Escape" && notes.length) {
    clearNoteSelection();
    return true;
  }
  if (id === "copy" || id === "cut") {
    localCopy = notes.length
      ? { notes, shift:gridShift() }
      : { clip: model.lines.slice(c.row, c.end + 1), generated: c.generated };
    if (id === "cut" && notes.length && !showA)
      batchNotes(notes, () => null);
    msg(
      notes.length
        ? notes.length + " 音をコピーしました"
        : "クリップをコピーしました",
    );
    return true;
  }
  if (showA) return false;
  if (id === "paste" && localCopy) {
    const began = [src,ti,pi];
    if (localCopy.notes && clipEdit.toward(tick))
      pasteAcross(
        localCopy.notes,
        Math.max(0, Math.round((tick - p.start) / p.factor / step()) * step()),
        localCopy.shift,
        began,
      );
    else if (!localCopy.notes && !notes.length) clipEdit.run("paste");
    return true;
  }
  if (id === "duplicate") {
    if (notes.length)
      pasteNotes(notes, Math.max(...notes.map((n) => n.start + n.len)),gridShift());
    else $("copy").click();
    return true;
  }
  if (!notes.length) return false;
  if (id === "delete" && notes.length > 1) {
    batchNotes(notes, () => null);
    return true;
  }
  if (id) return false;
  const delta = {
    ArrowUp: [1, 0],
    ArrowDown: [-1, 0],
    ArrowLeft: [0, -step()],
    ArrowRight: [0, step()],
  }[e.code];
  if (!delta) return false;
  batchNotes(notes, (n) => ({
    ...n,
    pitch: n.pitch + delta[0],
    start: n.start + delta[1],
  }));
  if (delta[0]) followMovedNotes();
  return true;
}

function rewriteNoteRow(lines,c,row,notes) {
  const commands = notes.map((x) => "    " + noteText(x));
  let prior = c.sequences?.[row];
  if (prior && !prior.explicit) {
    let advance = Math.round(
      prior.end - (prior.bars ? prior.measure * model.bar : prior.start),
    );
    commands.unshift(
      "    " +
        "| ".repeat(prior.bars) +
        (advance > 0 ? "R:" + advance + "/3840" : ""),
    );
  }
  patch(lines, row, commands.join("\n").trimStart());
}

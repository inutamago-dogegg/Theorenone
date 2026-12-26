const noteGroup = new Set();
let localCopy = null;
const noteKey = (n) => n.key ?? n.row;
function selectedNotes() {
  return gridNotes.filter(
    (n) => noteGroup.has(noteKey(n)) || noteKey(n) === selected,
  );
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
        n.pitch > 127 ||
        n.start < 0 ||
        n.start >= (c.span ?? c.bars * model.bar) ||
        n.len <= 0,
    )
  )
    return msg("選択範囲がクリップまたは音域を超えます");
  if (drumRows) return drumEdit(items,items.map(next).filter(Boolean));
  if (onlyHere || p.overrides) return writeOverrides(items, next);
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
function pasteNotes(notes, at) {
  const start = Math.min(...notes.map((n) => n.start));
  const copies = notes.map((n) => ({ ...n, start: at + n.start - start }));
  const end = Math.max(...copies.map((n) => n.start + n.len));
  if (at < 0 || end > model.bar * 1024)
    return msg("貼り付け位置を確認してください");
  if (onlyHere || p.overrides) return writeOverrides([], null, copies);
  const bars = Math.max(c.bars, Math.ceil(end / model.bar));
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
function editKey(e) {
  if (e.metaKey || e.altKey || e.shiftKey) return false;
  if (
    !e.ctrlKey &&
    ![
      "ArrowUp",
      "ArrowDown",
      "ArrowLeft",
      "ArrowRight",
      "Escape",
      "Delete",
    ].includes(e.code)
  )
    return false;
  if (e.ctrlKey && !["KeyA", "KeyC", "KeyV", "KeyD", "KeyX"].includes(e.code))
    return false;
  const notes = selectedNotes();
  if (e.ctrlKey && e.code === "KeyC" && window.getSelection()?.toString())
    return false;
  if (e.ctrlKey && e.code === "KeyA") {
    for (let n of gridNotes) noteGroup.add(noteKey(n));
    selected = [...noteGroup].at(-1) ?? -1;
    draw();
    return true;
  }
  if (e.code === "Escape" && notes.length) {
    noteGroup.clear();
    selected = -1;
    draw();
    return true;
  }
  if (e.ctrlKey && (e.code === "KeyC" || e.code === "KeyX")) {
    localCopy = notes.length
      ? { notes }
      : { clip: model.lines.slice(c.row, c.end + 1), generated: c.generated };
    if (e.code === "KeyX" && notes.length && !showA)
      batchNotes(notes, () => null);
    msg(
      notes.length
        ? notes.length + " 音をコピーしました"
        : "クリップをコピーしました",
    );
    return true;
  }
  if (showA) return false;
  if (e.ctrlKey && e.code === "KeyV" && localCopy) {
    if (localCopy.notes)
      pasteNotes(
        localCopy.notes,
        Math.max(0, Math.round((tick - p.start) / p.factor / step()) * step()),
      );
    else {
      const clone = localCopy.clip.slice(),
        name = unique(),
        j = tr.places.length;
      patch(
        clone,
        0,
        "clip " +
          name +
          (localCopy.generated ? " = " + localCopy.generated : " {"),
      );
      if (p.implicit) clone.unshift("  at bar 1 use " + c.name);
      const at = Math.floor(model.grid.number(tick));
      if (
        edit((l) =>
          l.splice(tr.end, 0, ...clone, "  at bar " + at + " use " + name),
        )
      )
        select(ti, j);
    }
    return true;
  }
  if (e.ctrlKey && e.code === "KeyD") {
    if (notes.length)
      pasteNotes(notes, Math.max(...notes.map((n) => n.start + n.len)));
    else $("copy").click();
    return true;
  }
  if (!notes.length || e.ctrlKey) return false;
  if (e.code === "Delete" && notes.length > 1) {
    batchNotes(notes, () => null);
    return true;
  }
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

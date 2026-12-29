// Selection is resolved after draw has clamped both indices and built the drum rows.
function changedPlace(before, now) {
  if (!before || before.song !== now.song || before.i !== now.i || before.j !== now.j || before.drums !== now.drums) return true;
  const a = before.track, b = now.track;
  if (a === b) return false;
  // A rename alone keeps the same slot. A swap leaves the old name elsewhere.
  if (a.name !== b.name && (before.tracks.length !== now.tracks.length ||
      now.tracks.some(t => t.name === a.name))) return true;
  const old = a.places[now.j], next = b.places[now.j];
  if (old.name !== next.name) return true;
  return old.start !== next.start && (a.places.length !== b.places.length ||
    b.places.some(q => q.name === old.name && q.start === old.start));
}

// Rectangles use viewport coordinates. A sliver of a sustained note counts.
function noteScroll(view, boxes, height) {
  if (view.right <= view.left || view.bottom <= view.top) return null;
  let first = Infinity, last = -Infinity, inTime = false, seen = false;
  for (const n of boxes) {
    first = Math.min(first, n.top);
    last = Math.max(last, n.top);
    if (n.right <= view.left || n.left >= view.right) continue;
    inTime = true;
    if (n.bottom > view.top && n.top < view.bottom) seen = true;
  }
  if (!inTime) return null;
  // Some notes already show. Move only as far as needed, and only if every note then fits.
  if (seen) {
    if (last + height - first > view.bottom - view.top) return null;
    return Math.min(0, first - view.top) + Math.max(0, last + height - view.bottom) || null;
  }
  const middle = (first + last + height) / 2;
  let delta = middle - (view.top + view.bottom) / 2;
  // A wide interval can put the midpoint in a completely empty octave.
  let nearest = Infinity;
  for (const n of boxes) {
    if (n.right <= view.left || n.left >= view.right) continue;
    if (n.bottom > view.top + delta && n.top < view.bottom + delta) return delta;
    const distance = n.top + height / 2 - middle;
    if (Math.abs(distance) < Math.abs(nearest)) nearest = distance;
  }
  return delta + nearest;
}

let lastNotePlace;
function showSelectedNotes(explicit, center) {
  const now = { song: songIdentity, i: ti, j: pi, track: tr, tracks: model.tracks, drums: !!drumRows };
  const before = lastNotePlace;
  lastNotePlace = now;
  if (!changedPlace(before, now) || liveKeys.size || (playing && !explicit) || $("listening").inputDraw) return;
  const roll = $("roll");
  if (roll.clientHeight <= 25 || roll.clientWidth <= 54) return;
  if (!gridNotes.length) {
    // Every drum row is worth seeing before the first hit; they start at the top.
    if (now.drums) return void (roll.scrollTop = 0);
    if (center != null && pitchRow(center) >= 0)
      roll.scrollTop = 25 + (pitchRow(center)+.5) * rowHeight - roll.clientHeight/2;
    else if (!before || before.drums) roll.scrollTop = 25 + 62 * rowHeight - roll.clientHeight/2;
    return;
  }
  const bounds = roll.getBoundingClientRect();
  const x = bounds.left + roll.clientLeft, y = bounds.top + roll.clientTop;
  const view = {left:x+54, right:x+roll.clientWidth, top:y+25, bottom:y+roll.clientHeight};
  const boxes = Array.from($("noteLayer").children, el => el.getBoundingClientRect());
  const delta = noteScroll(view, boxes, rowHeight);
  if (delta != null) roll.scrollTop += delta;
}

if (typeof module !== "undefined") module.exports = { changedPlace, noteScroll };

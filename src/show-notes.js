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
  const room = view.bottom - view.top;
  if (view.right <= view.left || room <= 0) return null;
  const now = boxes.filter(n => n.right > view.left && n.left < view.right);
  if (!now.length) return null;
  const span = list => {
    let first = Infinity, last = -Infinity;
    for (const n of list) {
      first = Math.min(first, n.top);
      last = Math.max(last, n.top);
    }
    return {first, last:last + height};
  };
  // パート全体が入ればその高さに。入らなければ、今見えている小節の音だけで決める。
  let {first, last} = span(boxes);
  if (last - first > room) ({first, last} = span(now));
  const centre = (first + last) / 2 - (view.top + view.bottom) / 2;
  if (last - first <= room) {
    // Some notes already show. Move only as far as needed.
    if (now.some(n => n.bottom > view.top && n.top < view.bottom))
      return Math.min(0, first - view.top) + Math.max(0, last - view.bottom) || null;
    return centre;
  }
  // 収まり切らない時は、音の多い所を真ん中に。今の高さが同じだけ見えていれば動かさない。
  const shown = delta => now.reduce((sum, n) =>
    sum + Math.max(0, Math.min(n.bottom, view.bottom + delta) - Math.max(n.top, view.top + delta)), 0);
  let best = 0, most = shown(0);
  const tries = new Set([centre]);
  for (const top of new Set(now.map(n => n.top))) {
    const group = span(now.filter(n => n.top >= top && n.top + height <= top + room));
    if (group.first < Infinity) tries.add((group.first + group.last) / 2 - (view.top + view.bottom) / 2);
  }
  for (const delta of tries) {
    const amount = shown(delta);
    if (amount > most + .5) [best, most] = [delta, amount];
  }
  return best || null;
}

let lastNotePlace, notesAt, rollWatcher;
function showSelectedNotes(explicit, center) {
  const now = { song: songIdentity, i: ti, j: pi, track: tr, tracks: model.tracks, drums: !!drumRows };
  const before = lastNotePlace;
  lastNotePlace = now;
  if (!changedPlace(before, now)) return;
  notesAt = null;
  if (liveKeys.size || (playing && !explicit) || $("listening").inputDraw) return;
  const roll = $("roll");
  if (roll.clientHeight <= 25 || roll.clientWidth <= 54) return;
  if (!gridNotes.length) {
    // Every drum row is worth seeing before the first hit; they start at the top.
    if (now.drums) return void (roll.scrollTop = 0);
    if (center != null && pitchRow(center) >= 0)
      roll.scrollTop = 25 + (pitchRow(center)+.5) * rowHeight - roll.clientHeight/2;
    else if (!before || before.drums) roll.scrollTop = 57.25 * rowHeight;
    return;
  }
  fitNotes(roll);
}

function fitNotes(roll) {
  const bounds = roll.getBoundingClientRect();
  const x = bounds.left + roll.clientLeft, y = bounds.top + roll.clientTop;
  const view = {left:x+54, right:x+roll.clientWidth, top:y+25, bottom:y+roll.clientHeight};
  const boxes = Array.from($("noteLayer").children, el => el.getBoundingClientRect());
  const delta = noteScroll(view, boxes, rowHeight);
  if (delta != null) roll.scrollTop += delta;
  notesAt = {top:roll.scrollTop, left:roll.scrollLeft};
  if (rollWatcher || typeof ResizeObserver === "undefined") return;
  rollWatcher = new ResizeObserver(refitNotes);
  rollWatcher.observe(roll);
}

// 開いた後で欄の高さが変わっても、同じ音が見えるように合わせ直す。
// 開いてから誰かが動かしていたら、その場所を保つ。
function refitNotes() {
  const roll = $("roll");
  if (!notesAt || !gridNotes?.length || playing || liveKeys.size || roll.clientHeight <= 25 || roll.clientWidth <= 54) return;
  const top = Math.min(notesAt.top, roll.scrollHeight - roll.clientHeight);
  if (Math.abs(top - roll.scrollTop) > 1 || Math.abs(notesAt.left - roll.scrollLeft) > 1) return void (notesAt = null);
  fitNotes(roll);
}

if (typeof module !== "undefined") module.exports = { changedPlace, noteScroll };

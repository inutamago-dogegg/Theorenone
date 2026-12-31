// Coordinates relative to the first row and beat, below the ruler and past the keys.
function inputScroll(roll, rows, height, start, next) {
  const width = roll.clientWidth - 54, space = roll.clientHeight - 25;
  let left = roll.scrollLeft, top = roll.scrollTop;
  if (width > 0) {
    // The dashed insertion line is three pixels wide. Round outwards at fractional zoom.
    const first = Math.floor(start), end = Math.ceil(next) + 3;
    if (end - first > width) left = Math.max(first, end - width);
    else if (first < left) left = first;
    else if (end > left + width) left = end - width;
  }
  if (rows.length && space > 0) {
    let first = Math.min(...rows) * height, end = (Math.max(...rows) + 1) * height;
    if (end - first > space) {
      first = rows.at(-1) * height;
      end = first + height;
    }
    const margin = Math.max(0, Math.min(2 * height, space - (end - first)));
    if (first < top) top = Math.max(0, first - margin);
    else if (end > top + space) top = Math.max(0, end + margin - space);
  }
  return {left, top};
}

function followInputNotes(start, next, pitches = []) {
  // During recording only the playback clock owns horizontal scrolling.
  if (playing || !$("playIn").checked) return;
  const roll = $("roll");
  const rows = draggingRoll ? [] :
    pitches.map(pitchRow).filter(row => row >= 0);
  const {left, top} = inputScroll(roll, rows, rowHeight, start * zoom / 960, next * zoom / 960);
  if (left !== roll.scrollLeft || top !== roll.scrollTop) roll.scrollTo(left, top);
}

// キーで動かした音が、上や下へ出て見えなくなるのを防ぐ。
function followMovedNotes() {
  const roll = $("roll"), space = roll.clientHeight - 25;
  const rows = selectedNotes().map(n => pitchRow(n.pitch)).filter(row => row >= 0);
  if (!rows.length || space <= 0) return;
  const first = Math.min(...rows) * rowHeight, end = (Math.max(...rows) + 1) * rowHeight;
  const seen = rows.some(row => (row + 1) * rowHeight > roll.scrollTop && row * rowHeight < roll.scrollTop + space);
  if (seen && end - first > space) return;
  const {top} = inputScroll(roll, rows, rowHeight, roll.scrollLeft, roll.scrollLeft);
  if (top !== roll.scrollTop) roll.scrollTop = top;
}

// 再生で次のページへ送った時、そこにある音が全部上か下に隠れていれば見せる。一つでも見えていれば動かさない。
function followPageNotes() {
  const roll = $("roll"), space = roll.clientHeight - 25;
  if (draggingRoll || space <= 0) return;
  const from = roll.scrollLeft / zoom * 960, to = (roll.scrollLeft + roll.clientWidth - 54) / zoom * 960;
  const rows = gridNotes.filter(n => n.start < to && n.start + n.len > from)
    .sort((a, b) => b.start - a.start).map(n => pitchRow(n.pitch)).filter(row => row >= 0);
  if (!rows.length) return;
  if (rows.some(row => row * rowHeight >= roll.scrollTop && (row + 1) * rowHeight <= roll.scrollTop + space)) return;
  roll.scrollTop = inputScroll(roll, rows, rowHeight, roll.scrollLeft, roll.scrollLeft).top;
}

// 届いた案で変わった音が、今の高さから上や下へ外れていれば見せる。
function followFreshNotes(notes) {
  const roll = $("roll"), space = roll.clientHeight - 25;
  if (space <= 0) return;
  const from = p.start + roll.scrollLeft / zoom * 960 * p.factor, to = from + (roll.clientWidth - 54) / zoom * 960 * p.factor;
  const rows = notes.filter(n => n.start < to && n.start + n.len > from)
    .sort((a, b) => b.start - a.start).map(n => pitchRow(n.pitch)).filter(row => row >= 0);
  if (rows.length) roll.scrollTop = inputScroll(roll, rows, rowHeight, roll.scrollLeft, roll.scrollLeft).top;
}

let draggingRoll = false;
if (typeof document !== "undefined") {
  const roll = document.getElementById("roll");
  roll.addEventListener("pointerdown", e => {
    draggingRoll = e.target === roll || e.button === 1 || e.button === 2 || e.pointerType === "touch";
  }, true);
  for (const event of ["pointerup", "pointercancel", "blur"])
    window.addEventListener(event, () => { draggingRoll = false; }, true);
}

if (typeof module !== "undefined") module.exports = {inputScroll};

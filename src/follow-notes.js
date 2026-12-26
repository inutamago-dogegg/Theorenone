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
  const rows = performance.now() < followUntil || draggingRoll ? [] :
    pitches.map(pitchRow).filter(row => row >= 0);
  const {left, top} = inputScroll(roll, rows, rowHeight, start * zoom / 960, next * zoom / 960);
  if (left !== roll.scrollLeft || top !== roll.scrollTop) roll.scrollTo(left, top);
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

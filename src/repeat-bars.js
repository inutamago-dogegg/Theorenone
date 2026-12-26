const repeatSelection = (() => {
  const arr = document.getElementById("arr");
  const button = document.getElementById("repeatBars");
  const band = document.createElement("div");
  band.id = "barRange";
  band.style.cssText = "position:absolute;inset-block:0;pointer-events:none;z-index:4;background:#36b99d35;border-inline:2px solid #28ad92";
  const action = button.cloneNode();
  action.id = "repeatRange";
  action.className = "hot";
  action.style.cssText = "position:absolute;top:0;height:24px;white-space:nowrap;padding:1px 6px";
  let range, drag;
  const bars = () => range ?? [Math.floor(model.grid.number(p.start)), Math.ceil(model.grid.number(p.stop))];
  const x = bar => trackWidth + model.grid.at(bar) / model.bar * barWidth;
  button.style.cssText = "position:absolute;top:1px;height:22px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 6px;font-size:12px";
  function position() {
    const offset = $("timeline").scrollLeft;
    if (!range) {
      button.style.left = offset + 8 + "px";
      button.style.maxWidth = trackWidth - 20 + "px";
      return;
    }
    action.style.left = Math.max(offset, Math.min(x(range[1]), offset + $("timeline").clientWidth - action.offsetWidth)) + "px";
  }
  function draw() {
    if (range && range.song !== model) range = null;
    const [first, last] = bars();
    button.textContent = action.textContent = "この" + (last-first) + "小節をもう一回";
    button.hidden = !!range;
    if (!range) {
      band.remove();
      action.remove();
      // The empty corner beside the bar numbers, next to the tracks it repeats.
      arr.querySelector(".ruler").append(button);
      position();
      return;
    }
    band.style.left = x(first) + "px";
    band.style.width = x(last) - x(first) + "px";
    arr.append(band);
    arr.querySelector(".ruler").append(action);
    position();
  }
  function choose(first, last) {
    range = Object.assign([first, last], { song: model });
    draw();
  }
  function clear() {
    drag = null;
    if (range) {
      range = null;
      draw();
    }
  }
  function run() {
    if ($("pinReference")?.getAttribute("aria-pressed") === "true")
      return msg("参考曲の固定を解除してから繰り返してください。曲は変更していません");
    if (alternate || listeningRange)
      return msg("聴き比べを終えてから繰り返してください。曲は変更していません");
    const [first, last] = bars();
    const phase = tick - p.start;
    let next;
    try { next = repeatBars(src, first, last); }
    catch (e) { return msg(e.message); }
    if (!update(next, true, true)) return;
    const at = model.grid.at(last), until = model.grid.at(last + last-first);
    let i = ti;
    const copied = q => q.start >= at && q.start < until;
    if (!tr.places.some(copied)) i = model.tracks.findIndex(t => t.places.some(copied));
    if (i >= 0) select(i, model.tracks[i].places.findIndex(copied), true);
    choose(last, last + last-first);
    followUntil = performance.now() + 4500;
    $("timeline").scrollLeft = Math.max(0, x(last) - trackWidth - 10);
    position();
    if (playing) {
      // Reuse the A/B crossfade so the previous buffer plays until the new one is ready.
      if (loop) tick = p.start + Math.max(0, phase) % (p.stop - p.start);
      start(null, true);
    }
  }
  button.onclick = action.onclick = e => {
    e.stopPropagation();
    run();
  };
  document.getElementById("timeline").addEventListener("scroll", position);
  document.addEventListener("pointerdown", e => {
    if (e.target === action || e.target === button) return;
    clear();
    const ruler = e.target.closest("#arr .ruler");
    if (!ruler || e.button !== 0) return;
    const local = client => (client - arr.getBoundingClientRect().left - trackWidth) / barWidth;
    if (local(e.clientX) < 0) return;
    drag = { x: e.clientX, start: local(e.clientX) };
    ruler.setPointerCapture(e.pointerId);
    e.preventDefault();
    document.activeElement?.blur();
  }, true);
  document.addEventListener("pointermove", e => {
    if (!drag || (!range && Math.abs(e.clientX - drag.x) < 4)) return;
    const pos = Math.max(0, Math.min(arr.clientWidth - trackWidth,
      e.clientX - arr.getBoundingClientRect().left - trackWidth)) / barWidth;
    const number = v => model.grid.number(Math.round(v * model.bar));
    const first = Math.floor(number(Math.min(pos, drag.start)));
    choose(first, Math.max(first + 1, Math.ceil(number(Math.max(pos, drag.start)))));
  });
  document.addEventListener("pointerup", () => { drag = null; });
  document.addEventListener("pointercancel", clear);
  arr.addEventListener("click", e => {
    if (range && e.target !== action && e.target.closest(".ruler")) e.stopPropagation();
  }, true);
  function key(e) {
    if (e.code === "Escape" && (range || drag)) {
      clear();
      return true;
    }
    if (e.code !== "KeyD" || !e.ctrlKey || e.shiftKey || e.metaKey || e.altKey ||
        (!range && selectedNotes().length)) return false;
    if (!e.repeat) run();
    return true;
  }
  return { draw, key };
})();

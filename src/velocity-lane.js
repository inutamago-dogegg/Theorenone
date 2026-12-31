// 音符に書いた強さと、小節やクリップごと強くした後に鳴る強さ。見せる数は鳴る方にそろえる。
const heardVel = v => Math.max(1, Math.min(127, Math.round(v * (p.velocity ?? 100) / 100)));
const writtenVel = v => Math.max(1, Math.min(127, Math.round(v * 100 / (p.velocity ?? 100))));
// マス目の下の「強さ」。音ごとの棒を見て、なぞった高さに変える。
const VelocityLane = (() => {
  const lane = $("velocityLane"), bars = lane.querySelector(".velocityBars"), fold = lane.querySelector("button");
  let unit = 0, drag;
  const open = () => localStorage.velocityLane !== "off";
  fold.onclick = () => {
    localStorage.velocityLane = open() ? "off" : "on";
    BareBars.show(()=>paint(unit));
  };
  const scroll = () => bars.style.transform = "translateX(" + -$("roll").scrollLeft + "px)";
  $("roll").addEventListener("scroll", scroll);
  // マス目が狭い時は、音の高さを見せる方を先にする。
  new ResizeObserver(([entry]) => lane.style.display = entry.contentRect.height < 300 ? "none" : "").observe(lane.parentElement);
  function place(el, vel) {
    el.style.height = vel / 127 * 100 + "%";
  }
  function paint(size) {
    drag?.cancel();
    unit = size;
    const shown = open();
    lane.classList.toggle("closed", !shown);
    fold.setAttribute("aria-expanded", String(shown));
    fold.title = shown ? "強さの欄をたたむ" : "強さの欄を開く";
    if (!shown) return bars.replaceChildren();
    bars.style.setProperty("--part", trackPaint(ti));
    const chosen = new Set(selectedNotes());
    bars.innerHTML = gridNotes.map((n,i) => '<i data-at="' + i + '"' + (chosen.has(n) ? ' class="sel"' : "") +
      ' style="left:' + (n.start * unit + 3) + "px;height:" + heardVel(n.vel) / 127 * 100 + '%"></i>').join("");
    bars.style.width = (gridClip.span ?? gridClip.bars * model.bar) * unit + "px";
    scroll();
  }
  bars.onpointerdown = e => {
    if (e.button || showA || !gridNotes.length) return;
    e.preventDefault();
    drag?.cancel();
    const song = model, notes = gridNotes, items = [...bars.children], next = new Map();
    const box = bars.getBoundingClientRect(), top = bars.parentElement.getBoundingClientRect();
    const picked = selectedNotes(), only = picked.length > 1 ? new Set(picked) : null;
    const level = y => Math.max(1, Math.min(127, Math.round((top.bottom - y) / top.height * 127)));
    // 棒の先をつかむと、同じ時に重なるほかの太鼓は変えない。
    const grab = notes.map((n,i) => ({n, off:Math.hypot(n.start*unit - (e.clientX-box.left), items[i].getBoundingClientRect().top - e.clientY)}))
      .filter(x => x.off <= 7 && (!only || only.has(x.n))).sort((a,b) => a.off - b.off)[0]?.n;
    const row = drumRows && grab ? grab.pitch : null;
    // 選んだ音の棒の先をつかんだ時は、差を残したまま全部を一緒に上げ下げする。
    const together = only && grab, base = level(e.clientY), first = together ? picked.map(n => heardVel(n.vel)) : [];
    let last = {x:e.clientX - box.left, vel:level(e.clientY)};
    const view = bars.ownerDocument.defaultView;
    function sweep(x, vel) {
      if (together) {
        const delta = Math.max(1-Math.min(...first), Math.min(127-Math.max(...first), vel-base));
        notes.forEach((n,i) => {
          if (!only.has(n)) return;
          next.set(n, heardVel(n.vel)+delta);
          place(items[i], heardVel(n.vel)+delta);
        });
        return;
      }
      const from = Math.min(last.x, x), to = Math.max(last.x, x), reach = from === to ? 7 : 1;
      notes.forEach((n,i) => {
        const at = n.start * unit;
        if (at < from - reach || at > to + reach || only && !only.has(n) || row != null && n.pitch !== row) return;
        const part = from === to ? 1 : Math.max(0, Math.min(1, (at - last.x) / (x - last.x)));
        const value = Math.round(last.vel + (vel - last.vel) * part);
        next.set(n, value);
        place(items[i], value);
      });
      last = {x, vel};
    }
    function finish(save) {
      if (!drag) return;
      drag = null;
      view.removeEventListener("keydown", escape, true);
      view.removeEventListener("blur", cancel);
      bars.onpointermove = bars.onpointerup = bars.onpointercancel = bars.onlostpointercapture = null;
      if (bars.hasPointerCapture(e.pointerId)) bars.releasePointerCapture(e.pointerId);
      const moved = [...next].filter(([n,v]) => heardVel(n.vel) !== v);
      if (save && moved.length && song === model && !showA) {
        const values = new Map(moved);
        const at = n => n.start + "/" + n.pitch, kept = new Set((only ? picked : []).map(at));
        batchNotes(moved.map(([n]) => n), n => ({...n, vel:writtenVel(values.get(n))}));
        // 選んでいた物はそのまま。選ばずになぞった時は、続けてほかの所もなぞれる。
        noteGroup.clear();
        for (const n of gridNotes) if (kept.has(at(n))) noteGroup.add(noteKey(n));
        selected = [...noteGroup].at(-1) ?? -1;
        draw(true);
        if (moved.length === 1 && !playing) preview(moved[0][0].pitch + gridShift(), moved[0][1]);
      } else paint(unit);
    }
    const cancel = () => finish(false);
    const escape = event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancel();
    };
    drag = {cancel};
    bars.setPointerCapture(e.pointerId);
    view.addEventListener("keydown", escape, true);
    view.addEventListener("blur", cancel);
    bars.onpointermove = event => sweep(event.clientX - box.left, level(event.clientY));
    bars.onpointerup = () => finish(true);
    bars.onpointercancel = bars.onlostpointercapture = cancel;
    sweep(last.x, last.vel);
  };
  // 開いた時の最初の表示は、この部品より先に済んでいる。
  paint(zoom / (960 * p.factor));
  return {paint};
})();

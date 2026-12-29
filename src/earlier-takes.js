const earlierTakesEnabled = true;
const earlierTakes = {
  async list() { return globalThis.theoTakes?.list() ?? []; },
  async read(id) { return globalThis.theoTakes.read(id); },
  async name(id, name) { return globalThis.theoTakes.name(id, name); },
  async restore(id, before, target, partial) {
    return globalThis.theoTakes.restore(id, before, target, partial);
  }
};

// Keep the preview out of original, historyA and the saved draft.
function takeSession(store, current, listen, apply) {
  let generation = 0, selected = null, pending = null, saving = false;
  function end() {
    generation++;
    pending = null;
    saving = false;
    if (selected) listen(false);
    selected = null;
  }
  return {
    get selected() { return selected; },
    get saving() { return saving; },
    end,
    async select(id) {
      if (saving && store === earlierTakes && globalThis.theoTakes) return;
      if (id === selected?.id || id === pending) return end();
      const request = ++generation;
      saving = false;
      pending = id;
      try {
        const text = await store.read(id);
        if (request !== generation) return;
        parse(text);
        selected = {id, text};
        listen(true);
      } catch (error) {
        if (request === generation) throw error;
      } finally {
        if (request === generation) pending = null;
      }
    },
    async restore(range) {
      if (!selected || saving) return;
      const before = current(), request = ++generation;
      pending = null;
      saving = true;
      try {
        const {source: next, notice = ""} = range ? restoreBars(before, selected.text, ...range) :
          {source: await store.restore(selected.id, before, selected.text)};
        if (range && store === earlierTakes && globalThis.theoTakes) {
          parse(next);
          await store.restore(selected.id, before, next, true);
        }
        if (request !== generation) return;
        if (current() !== before) throw Error("曲が変わりました。もう一度選んでください");
        parse(next);
        end();
        apply(next);
        return {notice};
      } catch (error) {
        if (request === generation) throw error;
      } finally {
        if (request === generation) saving = false;
      }
    }
  };
}

function takeDifferences() {
  const pairs = [];
  return {
    known: (previous, current) =>
      pairs.find(pair => pair.previous === previous && pair.current === current)?.text,
    keep(previous, current, text) {
      pairs.push({previous, current, text});
      if (pairs.length > 64) pairs.shift();
      return text;
    }
  };
}

// Reading and comparing songs takes long enough to disturb playback, so the app
// serves this file with the parser as /take-worker.js and runs it on the side.
if (typeof importScripts === "function") {
  let text, song;
  self.onmessage = ({data:[previous, current]}) => {
    try {
      if (text !== current) {
        song = parse(current);
        text = current;
      }
      self.postMessage(previous === current ? "今と同じ" : songChanges(previous, song).text);
    } catch { self.postMessage(""); }
  };
}

const takeRail = (() => {
  const session = takeSession(earlierTakes, () => src, switchSide, next => update(next));
  let rail, toggle, list, controls, status, bars, rows = [], range;
  let view;
  function switchSide(before) {
    if (before && !showA) {
      view = { ti, pi, onlyHere, selected, notes:[...noteGroup], tick, playing,
        scroll:["timeline","roll"].map(id => [id,$(id).scrollLeft,$(id).scrollTop]) };
    }
    const restoreTick = !before && view && !playing && !view.playing && tick === view.previewTick;
    compare(before, before);
    if (restoreTick) tick = view.tick;
    wakeClock();
    if (!view) return;
    if (before) {
      view.previewTick = tick;
      return;
    }
    if (!range) {
      ({ti, pi, onlyHere, selected} = view);
      for (const key of view.notes) noteGroup.add(key);
    }
    draw();
    for (const [id,x,y] of view.scroll) $(id).scrollTo(x,y);
    view = null;
  }
  let epoch = 0, timer, worker, running = false;
  const differences = takeDifferences();
  function summarize(previous, current) {
    const known = differences.known(previous, current);
    if (known != null) return known;
    worker ??= new Worker("/take-worker.js");
    return new Promise((resolve, reject) => {
      worker.onmessage = event => resolve(differences.keep(previous, current, event.data));
      worker.onerror = () => {
        worker.terminate();
        worker = null;
        reject();
      };
      worker.postMessage([previous, current]);
    });
  }
  function invalidate() {
    epoch++;
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    running = false;
  }
  const open = () => rail && !rail.hidden;
  function paint() {
    const choice = session.selected;
    controls.hidden = !choice;
    for (const row of rows)
      row.pick.setAttribute("aria-pressed", String(choice?.id === row.id));
    $("takeBefore").setAttribute("aria-pressed", String(showA));
    $("takeNow").setAttribute("aria-pressed", String(!showA));
    $("takeRestore").disabled = bars.disabled = session.saving;
    bars.hidden = !range || typeof restoreBars !== "function";
  }
  function close() {
    if (!open() || session.saving) return;
    invalidate();
    session.end();
    rail.hidden = true;
    document.body.classList.remove("withTakes");
    toggle.setAttribute("aria-expanded", "false");
    toggle.focus({preventScroll:true});
  }
  function broken(row) {
    row.pick.disabled = row.rename.disabled = true;
    row.detail.textContent = "この時点の曲を読み取れません";
  }
  function changed() {
    if (!open() || typeof songChanges !== "function") return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const row of rows) {
        if (row.pick.disabled) continue;
        row.done = false;
        row.detail.textContent = "";
      }
      schedule();
    }, 350);
  }
  function schedule() {
    if (running || !open() || typeof songChanges !== "function") return;
    running = true;
    const revision = epoch;
    const work = async () => {
      if (revision !== epoch) return;
      const top = list.scrollTop, bottom = top + list.clientHeight;
      const row = rows.find(r => !r.done && !r.pick.disabled &&
        r.node.offsetTop + r.node.offsetHeight > top && r.node.offsetTop < bottom);
      if (!row) { running = false; return; }
      const current = src;
      row.done = true;
      try {
        const previous = await earlierTakes.read(row.id);
        if (revision !== epoch || current !== src || row.pick.disabled) return;
        try {
          const text = await summarize(previous, current);
          if (revision !== epoch || current !== src || row.pick.disabled) return;
          row.detail.textContent = text;
          row.detail.title = row.detail.textContent;
        } catch { /* Leave the time available when a summary cannot be made. */ }
      } catch {
        if (revision === epoch) broken(row);
      } finally {
        if (revision === epoch) {
          running = false;
          schedule();
        }
      }
    };
    if (window.requestIdleCallback) window.requestIdleCallback(work, {timeout:500});
    else setTimeout(work, 32);
  }
  function editName(row) {
    const field = document.createElement("input");
    field.setAttribute("aria-label", "前の形の名前");
    field.value = row.label.textContent;
    row.pick.replaceWith(field);
    row.rename.textContent = "名前を確定";
    function finish() {
      field.replaceWith(row.pick);
      row.rename.textContent = "名前を変える";
      row.rename.onclick = () => editName(row);
      row.rename.disabled = row.pick.disabled;
      row.rename.focus();
    }
    row.rename.onclick = async () => {
      if (row.rename.disabled) return;
      row.rename.disabled = true;
      field.readOnly = true;
      const request = epoch;
      try {
        await earlierTakes.name(row.id, field.value);
        if (request !== epoch) return;
        row.label.textContent = field.value;
        finish();
      } catch {
        if (request !== epoch) return;
        status.textContent = "名前を変更できませんでした。もう一度お試しください";
        field.readOnly = row.rename.disabled = false;
        field.focus();
      }
    };
    field.onkeydown = e => {
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229 || field.readOnly) return;
      if (e.key === "Escape") finish();
      if (e.key !== "Enter") return;
      // Focus moves to the button at once; the same key press must not open the name again.
      e.preventDefault();
      row.rename.click();
    };
    field.select();
  }
  function makeRow(item) {
    const node = document.createElement("div");
    node.innerHTML = '<button><time></time> <strong></strong><span></span></button><button>名前を変える</button>';
    const [pick, rename] = node.children;
    const [time, label, detail] = pick.children;
    time.textContent = recentTime(item.time);
    label.textContent = item.label;
    const row = {id:item.id, node, pick, rename, label, detail};
    if (item.broken) broken(row);
    rename.onclick = () => editName(row);
    pick.onclick = async () => {
      const request = epoch;
      status.textContent = "";
      try { await session.select(item.id); }
      catch { if (request === epoch) broken(row); }
      if (request === epoch) paint();
    };
    return row;
  }
  async function reset() {
    if (!open()) return;
    invalidate();
    const request = epoch;
    session.end();
    list.replaceChildren();
    rows = [];
    status.textContent = "";
    paint();
    try {
      const items = await earlierTakes.list();
      if (request !== epoch) return;
      rows = items.map(makeRow);
      list.replaceChildren(...rows.map(row => row.node));
      if (!rows.length) list.textContent = "なし";
      paint();
      schedule();
    } catch {
      if (request === epoch) status.textContent = "前の形を読み込めませんでした。「前の形」を閉じて開き直してください";
    }
  }
  let undoAfter = false;
  async function restore(selection) {
    const request = epoch;
    undoAfter = false;
    status.textContent = "";
    try {
      const result = session.restore(selection);
      paint();
      const done = await result;
      if (done && undoAfter) $("undo").click();
      if (done) {
        if (!undoAfter) msg((selection ? "選んだ小節を戻しました" : "前の形に戻しました")+(done.notice ? "。"+done.notice : ""));
        await reset();
      }
    } catch (error) {
      if (request === epoch) status.textContent = error.message;
    }
    if (request === epoch) paint();
  }
  function install() {
    toggle = document.createElement("button");
    toggle.id = "earlierTakes";
    toggle.textContent = "前の形";
    toggle.setAttribute("aria-controls", "takeRail");
    toggle.setAttribute("aria-expanded", "false");
    $("recent").after(toggle);
    document.body.classList.add("takesInstalled");
    // 戻し終わる前に押された「元に戻す」は、捨てずに、戻し終わってから効かせる。
    window.addEventListener("keydown", e => {
      if (!session.saving || shortcutTarget(e) !== "undo") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      undoAfter = true;
    }, true);
    rail = document.createElement("aside");
    rail.hidden = true;
    rail.id = "takeRail";
    rail.setAttribute("aria-label", "前の形");
    rail.innerHTML = `
      <style>
        body.withTakes #aiRail {visibility:hidden}
        #takeRail:not([hidden]) {position:fixed;inset:var(--dockTop) 0 30px auto;width:var(--assistantWidth);
          display:flex;flex-direction:column;gap:8px;padding:10px;box-sizing:border-box;z-index:12;
          background:var(--panel);color:var(--ink);border-left:1px solid var(--edge);overflow:auto}
        #takeRail .takeHead,#takeActions:not([hidden]) {display:flex;align-items:center;gap:5px;flex-wrap:wrap}
        #takeRail .takeHead {justify-content:space-between}
        #takeRail [aria-pressed=true] {border-color:var(--accent);box-shadow:inset 3px 0 var(--accent)}
        #takeRail button {padding:5px 8px;height:auto}
        #takeRows {overflow:auto;position:relative;min-height:65px}
        #takeRows>div {display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px;
          align-items:center;padding:5px 0;border-top:1px solid var(--edge)}
        #takeRows input {width:100%;min-width:0;box-sizing:border-box}
        #takeRows button:first-child {text-align:left;white-space:normal;overflow-wrap:anywhere;line-height:1.5}
        #takeRows strong {font-size:inherit}
        #takeRows span {display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--muted)}
        #takeRows button:disabled {opacity:1;color:var(--muted)}
        #takeStatus {overflow-wrap:anywhere}
        #takeStatus:empty {display:none}
        @media(max-width:1000px) {
          body.withTakes:not(.withDock) {--assistantWidth:240px}
          body.withTakes:not(.withDock) #aiRail {visibility:visible}
          body.withTakes:not(.withDock) #takeRail {bottom:calc(30px + var(--railBottom,116px))}
        }
        @media(max-width:1120px) {
          body:is(.takesInstalled,#earlierTakes) header button {padding-inline:4px}
          body:is(.takesInstalled,#earlierTakes) header #title {width:10vw;min-width:60px}
        }
      </style>
      <div class="takeHead"><strong>前の形</strong><button id="takeClose">閉じる</button></div>
      <div id="takeActions" hidden><button id="takeNow">今の曲</button><button id="takeBefore">前の形</button>
        <button id="takeRestore">この形に戻す</button><button id="takeBars">この小節だけ戻す</button></div>
      <div role="status" id="takeStatus"></div><div id="takeRows"></div>
      <div id="takeRecovery" hidden></div>`;
    document.body.append(rail);
    list = $("takeRows");
    controls = $("takeActions");
    status = $("takeStatus");
    bars = $("takeBars");
    list.onscroll = schedule;
    new ResizeObserver(schedule).observe(list);
    $("takeRestore").onclick = () => restore();
    bars.onclick = () => { if (range) restore([...range]); };
    $("takeBefore").onclick = () => { if (!showA) switchSide(true); paint(); };
    $("takeNow").onclick = () => { switchSide(false); paint(); };
    $("takeClose").onclick = close;
    toggle.onclick = () => {
      if (open()) return close();
      if (original !== null || alternate || listeningRange)
        return msg("聴き比べを終えてから「前の形」を開いてください");
      if (soundPicker.close(false) === false) return;
      rail.hidden = false;
      document.body.classList.add("withTakes");
      toggle.setAttribute("aria-expanded", "true");
      $("takeClose").focus({preventScroll:true});
      reset();
    };
    document.addEventListener("keydown", e => {
      if (!open() || e.key !== "Escape" || e.isComposing ||
          e.target.matches("input,textarea,select") || document.querySelector("dialog[open]:not(.docked)")) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }, true);
  }
  if (earlierTakesEnabled && typeof document !== "undefined")
    document.addEventListener("DOMContentLoaded", install);
  return {
    install, close, reset, changed, endPreview: session.end,
    get previous() { return session.selected?.text; },
    get active() { return !!session.selected; },
    range(value) {
      range = value;
      if (open()) bars.hidden = !range || typeof restoreBars !== "function";
    }
  };
})();

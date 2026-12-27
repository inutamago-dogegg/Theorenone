const soundPicker = (() => {
  const fold = value => value.normalize("NFKC").toLowerCase().trim();
  const windows = () => /^Win/i.test(navigator.platform);
  function library(storage, allowPlugins) {
    const items = new Map();
    function read(name) {
      try {
        const keys = JSON.parse(storage.getItem(name));
        if (Array.isArray(keys)) return keys.filter(k => typeof k === "string");
      } catch {}
      return [];
    }
    const stars = new Set(read("soundStars"));
    let recent = read("soundRecent");
    function save(name, keys) {
      try { storage.setItem(name, JSON.stringify([...keys])); } catch {}
    }
    return {
      items, stars,
      add(batch) {
        for (const row of batch) {
          if (!allowPlugins && row.kind === "vst3") continue;
          items.set(row.key, {...row, search: fold(row.name + "\n" + row.source)});
        }
      },
      toggle(key) {
        if (!stars.delete(key)) stars.add(key);
        save("soundStars", stars);
      },
      remember(key) {
        recent = [key, ...recent.filter(k => k !== key)].slice(0, 24);
        save("soundRecent", recent);
      },
      matches(query) {
        const q = fold(query), result = [], top = new Set([...stars, ...recent]);
        for (const key of top) {
          const row = items.get(key);
          if (row?.search.includes(q)) result.push(row);
        }
        for (const row of items.values())
          if (!top.has(row.key) && row.search.includes(q)) result.push(row);
        return result;
      }
    };
  }

  function audition(preview, target, refresh, adopted) {
    let session, pending, committing = false;
    const errors = new Map();
    const state = {
      errors,
      get active() { return pending; },
      get busy() { return committing; },
      get ready() { return !committing && pending?.status === "playing"; },
      cancel() {
        if (committing) return;
        const old = session;
        session = pending = null;
        old?.cancel();
        refresh();
      },
      async choose(row) {
        if (committing) return;
        const attempt = pending = {key:row.key, status:"loading"};
        errors.delete(row.key);
        const fail = reason => {
          attempt.status = "failed";
          errors.set(row.key, reason || "この音を鳴らせません");
        };
        try {
          if (row.problem) {
            session?.cancel();
            session = null;
            fail(row.problem);
          } else {
            if (!session) {
              const next = preview.begin({...target, onStatus(key, status) {
                if (session === next && pending?.key === key && pending.status === "loading") {
                  pending.status = status;
                  refresh();
                }
              }});
              session = next;
            }
            refresh();
            const result = await session.select(row.key);
            if (pending !== attempt || result.key !== row.key) return;
            if (result.status === "failed") fail(result.reason);
            else if (result.status === "stale") return state.cancel();
            else attempt.status = result.status;
          }
        } catch (error) {
          if (pending !== attempt) return;
          fail(error.message);
        }
        refresh();
      },
      async accept() {
        if (!state.ready) return;
        committing = true;
        refresh();
        const key = pending.key;
        try {
          await session.commit();
          session = pending = null;
          adopted(key);
        } catch (error) {
          pending.status = "failed";
          errors.set(key, error.message || "音を変更できません");
        } finally {
          committing = false;
          refresh();
        }
      }
    };
    return state;
  }
  const available = () => typeof soundCatalog !== "undefined" && typeof soundPreview !== "undefined";
  let view;
  function close(restoreFocus = true) {
    if (!view || view.player.busy) return;
    const old = view;
    view = null;
    old.player.cancel();
    old.observer.disconnect();
    window.removeEventListener("keydown", old.keys, true);
    old.root.hidden = true;
    old.root.replaceChildren();
    if (restoreFocus) $("openSoundList")?.focus({preventScroll:true});
  }
  function sync() {
    if (!view || view.player.busy) return;
    if (showA || !available()) return close();
    if (view.track !== tr || view.place !== p) open(false);
  }
  function attach() {
    const button = document.createElement("button");
    button.id = "openSoundList";
    button.textContent = "楽器";
    button.setAttribute("aria-controls", "soundPicker");
    button.disabled = showA;
    button.onclick = () => open(true);
    $("voice").parentElement.replaceWith(button);
    $("testTone").remove();
    $("quickVoice").remove();
    $("sound").textContent = "詳しい設定";
  }
  function hidePlugins() {
    for (const id of ["probe","editorVst","freeze","resumeInstrument","loadControls","vstPoints",
      "vstStatus","vstPorts","addInsert","enableInserts","enableChoice"])
      $(id).hidden = true;
    $("plugins").parentElement.hidden = true;
    $("preset").closest("details").hidden = true;
  }

  function open(focus) {
    if (view?.player.busy) return;
    if (view) {
      focus ||= view.root.contains(document.activeElement);
      close(false);
    }
    if ($("refLane").classList.contains("expanded")) referencePanel(false);
    stopVoiceSample();
    const root = $("soundPicker"), lib = library(localStorage, windows());
    root.innerHTML = `
      <div><strong>楽器</strong><button id="soundDetails">詳しい設定</button><button id="soundClose">閉じる</button></div>
      <strong id="soundNow"></strong>
      <input id="soundQuery" aria-label="名前で探す" placeholder="音や音源の名前で探す" title="↑↓で試聴、Alt+Enterで星、Enterで決定">
      <div id="soundResults"></div>
      <div><button id="soundAccept">この音にする</button><button id="soundUndo">元に戻す</button></div>`;
    root.hidden = false;
    const query = $("soundQuery"), results = $("soundResults"), now = $("soundNow");
    const accept = $("soundAccept"), undo = $("soundUndo");
    const current = name => now.textContent = "今の音　" + name;
    const font = tr.vst?.plugin?.match(/^sf2:(\d+):(\d+)$/);
    current(font ? "SoundFont " + font[1] + "/" + font[2] : tr.vst?.plugin ?? voices[tr.voice]);
    if (font) {
      const id = tr.vst.state;
      soundBanks().then(banks => {
        const sound = banks.find(bank => bank.id === id)?.presets.find(
          item => item.bank === +font[1] && item.program === +font[2]);
        if (sound && view === instance && !instance.adopted) current(sound.name);
      }).catch(() => {});
    }
    let rows = [], limit = 48, done = false, frame, cursor;
    const player = audition(soundPreview, {track:tr, clip:c}, paint, key => {
      lib.remember(key);
      current(lib.items.get(key).name);
      instance.track = tr;
      instance.place = p;
      instance.adopted = true;
      filter();
    });
    const observer = new MutationObserver(() => {
      if ($("refLane").classList.contains("expanded") || $("aiRail").classList.contains("reviewWide")) close();
    });
    for (const el of [$("refLane"), $("aiRail")]) observer.observe(el, {attributes:true, attributeFilter:["class"]});
    const instance = view = {root, track:tr, place:p, player, observer, keys};
    window.addEventListener("keydown", keys, true);
    $("soundClose").onclick = () => close();
    $("soundDetails").onclick = soundPanel;
    accept.onclick = () => { query.focus(); player.accept(); };
    undo.onclick = () => { player.cancel(); query.focus(); };
    if (focus) query.focus({preventScroll:true});

    function paint() {
      if (view !== instance) return;
      accept.disabled = !player.ready;
      undo.disabled = !player.active || player.busy;
      $("soundDetails").disabled = $("soundClose").disabled = player.busy;
      for (const line of results.querySelectorAll(".soundRow")) {
        const row = lib.items.get(line.dataset.key);
        const active = player.active?.key === row.key;
        line.classList.toggle("trying", active);
        line.querySelector("small").textContent = row.problem || player.errors.get(row.key) ||
          (active ? (player.ready ? "試聴中" : "読み込み中") : "");
      }
    }
    function render() {
      const held = document.activeElement, pos = results.scrollTop;
      const fragment = document.createDocumentFragment();
      let restore;
      for (const row of rows.slice(0, limit)) {
        const line = document.createElement("div");
        line.className = "soundRow";
        line.dataset.key = row.key;
        line.innerHTML = '<button></button><button><span></span><small></small></button>';
        const [star, play] = line.children;
        star.textContent = lib.stars.has(row.key) ? "★" : "☆";
        star.setAttribute("aria-pressed", String(lib.stars.has(row.key)));
        star.setAttribute("aria-label", row.name + "の星");
        star.onclick = () => { lib.toggle(row.key); filter(); };
        play.firstChild.textContent = row.name + "　" + row.source;
        play.onclick = () => choose(row);
        if (held?.closest(".soundRow")?.dataset.key === row.key)
          restore = held === held.parentElement.firstChild ? star : play;
        fragment.append(line);
      }
      if (rows.length > limit) {
        const more = document.createElement("button");
        more.textContent = "続きを表示";
        more.onclick = () => { limit += 48; render(); results.children[limit-48].lastChild.focus(); };
        fragment.append(more);
      } else if (!rows.length) {
        fragment.append(done ? "音が見つかりません" : "音を探しています");
        if (query.value) {
          const clear = document.createElement("button");
          clear.textContent = "探す文字を消す";
          clear.onclick = () => { query.value = ""; query.focus(); filter(); };
          fragment.append(clear);
        }
      }
      results.replaceChildren(fragment);
      results.scrollTop = pos;
      if (restore) restore.focus({preventScroll:true});
      else if (held && !held.isConnected) query.focus({preventScroll:true});
      paint();
    }
    function filter() {
      cancelAnimationFrame(frame);
      frame = null;
      if (view !== instance) return;
      rows = lib.matches(query.value);
      render();
    }
    function schedule() { frame ??= requestAnimationFrame(filter); }
    query.oninput = () => { limit = 48; results.scrollTop = 0; schedule(); };
    function choose(row) {
      cursor = row.key;
      player.choose(row);
    }
    function keys(e) {
      const inside = root.contains(e.target);
      if (!inside && (e.key !== "Escape" || document.querySelector("dialog[open]:not(.docked)") ||
          e.target.matches?.("input,textarea,select,[contenteditable]"))) return;
      if (inside) e.stopImmediatePropagation();
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (player.active) { player.cancel(); cursor = null; }
        else close();
      } else if (e.key === "Enter" && (e.target === query || e.target.matches(".soundRow button:last-child"))) {
        e.preventDefault();
        if (e.altKey && cursor && player.active) { lib.toggle(cursor); filter(); }
        else if (!e.altKey) player.accept();
      } else if (["ArrowDown","ArrowUp"].includes(e.key)) {
        e.preventDefault();
        if (frame != null) filter();
        if (!rows.length) return;
        const index = rows.findIndex(row => row.key === cursor);
        const i = Math.max(0, Math.min(rows.length-1, index + (e.key === "ArrowDown" ? 1 : -1)));
        if (i >= limit) { limit = i + 48; render(); }
        choose(rows[i]);
        const line = results.children[i];
        if (e.target !== query) line.lastChild.focus({preventScroll:true});
        line.scrollIntoView({block:"nearest"});
      }
    }
    filter();
    const batches = [];
    let reading = true, draining = false;
    function drain() {
      if (view !== instance) return;
      draining = true;
      const start = performance.now();
      while (batches.length && performance.now() - start < 6) {
        const batch = batches[0];
        lib.add(batch.rows.slice(batch.offset, batch.offset + 512));
        batch.offset += 512;
        if (batch.offset >= batch.rows.length) batches.shift();
      }
      done = !reading && !batches.length;
      schedule();
      if (batches.length) requestAnimationFrame(drain);
      else draining = false;
    }
    soundCatalog.list(rows => {
      if (view !== instance) return;
      batches.push({rows, offset:0});
      if (!draining) {
        draining = true;
        requestAnimationFrame(drain);
      }
    }).finally(() => {
      reading = false;
      if (!draining) drain();
    });
  }
  return {library, audition, windows, available, attach, sync, close, hidePlugins};
})();
if (typeof module !== "undefined") module.exports = soundPicker;

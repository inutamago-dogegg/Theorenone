const soundPicker = (() => {
  const fold = value => value.normalize("NFKC").toLowerCase().trim();
  // 音の名前は英語が多いので、日本語でも探せるようにする。
  const words = {"ピアノ":["piano","keys"],"鍵盤":["keys","piano","organ"],"キー":["keys"],
    "オルガン":["organ"],"サイン":["sine"],"正弦波":["sine"],"パッド":["pad"],"ベース":["bass"],
    "ストリングス":["strings"],"弦":["strings","violin","cello"],"バイオリン":["violin"],"チェロ":["cello"],
    "ブラス":["brass"],"金管":["brass","trumpet","horn"],"トランペット":["trumpet"],"サックス":["sax"],
    "フルート":["flute"],"笛":["flute","shakuhachi","whistle"],"ギター":["guitar"],"ベル":["bell"],"鐘":["bell"],
    "琴":["koto"],"箏":["koto"],"尺八":["shakuhachi"],"太鼓":["taiko","drum"],"ドラム":["drum"],
    "シンセ":["synth"],"リード":["lead"],"声":["voice","choir"],"合唱":["choir"]};
  const windows = () => /^Win/i.test(navigator.platform);
  function library(storage, allowPlugins) {
    const items = new Map();
    const stars = new Set(storage.read("soundStars"));
    // Keep the next arrow key adjacent to the sound just heard.
    const order = storage.read("soundRecent");
    return {
      items, stars, recent:new Set(order),
      add(batch) {
        for (const row of batch) {
          if (!allowPlugins && row.kind === "vst3") continue;
          items.set(row.key, {...row, search: fold([row.name, row.source, row.english].join("\n"))});
        }
      },
      toggle(key) {
        const base = storage.read("soundStars"), next = new Set(base);
        if (stars.has(key)) next.delete(key);
        else next.add(key);
        if (!storage.save("soundStars", [...next], base)) return;
        stars.clear();
        for (const id of storage.read("soundStars")) stars.add(id);
      },
      remember(key) {
        const recent = storage.read("soundRecent");
        storage.save("soundRecent", [key, ...recent.filter(k => k !== key)], recent);
      },
      matches(query) {
        const q = fold(query), terms = [q, ...(words[q] ?? [])], result = [], top = new Set([...stars, ...order]);
        for (const key of top) {
          const row = items.get(key);
          if (row && terms.some(term => row.search.includes(term))) result.push(row);
        }
        for (const row of items.values())
          if (!top.has(row.key) && terms.some(term => row.search.includes(term))) result.push(row);
        // 名前か種類がぴったり合う録音の音を、文字を含むだけの音より前に出す。
        const near = row => !top.has(row.key) && row.voice >= 13 && [row.name, row.source].some(x => fold(x) === q) ? 1 : 0;
        return result.sort((a, b) => (top.has(b.key) - top.has(a.key)) || near(b) - near(a));
      }
    };
  }

  function selectionTarget(writeVoice) {
    let grouped = false;
    return {
      track:tr, clip:p,
      current() { return soundCatalog.current(this.track); },
      get immediate() { return !this.track.performance?.length && !this.track.regions?.length; },
      write(next) {
        const changed = next !== src;
        const ok = writeVoice(next, grouped && this.immediate);
        grouped = ok && this.immediate && (changed || grouped);
        return ok;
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
        const attempt = pending = {row, key:row.key, status:"loading"};
        errors.delete(row.key);
        const fail = reason => {
          attempt.status = "failed";
          errors.set(row.key, reason || "この音を鳴らせません。別の音を選ぶか、元に戻してください");
        };
        try {
          if (row.problem) {
            session?.cancel();
            session = null;
            fail(row.problem);
          } else {
            if (!session) {
              const next = preview.begin({...target, write:target.write?.bind(target), onStatus(key, status) {
                if (session !== next || pending?.key !== key || committing) return;
                if (status === "cancelled") return state.cancel();
                pending.status = status;
                if (status === "failed") errors.set(key, "この音を鳴らせません。別の音を選ぶか、元に戻してください");
                refresh();
              }});
              session = next;
            }
            refresh();
            const result = await session.select(row.key);
            if (pending !== attempt || result.key !== row.key) return;
            if (result.status === "failed") fail(result.reason);
            else if (result.status === "stale") return state.cancel();
            else {
              attempt.status = result.status;
              if (target.immediate && state.ready) return state.accept();
            }
          }
        } catch (error) {
          if (pending !== attempt) return;
          fail(error.message);
        }
        refresh();
      },
      finish(current) {
        if (state.ready && pending.key !== current) return state.accept();
        state.cancel();
      },
      async accept() {
        if (!state.ready) return;
        if (target.current?.() === pending.key) return state.cancel();
        committing = true;
        refresh();
        const key = pending.key;
        try {
          if (await session.commit() === false)
            throw Error("音を変更できませんでした。もう一度選んでください");
          session = pending = null;
          adopted(key);
        } catch (error) {
          session?.cancel();
          session = null;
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
  function close(restoreFocus = true, keepChoice = false) {
    if (!view) return;
    if (view.player.busy) return false;
    const old = view;
    view = null;
    if (keepChoice && !old.target.immediate) old.player.finish(old.target.current());
    else if (!keepChoice || old.player.active?.status !== "loading") old.player.cancel();
    $("listening").syncPads?.();
    old.observer.disconnect();
    window.removeEventListener("keydown", old.keys, true);
    old.root.hidden = true;
    document.body.classList.remove("pickerVisible");
    old.root.replaceChildren();
    if (restoreFocus && $("openSoundList")) followPressed($("openSoundList"));
  }
  function sync() {
    if (!view || view.player.busy) return;
    if (showA || !available()) return close();
    if (view.track !== tr || view.place !== p) open(false, view.auto, true);
  }
  function voice() {
    const row = view?.player.active?.row;
    if (row?.kind === "built-in" && view.player.active.status !== "failed")
      return row.voice ?? voices.indexOf(row.name);
    return tr.voice;
  }
  function blocked() {
    const active = view?.player.active;
    if (!active || (active.row.kind === "built-in" && active.status !== "failed" && !view.player.busy)) return false;
    msg(view.player.ready ? "「この音にする」を押すと弾けます" : "音を選び直すか、元に戻してください");
    return true;
  }
  function tryingBuiltin() {
    const active = view?.player.active;
    return active?.row.kind === "built-in" && active.status !== "failed";
  }
  function inputCallback() {
    const {lib, player} = view, key = player.active.key;
    return () => lib.remember(key);
  }
  function cancelInput() { view?.player.cancel(); }
  function attach() {
    const button = $("openSoundList");
    button.disabled = showA && !takeRail.active;
    button.onclick = () => open(true);
  }
  function hidePlugins() {
    for (const id of ["probe","editorVst","freeze","resumeInstrument","loadControls","vstPoints",
      "vstStatus","vstPorts","addInsert","enableInserts","enableChoice"])
      $(id).hidden = true;
    $("plugins").parentElement.hidden = true;
    $("preset").closest("details").hidden = true;
  }

  // auto は「＋ トラック」で開いた一覧。ほかの所を押したら閉じる。
  // again は曲が変わって開き直す時。探していた文字、位置、選んでいた行を引き継ぐ。
  function open(focus, auto = false, again = false) {
    if (view?.player.busy) return;
    let held, was;
    if (view) {
      const at = document.activeElement, box = $("soundResults");
      if (view.root.contains(at)) {
        held = at.closest(".soundRow")?.dataset.key;
        focus ||= at.id === "soundQuery" || !held;
      }
      if (again) was = {text:$("soundQuery").value, top:box.scrollTop, count:box.querySelectorAll(".soundRow").length};
      close(false);
    }
    takeRail.close();
    stopVoiceSample();
    const root = $("soundPicker"), lib = library(personalRecords, windows());
    root.innerHTML = `
      <div><strong>楽器</strong><button id="soundDetails">音源・素材を開く</button><button id="soundClose">閉じる</button></div>
      <div><strong id="soundNow"></strong><span id="sampleOption"></span></div>
      <input id="soundQuery" aria-label="名前で探す" placeholder="楽器名・種類・音源で探す" title="↑↓で試聴、Alt+Enterで星、Enterで決定">
      <div id="soundKinds" role="group" aria-label="種類"></div>
      <div id="soundResults"></div>
      <div><button id="soundAccept">この音にする</button><button id="soundUndo">元に戻す</button></div>`;
    root.hidden = false;
    document.body.classList.add("pickerVisible");
    const query = $("soundQuery"), results = $("soundResults"), now = $("soundNow");
    const accept = $("soundAccept"), undo = $("soundUndo");
    const current = name => now.textContent = "今の音　" + name;
    const font = tr.vst?.plugin?.match(/^sf2:(\d+):(\d+)$/);
    current(font ? "SoundFont " + font[1] + "/" + font[2] : tr.vst?.plugin ?? voiceLabel(tr.voice));
    let rows = [], limit = voices.length + 48, done = false, frame, cursor, marked, leaving = false;
    // Enterで決めたら、そのまま鍵盤で弾けるように入力欄から離れる。
    function leave() {
      leaving = false;
      if (root.contains(document.activeElement)) document.activeElement.blur();
    }
    const target = selectionTarget($("listening").writeVoice);
    const player = audition(soundPreview, target, paint, key => {
      lib.remember(key);
      instance.track = target.track = tr;
      instance.place = target.clip = p;
      marked = cursor = key;
      filter();
      if (leaving) leave();
    });
    // 参考の欄が後から開いた時だけ譲る。初めから開いていれば、鳴らしても止めても一覧は残る。
    let besideReference = $("refLane").classList.contains("expanded");
    const observer = new MutationObserver(() => {
      const expanded = $("refLane").classList.contains("expanded");
      if (expanded && !besideReference || $("aiRail").classList.contains("reviewWide")) return close();
      besideReference = expanded;
    });
    for (const el of [$("refLane"), $("aiRail")]) observer.observe(el, {attributes:true, attributeFilter:["class"]});
    const instance = view = {auto, root, target, track:tr, place:p, player, observer, keys, lib};
    const toggle = voiceSampleToggle($("sampleOption"));
    toggle.addEventListener("change", () => player.cancel());
    window.addEventListener("keydown", keys, true);
    $("soundClose").onclick = () => close(true, true);
    $("soundDetails").onclick = soundPanel;
    accept.onclick = () => player.accept();
    undo.onclick = () => { player.cancel(); cursor = marked; filter(); query.focus(); };
    if (was) { query.value = was.text; limit = Math.max(limit, was.count); }
    if (focus) query.focus({preventScroll:true});

    function paint() {
      if (view !== instance) return;
      $("listening").syncPads?.();
      accept.hidden = target.immediate;
      accept.disabled = !player.ready;
      undo.disabled = !player.active || player.busy;
      $("soundDetails").disabled = $("soundClose").disabled = player.busy;
      for (const line of results.querySelectorAll(".soundRow")) {
        const row = lib.items.get(line.dataset.key);
        const active = player.active?.key === row.key;
        line.classList.toggle("trying", active);
        line.querySelector("small").textContent = row.problem || player.errors.get(row.key) ||
          (active ? (player.ready ? (target.silent ? "選択中" : "試聴中") : "読み込み中") : "");
      }
    }
    function render() {
      const held = document.activeElement, pos = results.scrollTop;
      const fragment = document.createDocumentFragment();
      let restore, previousGroup;
      for (const row of rows.slice(0, limit)) {
        const line = document.createElement("div");
        line.className = "soundRow";
        line.dataset.key = row.key;
        if (row.key === marked) line.setAttribute("aria-current", "true");
        line.innerHTML = '<button></button><button><span></span><small></small></button>';
        const [star, play] = line.children;
        star.textContent = lib.stars.has(row.key) ? "★" : "☆";
        star.setAttribute("aria-pressed", String(lib.stars.has(row.key)));
        star.setAttribute("aria-label", row.name + (lib.stars.has(row.key) ? "の星を外す" : "に星を付ける"));
        star.onclick = () => { lib.toggle(row.key); filter(); };
        play.onclick = () => choose(row);
        if (held?.closest(".soundRow")?.dataset.key === row.key)
          restore = held === held.parentElement.firstChild ? star : play;
        const group = lib.stars.has(row.key) ? "★" : lib.recent.has(row.key) ? "最近使った音" :
          row.kind === "built-in" ? (row.voice >= 13 ? row.source : "内蔵シンセ") : "";
        if (group && group !== previousGroup) {
          const heading = document.createElement("strong");
          heading.textContent = group;
          fragment.append(heading);
        }
        previousGroup = group;
        play.firstChild.textContent = row.name + (group === row.source || group === "内蔵シンセ" ? "" : "　" + row.source);
        fragment.append(line);
      }
      if (rows.length > limit) {
        const more = document.createElement("button");
        more.textContent = "続きを表示";
        more.onclick = () => { limit += 48; render(); results.querySelectorAll(".soundRow")[limit-48].lastChild.focus(); };
        fragment.append(more);
      } else if (!rows.length) {
        fragment.append(done ? "音が見つかりません" : "音を探しています");
        if (query.value) {
          const clear = document.createElement("button");
          clear.textContent = "検索の文字を消す";
          clear.onclick = () => { query.value = ""; query.focus(); filter(); };
          fragment.append(clear);
        }
      }
      const heads = [...fragment.querySelectorAll("strong")];
      results.replaceChildren(fragment);
      // 下の方にあるドラムやベースへ、送らずに飛ぶ。
      $("soundKinds").replaceChildren(...(heads.length > 1 ? heads : []).map(head => {
        const jump = document.createElement("button");
        jump.textContent = head.textContent;
        jump.onclick = () => results.scrollTop += head.getBoundingClientRect().top - results.getBoundingClientRect().top;
        return jump;
      }));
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
      marked = soundCatalog.current(tr) ?? marked;
      if (lib.items.has(marked)) current(lib.items.get(marked).name);
      cursor ??= marked;
      const index = rows.findIndex(row => row.key === cursor);
      limit = Math.max(limit, index + 1);
      render();
      if (index >= 0) results.querySelectorAll(".soundRow")[index].scrollIntoView({block:"nearest"});
    }
    function schedule() { frame ??= requestAnimationFrame(filter); }
    query.oninput = () => { limit = voices.length + 48; results.scrollTop = 0; schedule(); };
    function choose(row) {
      if (player.busy) return;
      if (row.kind === "built-in") checkRecordedSounds([row]);
      cursor = row.key;
      if (!target.immediate) leaving = false;
      target.silent = !toggle.checked;
      target.track = tr;
      target.clip = p;
      player.choose(row);
    }
    function keys(e) {
      const inside = root.contains(e.target);
      if (!inside && (e.key !== "Escape" || document.querySelector("dialog[open]:not(.docked)") ||
          e.target.matches?.("input,textarea,select,[contenteditable]"))) return;
      if (inside && e.target !== query && (primaryModifier(e) || e.metaKey || /^(Key[A-Z]|Semicolon|Quote)$/.test(e.code))) return;
      if (e.target === query && !query.value && primaryModifier(e) && ["undo","redo"].includes(shortcutTarget(e,"open"))) {
        e.preventDefault();
        $(shortcutTarget(e,"open")).click();
        return;
      }
      if (inside) e.stopImmediatePropagation();
      // 音をマウスで選んだ後のSpaceは、その音のまま曲を鳴らす。
      if (inside && spacePlays(e)) {
        e.preventDefault();
        if (!e.repeat) $("play").click();
        return;
      }
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (player.active) { player.cancel(); cursor = marked; filter(); }
        else close();
      } else if (e.key === "Enter" && (e.target === query || e.target.matches(".soundRow button:last-child"))) {
        e.preventDefault();
        if (e.altKey && cursor && player.active) { lib.toggle(cursor); filter(); }
        else if (!e.altKey) {
          if (frame != null) filter();
          leaving = true;
          if (player.active) {
            if (player.ready) player.accept();
          } else if (rows.length && !rows.some(row => row.key === cursor)) choose(rows[0]);
          else leave();
        }
      } else if (["ArrowDown","ArrowUp"].includes(e.key)) {
        e.preventDefault();
        if (frame != null) filter();
        if (!rows.length) return;
        const index = rows.findIndex(row => row.key === cursor);
        const i = Math.max(0, Math.min(rows.length-1, index + (e.key === "ArrowDown" ? 1 : -1)));
        if (i >= limit) { limit = i + 48; render(); }
        leaving = false;
        choose(rows[i]);
        const line = results.querySelectorAll(".soundRow")[i];
        if (e.target !== query || !query.value) line.lastChild.focus({preventScroll:true});
        line.scrollIntoView({block:"nearest"});
      }
    }
    filter();
    const resume = () => {
      if (was) results.scrollTop = was.top;
      if (held && !root.contains(document.activeElement))
        [...results.querySelectorAll(".soundRow")].find(el => el.dataset.key === held)?.lastChild.focus({preventScroll:true});
    };
    resume();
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
      if (!lib.items.size) {
        lib.add(rows);
        filter();
        resume();
        return;
      }
      batches.push({rows, offset:0});
      if (!draining) {
        draining = true;
        requestAnimationFrame(drain);
      }
    }).catch(() => {}).finally(() => {
      reading = false;
      if (!draining) drain();
    });
  }
  if (typeof document !== "undefined") document.addEventListener("click", e => {
    if (view?.auto && e.isTrusted && !e.target.closest("#soundPicker,#listening,#newtrack")) close(false, true);
  });
  // 「AI編集」「参考」を押したら、選んだ音のまま場所を譲る。
  if (typeof document !== "undefined") document.addEventListener("click", e => {
    if (view && document.body.classList.contains("sideRail") && e.target.closest?.("#control,#railTabs")) close(false, true);
  }, true);
  return {voice, blocked, tryingBuiltin, inputCallback, cancelInput, library, selectionTarget, audition, windows, available, open, attach, sync, close, hidePlugins};
})();
if (typeof module !== "undefined") module.exports = soundPicker;

const FinishTools = (() => {
  // While comparing, B stays editable.
  const locked = () => showA;
  let drag, hintSong;

  function bounds(song, place, band, left, width) {
    if (band) {
      const start = parseFloat(band.style.left) - left;
      const at = x => Math.round(x * song.bar / width);
      const a = at(start), b = Math.min(song.plan.end, at(start + parseFloat(band.style.width)));
      if (a >= 0 && b > a) return [a, b];
    }
    return [place.start, place.stop];
  }

  function exportClock(song, rate) {
    const {grid, plan} = song, tm = timeline(plan);
    const frame = tick => Math.floor(tm.seconds(tick) * rate + 1e-6);
    const last = Math.floor(grid.number(plan.end - 1));
    function barFrame(bar, end) {
      if (!Number.isInteger(bar) || bar < 1 || bar > last) return null;
      return frame(Math.min(plan.end, grid.at(bar + Number(end))));
    }
    function frameBar(value, end) {
      if (!Number.isInteger(value) || value < 0 || value > frame(plan.end)) return null;
      const tick = Math.round(tm.tick(value / rate));
      const bar = Math.floor(grid.number(tick)) - Number(end);
      return barFrame(bar, end) === value ? bar : null;
    }
    return {frame, barFrame, frameBar, last};
  }

  function hint() {
    if (drag && drag.song !== model) drag.cancel();
    // 打楽器は、下の鍵盤に名前とキーが出ている。重ねると、置くマスが隠れる。
    if (drumTrack(tr)) { hintSong = null; return $("emptyGridHint")?.remove(); }
    if (hintSong === model) return;
    hintSong = model;
    $("emptyGridHint")?.remove();
    if (model.tracks.some(t => t.performance?.length || t.regions?.length ||
        t.clips.some(c => c.notes.length))) return;
    const box = document.createElement("small");
    box.id = "emptyGridHint";
    box.textContent = "左の鍵盤か、パソコンのA、W、Sを押すと鳴ります。「鳴らした音を入れる」を選んでいる間は、そのまま入ります";
    box.style.cssText = "position:absolute;top:36px;left:64px;right:16px;max-width:34em;padding:6px;pointer-events:none;z-index:3;background:var(--panel)";
    $("rollDesk").style.position = "relative";
    $("rollDesk").append(box);
  }

  function clear(lines, tracks, key) {
    for (const t of tracks) if (t[key])
      patch(lines, t.mix, ["mix", t.gain, t.pan, key === "mute" ? 0 : t.mute,
        key === "solo" ? 0 : t.solo].join(" "));
  }
  function actions(list) {
    for (const [key, name] of [["solo","ソロ"],["mute","ミュート"]])
      if (model.tracks.some(t => t[key])) list.push({
        id: "focus.clear" + key, title: name + "を全部外す", disabled: locked(),
        run: () => !locked() && edit(lines => clear(lines, model.tracks, key)),
      });
  }
  function resets(panel) {
    bind(panel.querySelector("input"), panel.querySelector("output"), -1, "song_volume");
    const items = [];
    actions(items);
    for (const item of items) {
      const button = document.createElement("button");
      button.textContent = item.title;
      button.disabled = item.disabled;
      button.onclick = item.run;
      panel.append(button);
    }
  }

  function preview(song, i, key, value) {
    const plan = song.plan;
    if (typeof key === "number") {
      const bus = song.buses.get(key);
      const gain = bus?.mute ? 0 : value * (bus?.gain ?? 100) / 10000;
      return { ...plan, channels: plan.channels.map(c => c.track !== i ? c :
        { ...c, aux: c.aux.map(s => s.bus === key ? { ...s, amount:value, gain } : s) }) };
    }
    const adjust = n => n.track === i ? { ...n, [key]: value / 100 } : n;
    const instruments = plan.instruments.slice();
    const v = instruments[i], t = song.tracks[i];
    if (v && !t.mute && (t.solo || !song.tracks.some(x => x.solo)))
      instruments[i] = { ...v, [key === "gain" ? "mainGain" : "mainPan"]: value / 100 };
    return { ...plan, instruments, notes:plan.notes.map(adjust), regions:plan.regions.map(adjust) };
  }

  function move(value, dx, width, min, max, fine) {
    return Math.max(min, Math.min(max, value + dx * (max - min) /
      Math.max(1, width - 14) / (fine ? 10 : 1)));
  }

  function bind(slider, output, i, key) {
    const song = model, t = song.tracks[i];
    const send = typeof key === "number" && t.aux.find(s => s.bus === key);
    const master = i === -1;
    const initial = master ? song.plan.song_volume ?? 100 : send ? send.amount : t[key];
    const native = master && { start:slider.onpointerdown, input:slider.oninput,
      commit:slider.onchange, cancel:slider.onpointercancel };
    // A pan line replaces the fixed value, so moving it here would change nothing.
    const lined = key === "pan" && (t.combined ?? t.automation ?? []).some(p => p.lane === 5);
    slider.disabled = locked() || lined;
    if (key === "pan") {
      slider.parentElement.querySelector(".panLined")?.remove();
      if (lined) {
        const note = document.createElement("small");
        note.className = "panLined";
        note.textContent = "線に沿って値が変わります";
        output.after(note);
        output.disabled = true;
      }
    }
    slider.title = "Shiftで細かく調整" + (send ? "" : "、ダブルクリックかBackspaceで初期値に戻す");
    function show(value) {
      output.value = slider.value = value;
      paintFader(slider);
    }
    show(initial);
    function commit(value) {
      if (master && model === song && !locked()) {
        show(value);
        native.start();
        return native.commit();
      }
      if (model !== song || locked() || value === initial) return show(initial);
      if (!send) return mix(t, { [key]: value });
      const lines = song.lines.slice();
      patch(lines, send.row, "aux " + key + " " + value);
      if (update(lines.join("\n"), true, true)) liveEffects.adopt(song.plan);
      else show(initial);
    }
    if (!master) {
      slider.oninput = () => show(+slider.value);
      slider.onchange = () => commit(+slider.value);
    }
    if (!send) {
      const reset = () => commit(master ? 100 : key === "gain" ? 80 : 0);
      slider.ondblclick = reset;
      const keydown = slider.onkeydown;
      slider.onkeydown = e => {
        if (e.key === "Backspace") { e.preventDefault(); reset(); }
        else keydown?.(e);
      };
    }
    slider.onpointerdown = e => {
      if (e.button || locked() || model !== song) return;
      e.preventDefault();
      drag?.cancel();
      if (master) native.start();
      slider.focus({preventScroll:true});
      const id = e.pointerId, width = slider.getBoundingClientRect().width;
      slider.setPointerCapture(id);
      let x = e.clientX, value = initial, pending, busy = false, live = false;
      const valid = () => drag === session && song === model && !locked() && slider.isConnected;
      const session = drag = { song, cancel: () => finish(false) };
      async function listen() {
        if (busy || !valid() || !playing || alternate || listeningRange) return;
        busy = true;
        try {
          while (pending != null && valid() && playing) {
            const next = pending;
            pending = null;
            const sound = preview(song, i, key, next);
            const input = await liveEffects.prepare(sound);
            if (!valid() || !playing || alternate || listeningRange) break;
            live = true;
            liveEffects.audition(sound, input, null, valid, failed);
          }
        } catch { failed(); }
        finally { busy = false; }
      }
      function failed() {
        if (valid()) { finish(false); msg("音を切り替えられません。もう一度選んでください"); }
      }
      function finish(save) {
        if (drag !== session) return;
        const apply = save && valid();
        drag = null;
        window.removeEventListener("blur", session.cancel);
        window.removeEventListener("keydown", escape, true);
        slider.onpointermove = slider.onpointerup = slider.onlostpointercapture = slider.onpointercancel = null;
        if (slider.hasPointerCapture(id)) slider.releasePointerCapture(id);
        if (live) liveEffects.audition(null);
        if (master && (!apply || Math.round(value) === initial)) native.cancel();
        else if (apply) commit(Math.round(value));
        else show(initial);
      }
      function escape(event) {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        finish(false);
      }
      window.addEventListener("blur", session.cancel);
      window.addEventListener("keydown", escape, true);
      slider.onpointercancel = slider.onlostpointercapture = event => {
        if (event.pointerId === id) finish(false);
      };
      slider.onpointermove = event => {
        if (event.pointerId !== id) return;
        if (!valid()) return finish(false);
        const rect = slider.getBoundingClientRect();
        value = event.shiftKey ? move(value, event.clientX - x, width, +slider.min, +slider.max, true)
          : move(+slider.min, event.clientX - rect.left - 7, width, +slider.min, +slider.max, false);
        x = event.clientX;
        if (Math.round(value) === +slider.value) return;
        show(Math.round(value));
        if (master) return native.input();
        pending = +slider.value;
        listen();
      };
      slider.onpointerup = event => { if (event.pointerId === id) finish(true); };
    };
  }

  function sends(strip, i) {
    for (const {bus} of model.tracks[i].aux ?? []) {
      const label = document.createElement("small"), row = document.createElement("p");
      label.textContent = "バス" + bus + "へのセンド量（%）";
      row.innerHTML = '<input type="range" min="0" max="100"><output></output>';
      row.firstChild.setAttribute("aria-label", label.textContent);
      strip.append(label, row);
      bind(row.firstChild, row.lastChild, i, bus);
    }
    for (const slider of strip.querySelectorAll("input")) {
      const row = slider.parentElement;
      row.style.cssText = "display:flex;align-items:center;gap:4px;white-space:nowrap";
      slider.style.flex = "1 1 95px";
      slider.nextSibling.style.cssText = "min-width:3ch;text-align:right";
    }
  }
  function cutLine(points, end, tm) {
    const result = [];
    for (const lane of new Set(points.map(p => p.lane))) {
      const line = points.filter(p => p.lane === lane).sort((a,b) => a.tick - b.tick);
      const next = line.find(p => p.tick >= end);
      const before = line.filter(p => p.tick < end);
      result.push(...before);
      if (!next) continue;
      const last = before.at(-1);
      if (!last || next.tick === end) {
        result.push({ ...next, tick:end });
      } else if (last.curve !== 1) {
        const start = tm.seconds(last.tick);
        const duration = tm.seconds(next.tick) - start;
        const sample = tick => volumeBetween(last, next, (tm.seconds(tick) - start) / duration);
        // Cropping a nonlinear segment changes its shape. Keep the original
        // values at intermediate ticks, with at most 64 extra points per lane.
        if (last.curve >= 2 && last.curve <= 6 && points.length < 9500) {
          result[result.length - 1] = { ...last, curve:0 };
          const step = Math.ceil((end - last.tick) / 64);
          for (let tick = last.tick + step; tick < end; tick += step)
            result.push({ lane, tick, value:sample(tick), curve:0 });
        }
        result.push({ lane, tick:end, value:sample(end), curve:1 });
      }
    }
    return result;
  }

  async function cut(plan, tm, frame, rate) {
    // An exact tick boundary is displayed as its floored frame number.
    const end = Math.ceil(tm.tick(frame / rate) - 1e-7);
    const regions = [];
    const sample = t => Math.floor(tm.seconds(t) * 44100 + 1e-6);
    for (const r of plan.regions) {
      const length = Math.floor(frame * 44100 / rate) - sample(r.start);
      if (length <= 0 || r.start >= end) continue;
      if (length >= Math.round(r.length * (r.stretch ?? 100) / 100)) {
        regions.push(r);
      } else if ((r.stretch ?? 100) !== 100 || r.shift || r.fade_out) {
        // Warp and fade against the original endpoints before cutting the PCM.
        const baked = await renderFx({
          bpm:plan.bpm, beats:plan.beats, tempos:plan.tempos, end, notes:[],
          regions:[{ ...r, gain:1, pan:0, clip_gain:100 }],
        }, [], r.track);
        regions.push({ ...baked, length:Math.min(baked.length, sample(r.start) + length),
          gain:r.gain, pan:r.pan, clip_gain:r.clip_gain });
      } else {
        regions.push({ ...r, length, offset:r.offset + (r.reverse ? r.length - length : 0) });
      }
    }
    return {
      ...plan, end, regions,
      notes:plan.notes.filter(n => n.start < end).map(n =>
        n.start + n.len <= end ? n : { ...n, len:end - n.start }),
      controls:plan.controls?.filter(([tick]) => tick < end),
      channels:plan.channels.map(c => ({ ...c, automation:cutLine(c.automation ?? [], end, tm) })),
      instruments:plan.instruments?.map(v => v && ({ ...v,
        parameters:v.parameters?.filter(p => p.tick == null || p.tick < end) })),
    };
  }
  return { bind, sends, hint, locked, resets, actions, clear, preview, move, bounds, cut, exportClock };
})();

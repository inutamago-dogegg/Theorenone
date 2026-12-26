// Both the transport and replacements render the same interval, including its history.
async function renderEffectChunk(input, from, to, clock, sound) {
  const strips = preOutputMeters.get(input);
  const path = "audio/" + from + "/" + to;
  const earliest = sound.channels.length
    ? clock.tick(Math.max(0, clock.seconds(from) - 2)) : from;
  const job = request(path + "/levels", {
    ...input,
    notes: input.notes.filter(n => n.start < to &&
      (sound.zones.length || n.start + n.len > earliest)),
  });
  const [packet, tracks] = await Promise.all([job, strips && request(path + "/levels", strips)]);
  const { peaks: master, offset } = songPacket(packet);
  const peaks = tracks ? songPacket(tracks).peaks : master;
  return { peaks, master, buffer: await ctx.decodeAudioData(packet.slice(offset)) };
}

const liveEffects = (() => {
  const defaults = [22000, 0, 0, 0, 0, 0];
  const neutral = [0, 0, 0, -18, 1, 10, 120, 0];
  const keys = ["lowpass", "drive", "send", "delay", "mono", "invert"];
  let target, place, cancel, dry = false, previewPlan, timer;
  const committed = new WeakMap(), prepared = new WeakMap();
  let versions = new WeakMap();

  function plan(pass) {
    if (versions.has(pass)) return versions.get(pass);
    // Keep edits to notes on their original loop pass until the next head.
    let base = pass;
    while (committed.has(base)) base = committed.get(base);
    if (base !== pass) committed.set(pass, base);
    let result = base;
    if (dry || previewPlan) {
      const channels = base.channels.filter(ch => ch.track !== ti);
      const channel = (previewPlan ?? base).channels.find(ch => ch.track === ti);
      if (channel) channels.push(dry ? {
        ...channel, tone: undefined, sidechain: undefined, drive: 0, send: 0,
        delay: 0, mono: false, invert: false, lowpass: 22000,
        automation: [], modulators: [], aux: undefined,
      } : channel);
      channels.sort((a,b) => a.track - b.track);
      result = { ...base, channels,
        inserts: dry ? base.inserts.map((v, i) => i === ti ? [] : v) : base.inserts };
    }
    const volume = draggingVolume ?? model.plan.song_volume ?? 100;
    if ((result.song_volume ?? 100) !== volume)
      result = { ...result, song_volume: volume };
    versions.set(pass, result);
    return result;
  }
  function prepare(sound) {
    if (!prepared.has(sound))
      prepared.set(sound, prepareInstruments(safeAudioPlan(sound)));
    return prepared.get(sound);
  }
  function attach(node, pass, sound, from, to, clock) {
    const gain = ctx.createGain();
    node.connect(gain).connect(playbackBus);
    node.effect = { pass, sound, from, to, clock, gain, ticket: generation };
    if (sound !== plan(pass)) schedule(0);
  }
  function schedule(delay = 32) {
    if (!delay && timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!timer && playing && !alternate && !listeningRange)
      timer = setTimeout(repaint, delay);
  }
  function changed() {
    versions = new WeakMap();
    schedule();
  }
  async function repaint() {
    timer = null;
    for (const old of [...nodes]) {
      const part = old.effect;
      if (old.rebuilding || old.loopPlan === null || (old.loopPlan && old.loopPlan !== model.plan && old.meterData.when > ctx.currentTime)) continue;
      if (!part || part.busy || part.ticket !== generation || !nodes.includes(old)) continue;
      const sound = plan(part.pass);
      if (sound === part.sound) continue;
      part.busy = true;
      try {
        const input = await prepare(sound);
        const { buffer, peaks, master } = await renderEffectChunk(input, part.from, part.to, part.clock, sound);
        if (generation !== part.ticket || !nodes.includes(old) || old.effect !== part || old.rebuilding || old.loopPlan === null) continue;
        // busy serializes renders for this source. Keep audible progress during
        // a drag, unless the user has already returned to the playing sound.
        if (plan(part.pass) === part.sound) continue;
        const when = old.meterData.when;
        const start = old.meterData.start;
        const at = Math.max(start + (old.meterData.previous ? .01 : 0), ctx.currentTime + .015);
        const offset = at - when;
        if (offset + .01 >= buffer.duration) continue;
        const next = ctx.createBufferSource();
        next.buffer = buffer;
        attach(next, part.pass, sound, part.from, part.to, part.clock);
        next.meterData = { when, peaks, master, start: at };
        next.loopPlan = old.loopPlan;
        next.onended = () => { nodes = nodes.filter(n => n !== next); };
        const fade = at > start ? .01 : 0;
        if (fade) {
          delete old.meterData.previous;
          next.meterData.previous = old.meterData;
          next.effect.gain.gain.setValueAtTime(0, at);
          next.effect.gain.gain.linearRampToValueAtTime(1, at + fade);
          part.gain.gain.setValueAtTime(1, at);
          part.gain.gain.linearRampToValueAtTime(0, at + fade);
        }
        next.start(at, offset);
        old.stop(at + fade);
        nodes[nodes.indexOf(old)] = next;
      } catch {
        if (generation === part.ticket) msg("響きを切り替えられませんでした。もう一度お試しください");
      } finally {
        part.busy = false;
        if (generation === part.ticket && sound !== plan(part.pass)) schedule();
      }
    }
  }

  function visible() { return !!$("liveEffects"); }
  function compare(before) {
    if (before && (alternate || listeningRange)) return msg("曲の通常再生中に聴き比べられます");
    dry = before;
    $("effectAB").dataset.mode = dry ? "dry" : "wet";
    for (const id of ["beforeEffect", "afterEffect"])
      $(id).setAttribute("aria-pressed", String(dry === (id === "beforeEffect")));
    changed();
  }
  function close() {
    if (!visible()) return;
    cancel?.();
    stopFxCompare();
    if (dry) compare(false);
    $("liveEffects").remove();
    $("effectsTab").setAttribute("aria-pressed", "false");
    markView(baseView());
  }
  function mount(title, html) {
    cancel?.();
    stopFxCompare();
    target = tr;
    place = p;
    const studio = $("studio");
    if (studio.open && studio.querySelector(".boardGrid")) {
      panel(title, html);
      if (!studio.effectClose) {
        studio.effectClose = () => {
          if (!visible() && dry) { dry = false; changed(); }
        };
        studio.addEventListener("close", studio.effectClose);
      }
      return;
    }
    if (!visible()) {
      workspace("Arrange");
      $("tile-ミキサー")?.replaceChildren();
      const box = document.createElement("div");
      box.id = "liveEffects";
      $("inspect").after(box);
      $("effectsTab").setAttribute("aria-pressed", "true");
      for (const b of $("workspace").querySelectorAll("[data-view]"))
        b.setAttribute("aria-pressed", "false");
    }
    const box = $("liveEffects");
    const scroll = box.scrollTop;
    const open = [...box.querySelectorAll("details[open][id]")].map(d => d.id);
    box.innerHTML = effectStyle + html;
    $("effectAB").prepend(Object.assign(document.createElement("strong"), {
      textContent: trackLabel(tr) + "　",
    }));
    $("beforeEffect").title = "選んだパートの処理を外して聴く。停止中は最大30秒";

    $("modTools").before($("effectRoute"));
    for (const id of open) if ($(id)) $(id).open = true;
    queueMicrotask(() => { if (box.isConnected) box.scrollTop = scroll; });
  }
  function follow() {
    if (!visible() || (target === tr && place === p)) return;
    if (target?.name !== tr.name && dry) compare(false);
    fxPanel($("lane").selectedIndex, $("autoAnchor").value === "clip");
  }

  function effectLine(kind, current, index, value) {
    const values = current.slice();
    values[index] = value;
    const zero = kind === "fx" ? defaults : neutral;
    return values.every((v, i) => v === zero[i]) ? "" : [kind, ...values].join(" ");
  }

  function bind() {
    const track = tr, tone = track.tone;
    const fx = track.fx ? keys.map(k => +track.fx[k]) : defaults;
    const eq = tone ? [...tone.eq, tone.threshold, tone.ratio, tone.attack,
      tone.release, tone.makeup] : neutral;
    const knobs = $("knobs");
    knobs.innerHTML = '<div class="effectSliders"></div><div class="effectTone"><strong>3帯域 EQ ・ コンプレッサー</strong> <button id="toneReset">EQ・圧縮を解除</button><div></div></div>';
    function source(kind, index, value) {
      const lines = model.lines.slice(), old = track[kind];
      const text = effectLine(kind, kind === "fx" ? fx : eq, index, value);
      if (old) patch(lines, old.row, text);
      else if (text) lines.splice(track.end, 0, "  " + text);
      return lines.join("\n");
    }
    function commit(next) {
      const previous = model.plan;
      previewPlan = null;
      if (next !== src && track === tr && update(next, true, true)) {
        committed.set(previous, model.plan);
        for (const n of nodes) {
          if (!n.effect || n.effect.ticket !== generation) continue;
          const pass = n.effect.pass;
          if (pass !== previous && committed.get(pass) !== previous)
            committed.set(pass, { ...pass, channels: model.plan.channels });
          if (n.loopPlan === previous) n.loopPlan = model.plan;
        }
      }
      changed();
    }
    function control(input, kind, index, initial) {
      const check = input.type === "checkbox", range = input.type === "range";
      function display(v) {
        if (check) input.checked = !!v;
        else input.value = v;
        if (range) {
          input.nextElementSibling.value = v;
          paintFader(input);
        }
      }
      display(initial);
      let cancelled = false;
      input.onpointerdown = () => { cancelled = false; };
      input.onkeydown = e => { if (e.key !== "Escape") cancelled = false; };
      input.oninput = () => {
        if (cancelled) return display(initial);
        if (check || track !== tr) return;
        cancel = () => {
          cancelled = true;
          cancel = previewPlan = null;
          display(initial);
          changed();
        };
        if (!input.value || !input.checkValidity()) return;
        if (range) input.nextElementSibling.value = input.value;
        if (playing && !alternate && !listeningRange && !showA) {
          previewPlan = parse(source(kind, index, +input.value)).plan;
          changed();
        }
      };
      input.onpointercancel = () => cancel?.();
      input.onchange = () => {
        if (cancelled || track !== tr) return display(initial);
        if (!check && (!input.value || !input.checkValidity())) {
          cancel?.();
          return msg(input.min + "〜" + input.max + " の整数を入力してください");
        }
        cancel = null;
        const value = check ? +input.checked : +input.value;
        commit(value === initial ? src : source(kind, index, value));
        if (track === tr) display(initial);
      };
    }
    ["ローパス Hz", "ドライブ", "残響", "ディレイ"].forEach((label, i) => {
      const line = document.createElement("label");
      line.innerHTML = label + '<input type="range" id="' + keys[i] +
        '" min="' + (i ? 0 : 20) + '" max="' + (i ? 100 : 22000) + '"><output></output>';
      knobs.firstChild.append(line);
      control($(keys[i]), "fx", i, fx[i]);
    });
    for (const i of [4, 5]) control($(keys[i]), "fx", i, fx[i]);
    [["低域 dB",-18,18],["中域 dB",-18,18],["高域 dB",-18,18],
      ["しきい値 dB",-60,0],["比率 : 1",1,20],["アタック ms",1,200],
      ["リリース ms",5,2000],["補正 dB",-12,24]].forEach(([label,min,max], i) => {
        const line = document.createElement("label");
        line.innerHTML = label + '<input type="number" min="' + min + '" max="' + max + '">';
        knobs.lastChild.lastChild.append(line);
        control(line.lastChild, "tone", i, eq[i]);
      });
    for (const [button, kind] of [["toneReset","tone"],["removeFx","fx"]]) {
      $(button).disabled = !track[kind];
      click(button, () => {
        const lines = model.lines.slice();
        patch(lines, track[kind].row, "");
        commit(lines.join("\n"));
      });
    }
    $("effectAB").dataset.mode = dry ? "dry" : "wet";
    $("beforeEffect").setAttribute("aria-pressed", String(dry));
    $("afterEffect").setAttribute("aria-pressed", String(!dry));
    click("stopEffect", () => { stopFxCompare(); compare(false); });
  }
  window.addEventListener("keydown", e => {
    if (e.key === "Escape" && cancel) {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    }
  }, true);
  return { changed, plan, prepare, attach, mount, bind, follow, compare, close, visible, effectLine };
})();
const effectStyle = `<style>
  section:has(#liveEffects) #rollDesk { display:none }
  #liveEffects { min-width:0; min-height:0; overflow:auto; background:var(--panel);
    padding:8px 12px; font-size:13px; container-type:inline-size; overflow-wrap:anywhere }
  #liveEffects :is(input,select,button,div,details) { max-width:100%; min-width:0; box-sizing:border-box }
  #liveEffects input[type=number] { width:72px }
  #liveEffects p { margin:5px 0 }
  #liveEffects summary { cursor:pointer; padding:5px 0 }
  #effectAB { display:flex; align-items:center; flex-wrap:wrap; gap:5px; margin-bottom:6px }
  #effectAB strong { max-width:100%; overflow-wrap:anywhere }
  #effectAB [aria-pressed=true] { background:var(--accent); color:#111 }
  #liveEffects #knobs { display:grid; grid-template-columns:minmax(218px,2fr) minmax(0,3fr); gap:14px }
  .effectSliders label { display:grid; grid-template-columns:82px minmax(0,1fr) 43px;
    gap:5px; align-items:center; min-height:32px }
  #liveEffects .effectSliders input { width:100%; margin:0 }
  .effectSliders output { text-align:right; font-variant-numeric:tabular-nums }
  .effectTone > div { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,154px),1fr)); gap:4px 10px; margin-top:5px }
  .effectTone label { display:flex; align-items:center; justify-content:space-between; gap:3px }
  #liveEffects .effectTone input { width:60px }
  @container (max-width:570px) { #liveEffects #knobs { grid-template-columns:1fr; gap:6px } }
</style>`;
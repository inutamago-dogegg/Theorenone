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
  const defaults = [22000, 0, 0, 0, 0, 0, ""];
  const neutral = [0, 0, 0, -18, 1, 10, 120, 0];
  const keys = ["lowpass", "drive", "send", "delay", "mono", "invert", "space"];
  // 押すとつまみがその位置へ動き、そこから手で直せる。大きさは素のままに近づけ、音量の差で良し悪しを決めずに済むようにする。
  const colors = [
    ["plain","素のまま",defaults,neutral],
    ["room","部屋",[22000,0,16,0,0,0,"room"],neutral],
    ["hall","ホール",[22000,0,42,0,0,0,"hall"],[-2,0,0,-18,1,10,120,0]],
    ["echo","やまびこ",[22000,0,10,30,0,0,"hall"],neutral],
    ["clear","くっきり",defaults,[-3,0,4,-20,2,10,120,2]],
    ["warm","こもらせる",[1800,6,10,0,0,0,"room"],[0,0,0,-18,1,10,120,-1]],
    ["radio","ラジオ",[4000,25,0,0,1,0,""],[-16,6,-4,-18,1,10,120,-7]],
    ["thick","太く",[22000,16,0,0,0,0,""],[3,1,0,-22,3,10,120,-1]],
  ];
  let target, place, cancel, dry = false, previewPlan, timer;
  const committed = new WeakMap(), prepared = new WeakMap();
  let versions = new WeakMap();
  let choice, waiting;
  let lineChannel;
  function previewLine(channel) {
    if (channel === lineChannel) return;
    lineChannel = channel;
    changed();
  }

  // The transport keeps rendering the original mix, even while auditioning.
  let validChoice, failure;
  function audition(sound, input, done, valid, fail) {
    validChoice = valid;
    failure = fail;
    waiting?.(false);
    waiting = done;
    choice = sound;
    if (sound) prepared.set(sound, Promise.resolve(input));
    schedule(0);
  }
  function adopt(previous) {
    if (previous !== model.plan) committed.set(previous, model.plan);
    for (const n of nodes) {
      if (n.effect?.ticket !== generation) continue;
      if (n.effect.pass !== model.plan) committed.set(n.effect.pass, model.plan);
      if (n.loopPlan === previous) n.loopPlan = model.plan;
    }
    choice = validChoice = failure = null;
    changed();
  }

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
    if (lineChannel && !dry) {
      const channels = result.channels.filter(c=>c.track!==lineChannel.track);
      channels.push(lineChannel);
      result = {...result,channels:channels.sort((a,b)=>a.track-b.track)};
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
    if (sound !== (choice ?? plan(pass))) schedule(0);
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
      const candidate = choice;
      const sound = candidate ?? plan(part.pass);
      if (sound === part.sound) continue;
      part.busy = true;
      try {
        const { buffer, peaks, master } = part.original?.sound === sound
          ? part.original
          : await renderEffectChunk(await prepare(sound), part.from, part.to, part.clock, sound);
        if (generation !== part.ticket || !nodes.includes(old) || old.effect !== part || old.rebuilding || old.loopPlan === null) continue;
        // busy serializes renders for this source. Keep audible progress during
        // a drag, unless the user has already returned to the playing sound.
        if (candidate !== choice || (candidate && validChoice && !validChoice()) ||
            (!choice && plan(part.pass) === part.sound)) continue;
        const when = old.meterData.when;
        const start = old.meterData.start;
        const at = Math.max(start + (old.meterData.previous ? .01 : 0), ctx.currentTime + .015);
        const offset = at - when;
        if (offset + .01 >= buffer.duration) continue;
        const next = ctx.createBufferSource();
        next.buffer = buffer;
        attach(next, part.pass, sound, part.from, part.to, part.clock);
        if (choice) next.effect.original = part.original ?? {
          sound: part.sound, buffer: old.buffer, peaks: old.meterData.peaks, master: old.meterData.master,
        };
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
        if (waiting && sound === choice) {
          waiting(true);
          waiting = null;
        }
      } catch {
        if (generation === part.ticket && sound === (choice ?? plan(part.pass))) {
          if (waiting) {
            waiting(false);
            waiting = null;
          } else if (choice && failure) failure();
          else if (choice) soundPreview.failed();
          else msg("響きを切り替えられませんでした。もう一度お試しください");
        }
      } finally {
        part.busy = false;
        if (generation === part.ticket && sound !== (choice ?? plan(part.pass))) schedule();
      }
    }
  }

  function visible() { return !!$("liveEffects"); }
  function compare(before) {
    if (before !== dry) {
      if (typeof FeelPanel !== "undefined") FeelPanel.end(false);
      soundPreview.cancel();
    }
    dry = before;
    paintPower();
    changed();
  }
  function paintPower() {
    $("effectPower").setAttribute("aria-pressed", String(!dry));
    $("knobs").classList.toggle("off", dry);
  }
  function close() {
    if (!visible()) return;
    cancel?.();
    if (dry) compare(false);
    $("rollArea").classList.remove("effectsVisible");
    document.body.classList.remove("effectView");
    $("liveEffects").remove();
    $("effectsTab").setAttribute("aria-pressed", "false");
    markView(baseView());
  }
  function mount(title, html) {
    cancel?.();
    target = tr;
    place = p;
    const studio = $("studio");
    if (studio.open && studio.querySelector(".boardGrid")) {
      panel(title, effectStyle + html);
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
      $("rollArea").classList.add("effectsVisible");
      document.body.classList.add("effectView");
      $("effectsTab").setAttribute("aria-pressed", "true");
      for (const b of document.querySelectorAll("button[data-view]"))
        b.setAttribute("aria-pressed", "false");
    }
    const box = $("liveEffects");
    const scroll = box.scrollTop;
    const open = [...box.querySelectorAll("details[open][id]")].map(d => d.id);
    box.innerHTML = effectStyle + html;
    $("effectPower").after(Object.assign(document.createElement("strong"), {
      textContent: trackLabel(tr),
    }));

    $("modTools").before($("effectRoute"));
    for (const id of open) if ($(id)) $(id).open = true;
    queueMicrotask(() => { if (box.isConnected) box.scrollTop = scroll; });
  }
  function follow() {
    if (typeof EffectLines !== "undefined") EffectLines.follow();
    soundPreview.follow();
    if (!visible() || (target === tr && place === p)) return;
    if (target?.name !== tr.name && dry) compare(false);
    fxPanel($("lane").selectedIndex, $("autoAnchor").value === "clip");
  }

  function effectLine(kind, current, index, value) {
    const values = current.slice();
    if (index !== undefined) values[index] = value;
    const zero = kind === "fx" ? defaults : neutral;
    return values.every((v, i) => v === zero[i]) ? "" : [kind, ...values].join(" ").trim();
  }

  function commit(next) {
    const previous = model.plan;
    previewPlan = null;
    if (next !== src && update(next, true, true)) {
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
  function bind() {
    if (typeof EffectLines !== "undefined") EffectLines.follow();
    const track = tr, tone = track.tone;
    const fx = track.fx ? keys.map(k => k === "space" ? track.fx.space ?? "" : +track.fx[k]) : defaults;
    const eq = tone ? [...tone.eq, tone.threshold, tone.ratio, tone.attack,
      tone.release, tone.makeup] : neutral;
    // 残響の線がある間は、つまみを戻しても線が鳴らす広さを残す。
    const drawn = () => fx[6] && EffectLines.active(track,1) ? fx[6] : "";
    const knobs = $("knobs");
    $("effectColors").replaceChildren(...colors.map(([id,name,sound,shape])=>{
      const button = document.createElement("button");
      button.dataset.color = id;
      button.textContent = name;
      button.setAttribute("aria-pressed",String([...fx,...eq].join()===[...sound,...shape].join()));
      button.onclick = () => {
        const lines = model.lines.slice(), added = [];
        for (const [kind,values] of [["fx",sound],["tone",shape]]) {
          const text = effectLine(kind,kind === "fx" && !values[6] ? values.with(6,drawn()) : values);
          if (track[kind]) patch(lines,track[kind].row,text);
          else if (text) added.push("  "+text);
        }
        lines.splice(track.end,0,...added);
        if (dry) compare(false);
        saveKnob(lines.join("\n"));
      };
      return button;
    }));
    knobs.innerHTML = `
      <div id="effectSound"><strong>響き</strong> <button id="soundReset" aria-label="響きをリセット">リセット</button></div>
      <div id="effectEq"><strong>EQ</strong> <button id="eqReset" aria-label="EQをリセット">リセット</button></div>
      <div id="effectComp"><div><strong>コンプレッサー</strong> <button id="compReset" aria-label="コンプレッサーをリセット">リセット</button></div></div>`;
    function source(kind, index, value) {
      const now = (kind === "fx" ? fx : eq).slice();
      // 残響を使い始める時に広さを決め、線も量もなくなったら元の形に戻す。
      if (kind === "fx" && index === 2) now[6] = value ? reverbSpace(track) : drawn();
      return replaceLine(kind, effectLine(kind, now, index, value));
    }
    function replaceLine(kind, text) {
      const lines = model.lines.slice(), old = track[kind];
      if (old) patch(lines, old.row, text);
      else if (text) lines.splice(track.end, 0, "  " + text);
      return lines.join("\n");
    }
    function saveKnob(next) {
      if (track === tr) commit(next);
    }
    // 高さの聞こえ方に合わせ、周波数のつまみは一オクターブを同じ幅にする。
    const steps = 1000, hertz = {
      show: v => Math.round(Math.log(v/20)/Math.log(1100)*steps),
      read: v => +(20*1100**(v/steps)).toPrecision(v==steps ? 5 : 2),
    };
    function control(input, kind, index, initial, peer) {
      const check = input.type === "checkbox", range = input.type === "range";
      const pitched = kind === "fx" && index === 0;
      const put = (el, v) => {
        const curve = pitched && el.type === "range";
        el.value = curve ? hertz.show(v) : v;
        if (curve) el.setAttribute("aria-valuetext", v + " Hz");
        if (el.type === "range") paintFader(el);
      };
      const now = () => pitched && range ? hertz.read(+input.value) : +input.value;
      function display(v) {
        if (check) input.checked = !!v;
        else put(input, v);
      }
      function sync(value) {
        if (peer) put(peer, value);
      }
      display(initial);
      let cancelled = false;
      input.onpointerdown = () => { cancelled = false; };
      input.onkeydown = e => {
        if (e.key !== "Escape") cancelled = false;
        if (input.type === "number" && e.key === "Enter") {
          e.preventDefault();
          input.blur();
        }
      };
      input.oninput = () => {
        if (cancelled) return display(initial);
        if (check || track !== tr) return;
        cancel = () => {
          cancelled = true;
          cancel = previewPlan = null;
          display(initial);
          sync(initial);
          changed();
        };
        if (!input.value || !input.checkValidity()) return;
        sync(now());
        if (playing && !alternate && !listeningRange && !showA) {
          previewPlan = parse(source(kind, index, now())).plan;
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
        const value = check ? +input.checked : now();
        saveKnob(value === initial ? src : source(kind, index, value));
        if (track === tr) display(initial);
      };
      if (range) {
        const reset = () => {
          cancel?.();
          const value = (kind === "fx" ? defaults : neutral)[index];
          if (value !== initial) saveKnob(source(kind, index, value));
        };
        input.title = "ダブルクリックかBackspaceで初期値に戻す";
        input.ondblclick = reset;
        const keydown = input.onkeydown;
        input.onkeydown = e => {
          if (e.key === "Backspace") { e.preventDefault(); reset(); }
          else keydown(e);
        };
      }
    }
    function row(group, kind, index, id, label, min, max, slider = true) {
      const line = document.createElement("div");
      line.className = "effectRow";
      const limits = ' min="' + min + '" max="' + max + '"';
      const travel = id === "lowpass" ? ' min="0" max="' + steps + '" step="10"' : limits;
      line.innerHTML = '<label for="' + id + 'Value">' + label + '</label>' +
        (slider ? '<input type="range" id="' + id + '" aria-label="' + label + '"' + travel + '>' : '') +
        '<input type="number" id="' + id + 'Value"' + limits + '>';
      $(group).append(line);
      const range = slider ? $(id) : null, field = $(id + "Value");
      const initial = (kind === "fx" ? fx : eq)[index];
      if (range) control(range, kind, index, initial, field);
      control(field, kind, index, initial, range);
    }
    for (const [i, label] of [[2,"残響"], [3,"ディレイ"], [1,"ドライブ"]])
      row("effectSound", "fx", i, keys[i], label, 0, 100);
    // 前の曲の響きは、広さを選ぶまでそのまま残す。
    const wide = document.createElement("div");
    wide.className = "effectRow";
    wide.innerHTML = '<label for="space">広さ</label><select id="space"><option value="room">部屋</option><option value="hall">ホール</option></select>';
    const space = wide.lastChild;
    if (!reverbSpace(track)) space.prepend(new Option("以前の響き","",true,true));
    space.value = reverbSpace(track);
    space.onchange = () => {
      cancel?.();
      if (track === tr) saveKnob(source("fx", 6, space.value));
    };
    // 残響が鳴っていない間は、広さを薄くする。
    wide.classList.toggle("idle",!fx[2] && !EffectLines.active(track,1));
    $("send").closest(".effectRow").after(wide);
    for (const i of [4, 5]) control($(keys[i]), "fx", i, fx[i]);
    [["eqLow","低域 dB",-18,18],["eqMid","中域 dB",-18,18],["eqHigh","高域 dB",-18,18],
      ["compressThreshold","しきい値 dB",-60,0],["compressRatio","比率 : 1",1,20],
      ["compressAttack","アタック ms",1,200],["compressRelease","リリース ms",5,2000],
      ["compressMakeup","メイクアップ",-12,24]].forEach(([id,label,min,max], i) =>
        row(i < 3 ? "effectEq" : "effectComp", "tone", i, id, label, min, max, i < 5));
    row("effectEq", "fx", 0, "lowpass", "ローパス Hz", 20, 22000);
    for (const [id, tones, sounds] of [["soundReset",[],[1,2,3]],["eqReset",[0,1,2],[0]],["compReset",[3,4,5,6,7],[]]]) {
      const shape = eq.map((v,i) => tones.includes(i) ? neutral[i] : v);
      const sound = fx.map((v,i) => sounds.includes(i) ? defaults[i] : v);
      if (id === "soundReset") sound[6] = drawn();
      $(id).disabled = [...shape,...sound].join() === [...eq,...fx].join();
      click(id, () => {
        const lines = model.lines.slice();
        if (tone) patch(lines, tone.row, effectLine("tone", shape));
        if (track.fx) patch(lines, track.fx.row, effectLine("fx", sound));
        saveKnob(lines.join("\n"));
      });
    }
    $("removeFx").disabled = !track.fx && !tone;
    click("removeFx", () => {
      const lines = model.lines.slice();
      if (track.fx) patch(lines, track.fx.row, effectLine("fx",defaults,6,drawn()));
      if (tone) patch(lines, tone.row, "");
      saveKnob(lines.join("\n"));
    });
    paintPower();
    // 案を聴き比べている間は、上の「変更前」「変更案」で切り替える。
    $("effectPower").disabled = original !== null;
    click("effectPower", () => {
      if (track !== tr) return msg("ミキサーを開き直してください");
      if (alternate || listeningRange || original !== null)
        return msg("曲の通常再生中に切り替えられます");
      compare(!dry);
    });
    if (typeof markMoved !== "undefined") markMoved();
  }
  window.addEventListener("keydown", e => {
    if (e.key === "Escape" && cancel) {
      e.preventDefault();
      e.stopImmediatePropagation();
      cancel();
    }
  }, true);
  function finishComparison() {
    cancel?.();
    if (dry) compare(false);
  }
  return { audition, adopt, changed, plan, prepare, attach, mount, bind, follow, compare, close, visible, effectLine, finishComparison, previewLine, commit,
    comparing: () => dry || !!choice };
})();
const effectStyle = `<style>
  section#rollArea:where(.effectsVisible) #rollDesk { display:none }
  #liveEffects { min-width:0; min-height:0; overflow:auto; background:var(--panel);
    padding:8px 12px; font-size:13px; container-type:inline-size; overflow-wrap:anywhere }
  #liveEffects :is(input,select,button,div,details) { max-width:100%; min-width:0; box-sizing:border-box }
  #liveEffects input[type=number] { width:72px }
  #liveEffects p { margin:5px 0 }
  #liveEffects summary { cursor:pointer; padding:5px 0 }
  #effectHead { display:flex; align-items:center; flex-wrap:wrap; gap:5px; margin-bottom:6px }
  #effectColors { display:flex; flex-wrap:wrap; gap:4px; margin-bottom:4px }
  #effectColors button { font-size:12px; padding:4px 8px }
  #effectColors [aria-pressed=true] { background:var(--accent); color:var(--on) }
  #effectHead strong { max-width:100%; margin-right:10px; overflow-wrap:anywhere }
  #effectPower { padding:5px 7px }
  #effectPower svg { width:15px; height:15px; display:block; fill:none; stroke:currentColor; stroke-width:2.6; stroke-linecap:round }
  #effectPower[aria-pressed=true] { background:var(--accent); color:var(--on); opacity:1 }
  #knobs.off { opacity:.55 }
  #knobs { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,244px),1fr)); gap:8px 12px }
  #knobs > div { min-width:0 }
  #knobs #effectComp { grid-column:1/-1; display:grid; grid-template-columns:inherit; gap:0 12px }
  #effectComp > div:first-child { grid-column:1/-1 }
  #knobs strong, #effectHead strong { font-size:inherit }
  #knobs strong { display:inline-flex; align-items:center; min-height:32px }
  #knobs button { font-size:inherit; padding:2px 6px }
  #knobs .effectRow { display:grid; grid-template-columns:82px minmax(0,1fr) 72px;
    gap:5px; align-items:center; min-height:30px }
  #knobs .effectRow input { width:100%; min-width:0; margin:0; box-sizing:border-box }
  #knobs .effectRow.idle { opacity:.55 }
  #effectSwitches { display:flex; flex-wrap:wrap; gap:4px 14px; padding:4px 0 }
  #knobs .effectRow select { grid-column:2/-1; width:100% }
  #knobs input[type=number] { grid-column:3; text-align:right; font-variant-numeric:tabular-nums }
</style>`;

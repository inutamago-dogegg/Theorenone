// Only states enabled in this session can cause third-party code to be loaded.
const enabledStates = new Set(),
  instrumentCache = new Map(),
  instrumentCosts = new Map();
const workerLoads = new Map();
function rememberLoad(v, result, duration) {
  if (!Number.isFinite(result?.cpu_seconds) || !(duration > 0)) return;
  const key = stateKey(v),
    ratio = result.cpu_seconds / duration;
  workerLoads.delete(key);
  workerLoads.set(key, { ratio, duration, cpu: result.cpu_seconds });
  if (workerLoads.size > 256)
    workerLoads.delete(workerLoads.keys().next().value);
}
function stateKey(v) {
  return JSON.stringify([v.plugin, v.state]);
}
function enableInstrument(v) {
  enabledStates.add(stateKey(v));
}
function auxChannel(c, id) {
  const route = c.aux?.find((s) => s.bus === id);
  if (!route) return { ...c, aux: undefined };
  return {
    ...c,
    bus: id,
    aux: undefined,
    bus_gain: route.gain,
    send: 0,
    delay: 0,
    automation: c.automation.filter((x) => x.lane !== 1 && x.lane !== 2),
  };
}
const preOutputMeters = new WeakMap();

const keyCache = new Map();
async function prepareKeys(plan) {
  const routes = [
    ...(plan.inserts ?? []).flat(),
    ...Object.values(plan.outputFx ?? {}).flat(),
  ];
  if (
    !routes.some((v) => v.io?.input && !v.keyAudio && !v.bypass) ||
    ["all", "source"].includes(safeMode)
  )
    return plan;
  const prepared = new Map();
  for (const v of routes) {
    const io = v.io;
    if (v.bypass || v.keyAudio || !io?.input) continue;
    const ids = io.bus
      ? plan.channels
          .filter(
            (c) => c.bus === io.bus || c.aux?.some((a) => a.bus === io.bus),
          )
          .map((c) => c.track)
      : [io.track];
    const matches = (n) => ids.includes(n.track) && !n.frozen;
    const source = (n) => (io.tap === "pre" ? { ...n, gain: 1, pan: 0 } : n);
    const input = {
      ...plan,
      original: "",
      instruments: [],
      inserts: [],
      outputFx: {},
      notes: plan.notes.filter(matches).map(source),
      regions: plan.regions.filter(matches).map(source),
      zones: plan.zones.filter(matches),
      channels:
        io.tap === "pre"
          ? []
          : plan.channels
              .filter(matches)
              .map((c) =>
                io.bus
                  ? auxChannel(c, io.bus)
                  : { ...c, aux: undefined, bus_gain: 1 },
              ),
    };
    const cache = JSON.stringify(input);
    let keyAudio = keyCache.get(cache);
    if (!keyAudio) {
      const res = await fetch("/asset", {
        method: "POST",
        body: await request("strip", input),
      });
      if (!res.ok) throw Error(await res.text());
      keyAudio = await res.text();
      keyCache.set(cache, keyAudio);
      if (keyCache.size > 16) keyCache.delete(keyCache.keys().next().value);
    }
    prepared.set(v, { ...v, keyAudio });
  }
  const map = (list) => list.map((v) => prepared.get(v) ?? v);
  return {
    ...plan,
    inserts: plan.inserts.map(map),
    outputFx: Object.fromEntries(
      Object.entries(plan.outputFx ?? {}).map(([k, v]) => [k, map(v)]),
    ),
  };
}
async function prepareInstruments(plan) {
  const prepared = await prepareKeys(await renderVoices(plan));

  const mixed = prepared.inserts?.some((c) => c.length)
    ? await processInserts(prepared)
    : prepared;
  if (["all", "source"].includes(safeMode)) return mixed;
  const active = Object.entries(mixed.outputFx ?? {})
    .map(([id, list]) => [+id, list.filter((x) => !x.bypass)])
    .filter(([, c]) => c.length);
  const sends = mixed.channels.filter((c) => c.aux?.some((s) => s.gain > 0));
  if (!active.length && !sends.length) return mixed;
  let input = {
    ...mixed,
    original: "",
    outputFx: {},
    notes: mixed.notes.filter((n) => !n.frozen),
  };
  const metered = {
    ...input,
    channels: input.channels.map((c) => ({ ...c, aux: undefined })),
  };
  const groups = new Map(active);
  const master = groups.get(0);
  groups.delete(0);
  for (const c of sends)
    for (const { bus, gain } of c.aux)
      if (gain && !groups.has(bus)) groups.set(bus, []);
  if (groups.size) {
    const byTrack = new Map(input.channels.map((c) => [c.track, c]));
    const members = new Map();
    for (const { track } of [...input.notes, ...input.regions]) {
      const channel = byTrack.get(track),
        bus = channel?.bus,
        key = groups.has(bus) ? bus : 0;
      if (!members.has(key)) members.set(key, new Set());
      members.get(key).add(track);
      for (const send of channel?.aux ?? [])
        if (send.gain) {
          if (!members.has(send.bus)) members.set(send.bus, new Set());
          members.get(send.bus).add(track);
        }
    }
    const regions = [];
    for (const [id, set] of members) {
      const channels = input.channels
        .filter((c) => set.has(c.track))
        .map((c) => auxChannel(c, id));
      const keys = new Set(
        channels
          .map((c) => c.sidechain)
          .filter((t) => t != null && !set.has(t)),
      );
      for (const track of keys)
        channels.push({
          track,
          lowpass: 22000,
          drive: 0,
          send: 0,
          delay: 0,
          mono: false,
          invert: false,
          bus_gain: 0,
          automation: [],
        });
      const pick = (n) => set.has(n.track) || keys.has(n.track);
      regions.push(
        await renderFx(
          {
            ...input,
            channels,
            notes: input.notes.filter(pick),
            regions: input.regions.filter(pick),
            zones: input.zones.filter(pick),
          },
          groups.get(id) ?? [],
          set.values().next().value,
        ),
      );
    }
    input = { ...input, channels: [], notes: [], regions, zones: [] };
  }
  if (master && (input.notes.length || input.regions.length))
    input = {
      ...input,
      channels: [],
      notes: [],
      zones: [],
      regions: [await renderFx(input, master, 0)],
    };
  preOutputMeters.set(input, metered);
  return input;
}

function pedalPlayback(plan) {
  if (!plan.controls?.length || plan.pedalApplied) return plan;
  const channels = Array.from({ length: 16 }, () => []);
  for (const [tick, ch, kind, cc, value] of plan.controls)
    if (!kind && (cc === 64 || cc === 121))
      channels[ch].push([tick, cc === 64 && value >= 64]);
  for (const events of channels) {
    events.sort((a, b) => a[0] - b[0]);
    let release = plan.end;
    for (let i = events.length - 1; i >= 0; i--) {
      if (!events[i][1]) release = events[i][0];
      events[i].push(release);
    }
  }
  return {
    ...plan,
    pedalApplied: true,
    notes: plan.notes.map((n) => {
      const events = channels[plan.midi_channels?.[n.track] ?? n.track % 16];
      let lo = 0,
        hi = events.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (events[m][0] <= n.start + n.len) lo = m + 1;
        else hi = m;
      }
      const hold = events[lo - 1];
      return hold?.[1] ? { ...n, len: Math.max(n.len, hold[2] - n.start) } : n;
    }),
  };
}
function sendArticulation(notes, track) {
  if (notes.length && track.keyswitch != null)
    notes.unshift([0, 0.025, track.keyswitch, 100]);
}
async function renderVoices(plan) {
  plan = pedalPlayback(plan);
  if (!plan.instruments?.some(Boolean)) return plan;
  let next = {
    ...plan,
    regions: plan.regions.slice(),
    notes: plan.notes.slice(),
  };
  const tm = timeline(plan);
  for (const [i, v] of plan.instruments.entries()) {
    if (
      !v ||
      v.freeze !== "-" ||
      safeMode === "all" ||
      safeMode === "source" ||
      safeMode === String(i)
    )
      continue;
    const events = plan.notes.filter((n) => n.track === i);
    if (!events.length) continue;
    if (!enabledStates.has(stateKey(v)))
      throw Error(
        v.plugin +
          " を音源・素材で有効化してください。復旧モードでは内蔵音源を使えます",
      );
    const notes = events.map((n) => [
      tm.seconds(n.start),
      tm.seconds(n.start + n.len),
      n.pitch,
      n.vel,
      ...(n.detune ? [n.detune] : []),
    ]);
    sendArticulation(notes, v);
    const duration = Math.min(
      900,
      notes.reduce((d, n) => Math.max(d, n[1]), 0) + 1,
    );
    const automation = pluginPoints(v.parameters, v.plugin, tm);
    const key = JSON.stringify([
      v.plugin,
      v.state,
      v.channel ?? 0,
      v.eventBus,
      v.output,
      notes,
      automation,
    ]);
    let task = instrumentCache.get(key);
    if (!task) {
      task = (async () => {
        const began = performance.now();
        let id;
        const sf = v.plugin.match(/^sf2:(\d+):(\d+)$/);
        if (sf) {
          const buffer = await request("sf2", {
            id: v.state,
            bank: +sf[1],
            program: +sf[2],
            notes,
            duration,
          });
          id = JSON.parse(new TextDecoder().decode(buffer)).id;
        } else {
          const data = await plugin({
            action: "render",
            channel: v.channel ?? 0,
            eventBus: v.eventBus,
            output: v.output,
            automation,
            plugin: v.plugin,
            state: v.state,
            notes,
            duration,
          });
          rememberLoad(v, data.result, duration);
          id = data.id;
        }
        instrumentCosts.set(v.state, {
          elapsed: Math.round(performance.now() - began),
          duration,
        });
        return id;
      })();
      instrumentCache.set(key, task);
      if (instrumentCache.size > 32)
        instrumentCache.delete(instrumentCache.keys().next().value);
    }
    let id;
    try {
      id = await task;
    } catch (e) {
      instrumentCache.delete(key);
      throw e;
    }
    next.notes = next.notes.filter((n) => n.track !== i);
    next.regions.push({
      id,
      track: i,
      start: 0,
      offset: 0,
      length: Math.round(duration * 44100),
      gain: events[0].gain,
      pan: events[0].pan,
    });
  }
  return { ...next, instruments: [] };
}
function instrumentActions(target, detach, current) {
  let v = target.vst;
  $("resumeInstrument").disabled = !v;
  if (!v) return;
  let cost = instrumentCosts.get(v.state);
  if (cost)
    $("vstStatus").textContent +=
      "　前回 " + cost.elapsed + " ms ／ " + cost.duration.toFixed(1) + "秒分";
  $("resumeInstrument").onclick = () => {
    try {
      current();
      enableInstrument(v);
      if (v.freeze !== "-") {
        edit((lines) => {
          detach(lines);
          lines.splice(
            target.end,
            0,
            "  vst " + encodeURIComponent(v.plugin) + " " + v.state + " -",
          );
        });
      } else refresh();
      soundPanel();
      notice(
        "このセッションで音源を有効化しました。変更後は再生前に音声を準備します",
      );
    } catch (e) {
      notice(e.message);
    }
  };
}

function pluginPoints(points, name, tm) {
  return (points ?? [])
    .filter((x) => x.id === name)
    .map((x) => [tm.seconds(x.tick), x.param, x.value]);
}
function instrumentPanel(target, current, select) {
  const holder = $("vstPoints");
  for (let point of target.parameters ?? []) {
    const b = document.createElement("button");
    b.textContent =
      point.id +
      "　" +
      point.param +
      "　" +
      point.tick +
      " tick　" +
      (point.value * 100).toFixed(2) +
      "% ×";
    b.onclick = () => {
      current();
      if (replace(point.row, "")) soundPanel();
    };
    holder.append(b);
  }
  click("loadControls", async () => {
    try {
      current();
      const name = select.value;
      if (!name || target.vst?.plugin !== name)
        throw Error("先に選択した楽器を読み込んでください");
      notice("パラメーターを取得中…");
      const { result } = await plugin({
        action: "parameters",
        plugin: name,
        state: target.vst.state,
      });
      current();
      if (!holder.isConnected) return;
      const area = document.createElement("div");
      area.innerHTML =
        '<p>検索 <input id="searchParam"> <select id="param" style="max-width:230px"></select></p><p>時刻 tick <input id="paramTick" type="number" min="0"> 正規化した値 % <input id="paramValue" type="number" step="0.01" min="0" max="100"><button id="setParam">制御点を反映</button></p>';
      holder.querySelector("div")?.remove();
      holder.prepend(area);
      const menu = $("param");
      const filter = () => {
        menu.replaceChildren();
        for (const item of result.controls.filter((x) =>
          x.key.toLowerCase().includes($("searchParam").value.toLowerCase()),
        ))
          menu.add(new Option(item.key, item.key));
        menu.onchange();
      };
      $("paramTick").value = Math.floor(tick);
      menu.onchange = () => {
        const item = result.controls.find((x) => x.key === menu.value);
        $("paramValue").value = item ? (100 * item.value).toFixed(2) : "";
      };
      $("searchParam").oninput = filter;
      filter();
      click("setParam", () => {
        current();
        const at = +$("paramTick").value,
          value = Math.round(100 * +$("paramValue").value);
        if (
          !menu.value ||
          !Number.isInteger(at) ||
          at < 0 ||
          value < 0 ||
          value > 10000
        )
          return notice("時刻と値を確認してください");
        const existing = target.parameters?.find(
          (x) => x.id === name && x.param === menu.value && x.tick === at,
        );
        const text = [
          "vst_point",
          encodeURIComponent(name),
          encodeURIComponent(menu.value),
          at,
          value,
        ].join(" ");
        if (
          edit((lines) => {
            if (existing) patch(lines, existing.row, text);
            else lines.splice(target.end, 0, "  " + text);
          })
        ) {
          soundPanel();
          notice(
            target.vst.freeze === "-"
              ? "制御点を保存しました"
              : "フリーズ解除後に反映します",
          );
        }
      });
      notice(result.controls.length + " 件のパラメーターを取得しました");
    } catch (e) {
      notice(e.message);
    }
  });
}

function rememberLatency(entry, samples) {
  if (!Number.isFinite(samples)) return;
  const key = stateKey(entry);
  if (samples >= 882 && insertLatencies.get(key) !== samples)
    logStatus(
      entry.plugin +
        " が " +
        (samples / 44.1).toFixed(1) +
        " ms の遅延を報告しました。音源・素材の挿入 FX で詳細を確認できます",
      "Warning",
    );
  insertLatencies.set(key, samples);
}
const insertCache = new Map(),
  insertLatencies = new Map();
async function processInserts(plan) {
  const next = {
    ...plan,
    notes: plan.notes.slice(),
    regions: plan.regions.slice(),
    inserts: [],
  };
  for (const [track, rows] of plan.inserts.entries()) {
    const chain = rows.filter((e) => !e.bypass);
    if (!chain.length || ["all", "source", String(track)].includes(safeMode))
      continue;
    const onTrack = (n) => n.track === track;
    const notes = plan.notes.filter((n) => onTrack(n) && !n.frozen),
      regions = plan.regions.filter(onTrack);
    if (!notes.length && !regions.length) continue;
    if (chain.some((v) => !v.native && !enabledStates.has(stateKey(v))))
      throw Error(
        "音源・素材からトラック " +
          (track + 1) +
          " の挿入 FX を有効化してください",
      );
    const input = {
      ...plan,
      original: "",
      notes,
      regions,
      zones: plan.zones.filter(onTrack),
      channels: [],
      inserts: [],
      instruments: [],
    };
    const rendered = await renderFx(input, chain, track);
    next.notes = next.notes.filter((n) => !onTrack(n));
    next.regions = next.regions.filter((n) => !onTrack(n));
    next.regions.push(rendered);
  }
  return next;
}
async function renderFx(input, chain, track) {
  if (chain.some((v) => !v.native && !enabledStates.has(stateKey(v))))
    throw Error("音源・素材から出力 FX を有効化してください");
  const cacheKey = JSON.stringify([
    track,
    input,
    chain.map((v) => [stateKey(v), v.io, v.keyAudio]),
  ]);
  let task = insertCache.get(cacheKey);
  if (!task) {
    task = (async () => {
      const pcm = await request("strip", input);
      const frames = (pcm.byteLength - 44) / 4;
      const res = await fetch("/asset", { method: "POST", body: pcm });
      if (!res.ok) throw Error(await res.text());
      let id = await res.text();
      for (const v of chain) {
        const step = await plugin(
          v.native
            ? {
                action: "processor",
                kind: v.plugin,
                value: v.state,
                source: id,
              }
            : {
                action: "insert",
                ...(v.io
                  ? {
                      keyAudio: v.keyAudio,
                      input: v.io.input,
                      output: v.io.output,
                      level: v.io.level / 100,
                    }
                  : {}),
                plugin: v.plugin,
                state: v.state,
                source: id,
              },
        );
        if (step.result.frames !== frames)
          throw Error("FX 処理前後の長さが異なります");
        rememberLoad(v, step.result, frames / 44100);
        rememberLatency(v, step.result.latency);
        id = step.id;
      }
      return {
        id,
        length: frames,
        offset: 0,
        start: 0,
        track,
        gain: 1,
        pan: 0,
      };
    })();
    insertCache.set(cacheKey, task);
    if (insertCache.size > 16)
      insertCache.delete(insertCache.keys().next().value);
  }
  try {
    return await task;
  } catch (e) {
    insertCache.delete(cacheKey);
    throw e;
  }
}
let fxDestination = -1;
function insertPanel(target, current, select) {
  const menu = $("fxTarget");
  for (let id = -1; id <= 32; id++)
    menu.add(new Option(id < 0 ? "トラック" : id ? "Bus " + id : "Master", id));
  menu.value = fxDestination;
  menu.onchange = () => {
    fxDestination = +menu.value;
    soundPanel();
  };
  const prefix = fxDestination < 0 ? "" : "output_fx " + fxDestination + " ";
  const rows =
      (fxDestination < 0
        ? target.inserts
        : model.plan.outputFx[fxDestination]) ?? [],
    holder = $("insertList");
  const line = (v) =>
    prefix +
    [
      v.native ? "processor" : "insert",
      encodeURIComponent(v.plugin),
      v.state,
      +v.bypass,
      ...(v.io
        ? [v.io.source, v.io.tap, v.io.level, v.io.input, v.io.output]
        : []),
    ].join(" ");
  async function configure(v) {
    try {
      current();
      const name = v?.plugin ?? select.value;
      if (!name) throw Error("VST3 を選択してください");
      notice("エフェクトの設定後にプラグイン画面を閉じてください");
      const step = await plugin({
        action: "insert_editor",
        plugin: name,
        state: v?.state ?? "",
      });
      current();
      const entry = {
        plugin: name,
        state: step.id,
        bypass: v?.bypass ?? false,
        io: v?.io,
      };
      enableInstrument(entry);
      rememberLatency(entry, step.result.latency);
      if (v) replace(v.row, line(entry));
      else
        edit((l) =>
          l.splice(prefix ? l.length : target.end, 0, "  " + line(entry)),
        );
      soundPanel();
    } catch (e) {
      notice(e.message);
    }
  }
  const builtin = document.createElement("div");
  builtin.innerHTML =
    '<select><option value="limiter">リミッター 上限</option><option value="gain">ゲイン</option></select> <input type="number" min="-48" max="0" value="-1" style="width:68px"> dB <button>挿入</button>';
  holder.before(builtin);
  const [kind, value, add] = builtin.children;
  kind.onchange = () => (value.max = kind.value === "gain" ? 18 : 0);
  add.onclick = () => {
    try {
      current();
      if (!value.value || !value.checkValidity())
        throw Error("dB値を確認してください");
      edit((l) =>
        l.splice(
          prefix ? l.length : target.end,
          0,
          "  " + prefix + "processor " + kind.value + " " + value.value + " 0",
        ),
      );
      soundPanel();
    } catch (e) {
      notice(e.message);
    }
  };
  click("addInsert", () => configure(null));
  $("enableInserts").disabled = !rows.length;
  click("enableInserts", () => {
    try {
      current();
      rows.forEach(enableInstrument);
      refresh();
      soundPanel();
    } catch (e) {
      notice(e.message);
    }
  });
  rows.forEach((v, i) => {
    const el = document.createElement("p");
    const delay = insertLatencies.get(stateKey(v));
    el.textContent =
      i +
      1 +
      "　" +
      v.plugin +
      "　" +
      (v.native || enabledStates.has(stateKey(v)) ? "" : "未有効　") +
      (delay == null ? "" : "報告値 " + delay + " samples　");
    if (delay >= 882) {
      const info = document.createElement("details");
      info.className = "latencyInfo";
      const summary = document.createElement("summary");
      summary.textContent =
        "処理遅延 " + (delay / 44.1).toFixed(1) + " ms の影響と対処";
      info.append(
        summary,
        "通常再生と書き出しでは報告値をもとに事前処理で補正します。同期に問題がなければそのまま使えます。鍵盤の試奏はこの処理を通りません。ずれが気になる場合はバイパスで比較し、設定から先読みやオーバーサンプリングを下げてください。",
      );
      el.append(info);
    }
    function btn(text, fn, disabled = false) {
      const b = document.createElement("button");
      b.textContent = text;
      b.disabled = disabled;
      b.onclick = () => {
        try {
          current();
          fn();
        } catch (e) {
          notice(e.message);
        }
      };
      el.append(b);
    }
    if (v.native) {
      const db = document.createElement("input");
      db.type = "number";
      db.min = -48;
      db.max = v.plugin === "gain" ? 18 : 0;
      db.value = v.state;
      db.style.width = "65px";
      el.append(db, " dB ");
      btn("反映", () => {
        if (!db.value || !db.checkValidity())
          throw Error("dB値を確認してください");
        replace(v.row, line({ ...v, state: +db.value }));
        soundPanel();
      });
    } else {
      btn("設定", () => configure(v));
      const box = document.createElement("details");
      box.className = "busPorts";
      box.innerHTML =
        "<summary>VST3 入出力</summary>追加入力元 <select></select> <select><option value='pre'>フェーダー前</option><option value='post'>フェーダー後</option></select> <input type='number' min='0' max='200' style='width:65px'> %<br>入力 <select></select> 出力 <select></select> <button>端子を取得</button> <button>配線を反映</button><small></small>";
      const [src, tap, level, inp, out, probe, apply, status] = Array.from(
        box.children,
      ).filter((n) => !["SUMMARY", "BR"].includes(n.tagName));
      src.add(new Option("なし", "-"));
      for (const t of model.tracks)
        if (prefix || t !== target) src.add(new Option(t.name, t.name));
      for (let id = 1; id <= 32; id++)
        src.add(new Option("Bus " + id, "bus:" + id));
      src.value = v.io?.source ?? "-";
      tap.value = v.io?.tap ?? "post";
      level.value = v.io?.level ?? 100;
      for (let n = 0; n < 64; n++) {
        if (n) inp.add(new Option(n, n));
        out.add(new Option(n, n));
      }
      inp.value = v.io?.input || 1;
      out.value = v.io?.output || 0;
      src.onchange = () => (inp.disabled = src.value === "-");
      src.onchange();
      probe.onclick = async () => {
        try {
          current();
          if (!enabledStates.has(stateKey(v)))
            throw Error("先に挿入FXを有効化してください");
          const { result } = await plugin({
            action: "buses",
            plugin: v.plugin,
            state: v.state,
          });
          current();
          for (const [menu, ports, skip] of [
            [inp, result.inputs, 1],
            [out, result.outputs, 0],
          ]) {
            const old = menu.value;
            menu.replaceChildren();
            ports.forEach((port, n) => {
              if (n >= skip)
                menu.add(
                  new Option(
                    n + " · " + port.name + " (" + port.channels + "ch)",
                    n,
                  ),
                );
            });
            if (+old < ports.length) menu.value = old;
          }
          status.textContent =
            result.classId + (result.inputs.length < 2 ? " 追加入力なし" : "");
        } catch (e) {
          status.textContent = e.message;
        }
      };
      apply.onclick = () => {
        try {
          current();
          if (
            !level.value ||
            !level.checkValidity() ||
            !out.value ||
            (src.value !== "-" && !inp.value)
          )
            throw Error("配線とレベルを確認してください");
          const io =
            src.value === "-" && !+out.value
              ? undefined
              : {
                  source: src.value,
                  tap: tap.value,
                  level: +level.value,
                  input: src.value === "-" ? 0 : +inp.value,
                  output: +out.value,
                };
          if (replace(v.row, line({ ...v, io }))) soundPanel();
        } catch (e) {
          status.textContent = e.message;
        }
      };
      el.append(box);
    }
    btn(v.bypass ? "復帰" : "バイパス", () => {
      replace(v.row, line({ ...v, bypass: !v.bypass }));
      soundPanel();
    });
    for (const dir of [-1, 1]) {
      const other = rows[i + dir];
      btn(
        dir < 0 ? "↑" : "↓",
        () => {
          edit((l) => {
            patch(l, v.row, line(other));
            patch(l, other.row, line(v));
          });
          soundPanel();
        },
        !other,
      );
    }
    btn("削除", () => {
      replace(v.row, "");
      soundPanel();
    });
    holder.append(el);
  });
}

let stopPalette = () => {};
function voicePalette(target, current, index) {
  const box = $("voicePalette"),
    selected = $("soundChoice"),
    search = $("soundSearch");
  let library = getList("voiceLibrary"),
    ticket = 0,
    node;
  const original = {
    voice: target.voice,
    vst: target.vst,
    zones: target.zones,
  };
  const choices = () => [
    ...voices.map((name, voice) => ({ name, voice })),
    ...library,
  ];
  function refreshChoices() {
    selected.replaceChildren();
    choices().forEach(({ name, vst }, i) => {
      const label = name + (vst ? " · " + vst.plugin : "");
      if (label.toLowerCase().includes(search.value.toLowerCase()))
        selected.add(new Option(label, i));
    });
  }
  refreshChoices();
  search.oninput = refreshChoices;
  const pick = () => {
    const item = choices()[selected.value];
    if (!item) throw Error("音色を選択してください");
    return item;
  };
  stopPalette = () => {
    ticket++;
    node?.stop();
    node = null;
  };
  $("studio").addEventListener("close", stopPalette, { once: true });
  function action(id, fn) {
    click(id, async () => {
      try {
        current();
        await fn();
      } catch (e) {
        notice(e.message);
      }
    });
  }
  action("enableChoice", () => {
    const item = pick();
    if (!item.vst) throw Error("VST3の登録音色を選択してください");
    enableInstrument(item.vst);
    notice(item.vst.plugin + " を有効化しました");
  });
  action("saveSound", () => {
    const name = $("soundName").value.trim();
    if (!name) throw Error("登録名を入力してください");
    const copy = [...library, { name, ...original }];
    if (saveList("voiceLibrary", copy)) {
      library = copy;
      search.value = "";
      refreshChoices();
      selected.value = choices().length - 1;
      notice("音色を登録しました。素材と設定ファイルはこのPCを参照します");
    }
  });
  action("deleteSound", () => {
    pick();
    const i = +selected.value - voices.length;
    if (i < 0) throw Error("内蔵音色は削除できません");
    const next = library.filter((_, j) => i !== j);
    if (saveList("voiceLibrary", next)) {
      library = next;
      refreshChoices();
    }
  });
  function apply(lines, item) {
    if (!voices[item.voice]) throw Error("音色が見つかりません");
    const rows = [
      target.instrument,
      target.vst?.row,
      ...(target.zones ?? []).map((x) => x.row),
      ...(target.regions ?? [])
        .filter((x) => x.id === target.vst?.freeze)
        .map((x) => x.row),
    ];
    for (const row of rows) if (row != null) patch(lines, row, "");
    const body = [
      'instrument "' + voices[item.voice] + '"',
      ...(item.zones ?? []).map(zoneText),
    ];
    if (item.vst)
      body.push(
        "vst " +
          encodeURIComponent(item.vst.plugin) +
          " " +
          item.vst.state +
          " -",
      );
    if (body.some((line) => /[\r\n]/.test(line)))
      throw Error("登録内容が不正です");
    lines.splice(target.end, 0, ...body.map((line) => "  " + line));
  }
  $("testFactor").onchange = () => {
    $("chooseSound").disabled = $("testFactor").value !== "voice";
    stopPalette();
  };
  action("chooseSound", () => {
    const item = pick();
    stopPalette();
    if (edit((lines) => apply(lines, item))) soundPanel();
  });
  action("stopSound", stopPalette);
  for (const id of ["soundOriginal", "soundCandidate"])
    action(id, async () => {
      stopPalette();
      stop();
      unlock();
      const job = ticket,
        lines = model.lines.slice();
      const factor =
        id === "soundCandidate" ? $("testFactor").value : "original";
      const amount = +$("testAmount").value;
      if (factor === "voice") apply(lines, pick());
      if (
        ["pitch", "gain"].includes(factor) &&
        (!$("testAmount").value || !$("testAmount").checkValidity())
      )
        throw Error("比較値を確認してください");
      const plan = parse(lines.join("\n")).plan;
      const { start, stop: end } = p;
      if (
        !plan.notes.some(
          (n) => n.track === index && n.start < end && n.start + n.len > start,
        )
      )
        throw Error(
          "選択区間に発音対象がありません。ミュートも確認してください",
        );
      const tm = timeline(plan),
        to = Math.min(end, Math.ceil(tm.tick(tm.seconds(start) + 30)));
      const notes = plan.notes.filter((n) => n.track === index);
      if (factor === "pitch") {
        for (const n of notes) {
          if (n.frozen) throw Error("音域の比較にはフリーズを解除してください");
          n.pitch += amount;
          if (n.pitch < 0 || n.pitch > 127) throw Error("音域を超えています");
        }
      }
      const wav = await request("audio/" + start + "/" + to, {
        ...plan,
        notes,
        regions: plan.regions.filter(
          (r) => r.track === index && r.id === plan.freezes[index],
        ),
        instruments: plan.instruments.map((v, i) => (i === index ? v : null)),
        outputFx: {},
      });
      const audio = await ctx.decodeAudioData(wav);
      if (ticket !== job || box !== $("voicePalette")) return;
      current();
      node = ctx.createBufferSource();
      node.buffer = audio;
      const level = ctx.createGain();
      level.gain.value = factor === "gain" ? 10 ** (amount / 20) : 1;
      node.connect(level).connect(outputNode());
      node.start();
      notice((id === "soundCandidate" ? "候補" : "現在の音色") + "を試聴中");
    });
}

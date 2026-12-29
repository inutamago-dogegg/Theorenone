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
async function renderVoices(plan, auditionBank = null, auditionTrack = null, candidate = null) {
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
    const sf2 = v.plugin.startsWith("sf2:");
    const channels = new Map(
      (sf2 ? [] : (v.receives ?? [])).map((r) => [r.track, r.channel]),
    );
    const returns = sf2 ? [] : (v.returns ?? []).filter((r) => r.gain > 0);
    const events = plan.notes.filter(
      (n) => n.track === i || channels.has(n.track),
    );
    if (v.mainGain === 0 && !returns.length) continue;
    if (!events.length) continue;
    if (!(candidate && i === auditionTrack && stateKey(v) === stateKey(candidate)) &&
        !(sf2 && auditionBank && v.state === auditionBank &&
        (auditionTrack === null || auditionTrack === i)) && !enabledStates.has(stateKey(v)))
      throw Error(
        v.plugin +
          " を音源・素材で有効化してください。復旧モードでは内蔵音源を使えます",
      );
    const notes = events.map((n) => [
      tm.seconds(n.start),
      tm.seconds(n.start + n.len),
      n.pitch,
      n.vel,
      ...(channels.has(n.track)
        ? [n.detune ?? 0, channels.get(n.track)]
        : n.detune
          ? [n.detune]
          : []),
    ]);
    sendArticulation(notes, v);
    const duration = Math.min(
      900,
      plan.exportUntil ?? (notes.reduce((d, n) => Math.max(d, n[1]), 0) + 1),
    );
    const automation = pluginPoints(v.parameters, v.plugin, tm);
    const key = JSON.stringify([
      v.plugin,
      v.state,
      v.channel ?? 0,
      v.eventBus,
      v.output,
      returns.map((r) => r.bus),
      notes,
      automation,
      duration,
    ]);
    let task = instrumentCache.get(key);
    if (!task) {
      task = (async () => {
        const began = performance.now();
        let id, extra;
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
            returns: returns.map((r) => r.bus),
            automation,
            plugin: v.plugin,
            state: v.state,
            notes,
            duration,
          });
          rememberLoad(v, data.result, duration);
          id = data.id;
          extra = data.result.returns;
        }
        instrumentCosts.set(v.state, {
          elapsed: Math.round(performance.now() - began),
          duration,
        });
        return { id, extra };
      })();
      instrumentCache.set(key, task);
      if (instrumentCache.size > 32)
        instrumentCache.delete(instrumentCache.keys().next().value);
    }
    let id, extra;
    try {
      ({ id, extra } = await task);
    } catch (e) {
      instrumentCache.delete(key);
      throw e;
    }
    next.notes = next.notes.filter((n) => n.track !== i);
    for (const r of returns) {
      if (!extra?.[r.bus]) throw Error("追加出力を取得できませんでした");
      next.regions.push({
        id: extra[r.bus],
        track: r.track,
        start: 0,
        offset: 0,
        length: Math.round(duration * 44100),
        gain: r.gain,
        pan: r.pan,
      });
    }
    next.regions.push({
      id,
      track: i,
      start: 0,
      offset: 0,
      length: Math.round(duration * 44100),
      gain: events.find((n) => n.track === i)?.gain ?? v.mainGain,
      pan: events.find((n) => n.track === i)?.pan ?? v.mainPan,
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
      " 目盛　" +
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
        throw Error("「楽器を読み込む」を押してから、もう一度試してください");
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
        '<p>検索 <input id="searchParam"> <select id="param" style="max-width:230px"></select></p><p>位置（四分音符＝960目盛） <input id="paramTick" type="number" min="0"> 正規化した値 % <input id="paramValue" type="number" step="0.01" min="0" max="100"><button id="setParam">制御点を反映</button></p>';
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
  menu.add(new Option(trackLabel(target), -1));
  menu.add(new Option("曲全体", 0));
  for (let id = 1; id <= 32; id++) menu.add(new Option("バス " + id, id));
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
  $("chainRow").hidden = !rows.length;
  $("saveChain").onclick = () => {
    try {
      current();
      const name = $("chainName").value.trim();
      if (!name) throw Error("並びの名前を入力してください");
      const entries = getList("insertChains");
      if (entries.some((c) => c.name === name))
        throw Error("同じ名前の並びがあります。別の名前にしてください");
      const effects = rows.map(({ row, ...v }) => v);
      if (saveList("insertChains", [{ name, effects }, ...entries])) {
        $("indexSearch").value = name;
        document.querySelector('[data-sound="3"]')?.click();
        $("soundIndex").open = true;
        $("indexSearch").dispatchEvent(new Event("input"));
      }
    } catch (e) {
      notice(e.message);
    }
  };
  $("soundIndex").addEventListener("applyChain", ({ detail }) => {
    current();
    if (detail.effects.length + rows.length > 16)
      return notice("挿入できるのは16段までです");
    if (
      edit((lines) =>
        lines.splice(
          prefix ? lines.length : target.end,
          0,
          ...detail.effects.map((v) => "  " + line(v)),
        ),
      )
    )
      soundPanel();
    else notice($("status").textContent);
  });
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
    '<select><option value="limiter">リミッター 上限</option><option value="gain">ゲイン</option></select> <input type="number" min="-48" max="0" value="-1" style="width:68px"> dB <button>足す</button>';
  $("fxAdd").before(builtin);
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
  $("enableInserts").disabled = !rows.some(v => !v.native);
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
      ({limiter:"リミッター 上限",gain:"ゲイン"}[v.native ? v.plugin : ""] ?? v.plugin) +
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
        "再生と書き出しでは補正されます。鍵盤で弾くと遅れるときは、プラグインの先読みやオーバーサンプリングを下げてください。",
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
      db.setAttribute("aria-label", "dB");
      db.onchange = () => {
        try {
          current();
          if (!db.value || !db.checkValidity())
            throw Error("dB値を確認してください");
          replace(v.row, line({ ...v, state: +db.value }));
          soundPanel();
        } catch (e) {
          notice(e.message);
        }
      };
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
        if (prefix || t !== target) src.add(new Option(trackLabel(t), t.name));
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
    btn(v.bypass ? "バイパスを解除" : "バイパス", () => {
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

let stopPalette = () => {}, voiceSample, palettePlaying = false;
function stopVoiceSample() {
  voiceSample?.node?.stop();
  voiceSample = null;
}
function voiceSampleToggle(before) {
  const label = document.createElement("label");
  label.style.cssText = "display:flex;align-items:center;gap:6px;margin:4px 0";
  label.innerHTML = '<input type="checkbox" data-voice-sample style="flex:none;width:auto;margin:0">音色を選んだら鳴らす';
  before.before(label);
  const toggle = label.firstChild;
  toggle.checked = localStorage.voiceSample !== "off";
  toggle.onchange = () => {
    localStorage.voiceSample = toggle.checked ? "on" : "off";
    for (const box of document.querySelectorAll("[data-voice-sample]"))
      box.checked = toggle.checked;
    if (!toggle.checked) stopVoiceSample();
  };
  return toggle;
}
function bindVoiceSample(menu, pick, before = menu) {
  const toggle = voiceSampleToggle(before);
  menu.addEventListener("change", () => {
    stopVoiceSample();
    if (!toggle.checked || playing || palettePlaying || menu.selectedIndex < 0) return;
    const item = pick();
    if (!item) return;
    checkRecordedSounds([item]);
    voiceSample = { item };
    preview(drumVoice(item.voice) ? 38 : 60, 96, null, 0, item.voice, voiceSample);
  });
}
function applyComparison(lines, target, factor, amount, place) {
  if (!Number.isInteger(amount) || amount < -24 || amount > 12 || !amount)
    throw Error("変更量を確認してください");
  if (factor === "gain") {
    if (target.inserts?.length >= 16) throw Error("エフェクトに空きがありません");
    lines.splice(target.end, 0, "  processor gain " + amount + " 0");
    return;
  }
  const places = place ? [place] : target.places;
  for (const item of places) {
    if (item.section) throw Error("小節を指定した配置で音域を変更できます");
    const transpose = (item.transpose ?? 0) + amount;
    if (Math.abs(transpose)>127) throw Error("音域を超えています");
    const line = placeText({...item,transpose},item.bar);
    if (item.implicit) lines.splice(item.row,0,"  "+line);
    else patch(lines,item.row,line);
  }
}
function applyBarGain(lines, target, start, end, amount) {
  // A first point also sets the value before it. Preserve the original lead-in.
  if ([target.clipPoints, target.macroPoints].some(list => list?.some(pt => pt.lane === 0)))
    throw Error("クリップやマクロで音量を調整中です。エフェクトで音量の変化を確認してください");
  const points = (target.automation ?? []).filter(pt => pt.lane === 0);
  if (points.some(pt => pt.curve !== 1))
    throw Error("音量の曲線があります。エフェクトで音量の変化を編集してください");
  const original = at => Math.round(100 * ((points.findLast(pt => pt.tick <= at) ?? points[0])?.value ?? 1));
  const changes = new Map();
  if (start && (!points.length || points[0].tick >= start)) changes.set(0, original(0));
  for (const at of [start, ...points.filter(pt => pt.tick > start && pt.tick < end).map(pt => pt.tick)]) {
    const level = Math.round(original(at) * 10 ** (amount / 20));
    if (level > 200) throw Error("音量が200%を超えます。上げ幅を小さくしてください");
    changes.set(at, level);
  }
  if (!points.some(pt => pt.tick === end)) changes.set(end, original(end));
  for (const [at, value] of [...changes].reverse()) {
    const next = points.find(pt => pt.tick >= at);
    const line = "level " + at + " " + value + " 1";
    if (next?.tick === at) patch(lines, next.row, line);
    else lines.splice(next?.row ?? target.end, 0, "  " + line);
  }
}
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
    ...voices.map((_, voice) => ({ name:voiceLabel(voice), voice })),
    ...library,
  ];
  function refreshChoices() {
    selected.replaceChildren();
    choices().forEach(({ name, vst }, i) => {
      const label = name + (vst ? " · " + vst.plugin : "");
      if ((label + (i < voices.length ? " " + voices[i] + " " + (recordedVoices[i-13]?.group ?? "") : "")).toLowerCase().includes(search.value.toLowerCase()))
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
  bindVoiceSample(selected, pick);
  stopPalette = () => {
    stopVoiceSample();
    palettePlaying = false;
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
    if (saveList("voiceLibrary", copy, library)) {
      library = getList("voiceLibrary");
      search.value = "";
      refreshChoices();
      selected.value = choices().length - 1;
      notice("音色を登録しました。素材と設定ファイルはこのPCから読み込みます");
    }
  });
  action("deleteSound", () => {
    pick();
    const i = +selected.value - voices.length;
    if (i < 0) throw Error("内蔵音色は削除できません。登録した音色を選んでください");
    const next = library.filter((_, j) => i !== j);
    if (saveList("voiceLibrary", next, library)) {
      library = getList("voiceLibrary");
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
  const scope = document.createElement("span");
  scope.hidden = true;
  scope.innerHTML = '<label><input type="checkbox" id="barGain">選んだ小節だけ</label> <span hidden id="gainBars"><label>開始小節 <input id="gainFirst" type="number" min="1" style="width:6em"></label> <label>終了小節 <input id="gainLast" type="number" min="1" style="width:6em"></label>（終了を含む・1%刻み、上限200%）</span>';
  $("testAmount").after(scope);
  $("gainFirst").value = Math.floor(model.grid.number(p.start));
  $("gainLast").value = Math.ceil(model.grid.number(p.stop))-1;
  scope.oninput = describeComparison;
  function range() {
    if ($("testFactor").value !== "gain" || !$("barGain").checked) return null;
    const first = +$("gainFirst").value, last = +$("gainLast").value;
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first ||
        last > Math.ceil(model.grid.number(model.plan.end))-1 || model.grid.at(last+1)>20000000)
      throw Error("曲の中で開始小節から終了小節までを指定してください");
    return [model.grid.at(first), model.grid.at(last+1)];
  }
  function describeComparison() {
    stopPalette();
    const factor = $("testFactor").value, amount = Number($("testAmount").value);
    const gain = factor === "gain";
    scope.hidden = !gain;
    const limited = gain && $("barGain").checked;
    $("gainBars").hidden = !limited;
    const label = trackLabel(target) +
      (limited ? " "+$("gainFirst").value+"〜"+$("gainLast").value+"小節" : !gain && onlyHere ? "「"+p.name+"」" : "全体");
    $("chooseSound").textContent = factor === "voice" ? "この音色にする" :
      label + (gain ? "の音量を" : "の音域を") + Math.abs(amount) +
      (gain ? " dB" : "半音") + (amount < 0 ? "下げる" : "上げる");
    const section = factor === "pitch" && (onlyHere ? [p] : target.places).some(item => item.section);
    if (section) $("chooseSound").textContent = "セクション配置は音域の試聴のみ";
    $("chooseSound").disabled = section || (factor !== "voice" && (!amount || !$("testAmount").checkValidity()));
  }
  $("testFactor").onchange = $("testAmount").oninput = describeComparison;
  describeComparison();
  action("chooseSound", () => {
    const factor = $("testFactor").value;
    stopPalette();
    if (factor === "pitch" && model.plan.freezes[index]) throw Error("フリーズを解除してください");
    const bars = range();
    if (edit(lines => bars ? applyBarGain(lines,target,...bars,Number($("testAmount").value)) :
      factor === "voice" ? apply(lines,pick()) :
      applyComparison(lines,target,factor,Number($("testAmount").value),onlyHere ? p : null))) soundPanel();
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
      const bars = range();
      if (bars && factor === "gain") applyBarGain(lines,target,...bars,amount);
      const plan = parse(lines.join("\n")).plan;
      const [start,end] = bars ?? [p.start,p.stop];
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
      palettePlaying = true;
      try {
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
      level.gain.value = factor === "gain" && !bars ? 10 ** (amount / 20) : 1;
      node.connect(level).connect(outputNode());
      node.onended = () => { if (ticket === job) palettePlaying = false; };
      node.start();
      notice((id === "soundCandidate" ? "変更案" : "変更前") + "を試聴中");
      } catch (e) {
        if (ticket === job) palettePlaying = false;
        throw e;
      }
    });
}

// Store only measurements and labels. Files stay in the chosen folders.
const indexedSounds = new Map();
function soundIndex(current, plugins) {
  const box = $("soundIndex"),
    menu = $("indexMatches"),
    search = $("indexSearch"),
    report = $("indexReport");
  let task,
    visible = [],
    preview,
    db;
  const compare = $("indexReference");
  let references = [];
  function candidates(ids=[]) {
    let selected = compare.value === "" ? null : references[+compare.value]?.uuid;
    if (selected?.startsWith("legacy-")) selected=ids[+selected.slice(7)] ?? selected;
    compare.options.length = 1;
    references = Moments.all().filter(r => r.profile?.length === 4);
    references.forEach((r,i) => {
      compare.add(new Option(r.name+" "+(r.a/44100).toFixed(2)+"秒 "+r.impression,i));
      if (r.uuid === selected) compare.value = String(i);
    });
  }
  candidates();
  Moments.subscribe(ids => {
    if (box !== $("soundIndex")) return false;
    candidates(ids);
    refresh();
  });
  compare.onchange = refresh;
  function store() {
    return (db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open("theorenone-sound-index", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("analysis");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => resolve(req.result);
    }));
  }
  async function record(key, value) {
    const table = (await store())
      .transaction("analysis", value === undefined ? "readonly" : "readwrite")
      .objectStore("analysis");
    return new Promise((resolve, reject) => {
      const req =
        value === undefined
          ? table.get(key)
          : value === null
            ? table.delete(key)
            : table.put(value, key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  const audio = /\.(wav|mp3|m4a|flac|ogg|opus|aac)$/i;
  function show() {
    const item = visible[menu.selectedIndex];
    $("chainRemove").disabled = !item?.chain;
    $("indexTags").value = item?.tags ?? "";
    $("indexTags").disabled = $("indexSave").disabled = !item?.file;
    $("indexListen").disabled = !audio.test(item?.path);
    $("indexUse").disabled = !item;
    $("indexUse").textContent = item?.chain
      ? "挿入先の末尾に追加"
      : item?.project
        ? "プロジェクトを開く"
        : audio.test(item?.path)
          ? "現在位置に配置"
          : "音源欄で選択";
    $("indexInfo").textContent = item
      ? [item.path, item.summary ?? "解析値なし", item.tags]
          .filter(Boolean)
          .join(" ／ ")
      : "";
  }
  function refresh() {
    if (!box.isConnected || box !== $("soundIndex")) return;
    const terms = search.value.normalize("NFKC").toLowerCase().split(/\s+/);
    const previous = visible[menu.selectedIndex]?.path;
    visible = [];
    menu.replaceChildren();
    function add(item) {
      const data = [item.path, item.tags, item.summary]
        .join(" ")
        .normalize("NFKC")
        .toLowerCase();
      if (terms.every((t) => data.includes(t))) {
        menu.add(
          new Option(item.path, visible.length, false, item.path === previous),
        );
        visible.push(item);
      }
    }
    [...voices.map((_, voice) => ({ name:voiceLabel(voice), voice })), ...getList("voiceLibrary")].forEach(
      (sound, voice) =>
        add({
          voice,
          sound,
          path: "音色 / " + sound.name + (sound.vst ? " / " + sound.vst.plugin : ""),
        }),
    );
    const chains = getList("insertChains");
    for (const chain of chains)
      add({
        chain,
        chains,
        path: "FX / " + chain.name,
        summary: chain.effects
          .map((v) => v.plugin + (v.bypass ? " (無効)" : ""))
          .join(" → "),
      });
    for (const option of plugins.options)
      if (option.value)
        add({ plugin: option.value, path: "VST3 / " + option.text });
    if (compare.value === "") {
      for (const item of indexedSounds.values()) add(item);
    } else {
      visible = [];
      menu.replaceChildren();
      const ref = references[+compare.value].profile;
      const matches = [];
      for (const item of indexedSounds.values()) {
        if (!item.profile) continue;
        const diff = item.profile.map((x, i) => x - ref[i]);
        const label = diff
          .map(
            (d, i) =>
              ["低域", "中域", "高域", "広がり"][i] +
              (d > 0 ? "+" : "") +
              Math.round(100 * d) +
              "pt",
          )
          .join(" ");
        matches.push({
          ...item,
          original: item,
          summary: item.summary + " ／ 参考との差 " + label,
          distance: Math.hypot(...diff),
        });
      }
      matches.sort((a, b) => a.distance - b.distance).forEach(add);
    }
    if (menu.options.length && menu.selectedIndex < 0) menu.selectedIndex = 0;
    show();
  }
  function stop() {
    task?.abort();
    task = null;
    preview?.stop();
    preview = null;
  }
  $("studio").addEventListener("close", stop, { once: true });
  box.ontoggle = () => {
    if (box.open) refresh();
    else stop();
  };
  search.oninput = refresh;
  menu.onchange = show;
  bindVoiceSample(menu, () => visible[menu.selectedIndex]?.sound);
  $("indexStop").onclick = () => {
    stopVoiceSample();
    stop();
    report.textContent = "停止しました";
  };
  function handle(id, fn) {
    $(id).onclick = async () => {
      try {
        current();
        await fn(visible[menu.selectedIndex]);
      } catch (e) {
        report.textContent = e.message;
      }
    };
  }
  $("indexFiles").onchange = (event) => {
    stop();
    for (const file of event.target.files) {
      const path = file.webkitRelativePath || file.name;
      const project = /\.(theo|theopack|midi?|musicxml|dawproject)$/i.test(
        path,
      );
      if (!project && !audio.test(path) && !/\.(vstpreset|sf2)$/i.test(path))
        continue;
      const key = JSON.stringify([
        "flux/2",
        path,
        file.size,
        file.lastModified,
      ]);
      indexedSounds.set(path, { file, path, key, project });
    }
    event.target.value = "";
    refresh();
    $("indexAnalyze").click();
  };
  async function decode(file) {
    if (file.size > 128 * 1024 * 1024) throw Error("解析サイズ上限超過");
    return new OfflineAudioContext(2, 1, 44100).decodeAudioData(
      await file.arrayBuffer(),
    );
  }
  handle("indexAnalyze", async () => {
    stop();
    const active = (task = new AbortController());
    let done = 0,
      hit = 0,
      failed = 0;
    const tags = await personalRecords.tags();
    for (const item of indexedSounds.values()) {
      if (task !== active || !box.isConnected) return;
      try {
        const cached = await record(item.key);
        if (cached) Object.assign(item, cached);
        item.tags = tags.get(item.key) ?? (typeof cached?.tags === "string"
          ? personalRecords.legacyTag(item.key, cached.tags) : "") ?? "";
        if (cached?.summary) hit++;
        else if (audio.test(item.path)) {
          if (playing) {
            report.textContent =
              "再生中は解析を休止します。停止後に再開してください";
            return;
          }
          const buf = await decode(item.file);
          if (task !== active || !box.isConnected) return;
          const a = await analyzeClip(
            buf,
            0,
            Math.min(buf.length, 44100 * 15),
            active.signal,
            null,
            "energy",
          );
          if (task !== active) return;
          item.profile = a.profile;
          const top = Math.max(...a.envelope),
            onset = a.envelope.findIndex((x) => x >= top * 0.1),
            crest = a.envelope.indexOf(top);
          const scale = (Math.min(15, buf.duration) * 1000) / a.envelope.length;
          const decay = a.envelope.findIndex(
            (x, i) => i > crest && x < top * 0.1,
          );
          item.summary = [
            buf.duration.toFixed(2) + "秒",
            top
              ? "開始からピーク " + Math.round((crest - onset) * scale) + "ms"
              : "無音",
            decay > 0
              ? "ピーク後−20dB " + Math.round((decay - crest) * scale) + "ms"
              : "減衰不明",
            a.root && a.confidence > 0.25 ? "推定 " + a.root : "音高不明",
            a.bpm ? "推定 " + a.bpm + " BPM" : "拍不明",
            "RMS " + (20 * Math.log10(a.rms + 1e-9)).toFixed(1) + " dBFS",
            "広がり " + Math.round(a.width * 100) + "%",
          ].join(" · ");
          await record(item.key, {
            summary: item.summary,
            ...(cached && Object.hasOwn(cached, "tags") ? {tags:cached.tags} : {}),
            profile: item.profile,
          });
        }
      } catch (e) {
        if (task !== active) return;
        item.summary = e.message;
        failed++;
      }
      if (task !== active) return;
      report.textContent =
        ++done +
        " / " +
        indexedSounds.size +
        " 件　キャッシュ " +
        hit +
        " 件　解析失敗 " +
        failed +
        " 件";
      if (done % 20 === 0) refresh();
    }
    refresh();
  });
  handle("indexSave", async (item) => {
    item = item.original ?? item;
    const tags = $("indexTags").value;
    try { await personalRecords.setTags(item.key, tags); }
    catch {
      $("indexTags").value = item.tags ?? "";
      throw Error(personalRecords.failure);
    }
    item.tags = tags;
    refresh();
  });
  handle("indexClear", async () => {
    stop();
    await personalRecords.clearTags(indexedSounds.values());
    for (const item of indexedSounds.values()) {
      const old = await record(item.key);
      await record(item.key, old && Object.hasOwn(old, "tags") ? {tags:old.tags} : null);
    }
    indexedSounds.clear();
    refresh();
    report.textContent = "選択したフォルダーの索引を解除しました";
  });
  handle("indexListen", async (item) => {
    stop();
    const active = (task = new AbortController());
    const buf = await decode(item.file);
    if (task !== active || !box.isConnected) return;
    unlock();
    await ctx.resume();
    if (task !== active) return;
    preview = ctx.createBufferSource();
    preview.buffer = buf;
    preview.connect(ctx.destination);
    preview.start(0, 0, Math.min(15, buf.duration));
  });
  handle("chainRemove", (item) => {
    if (
      saveList(
        "insertChains",
        item.chains.filter((c) => c !== item.chain),
        item.chains,
      )
    )
      refresh();
  });
  handle("indexUse", async (item) => {
    stop();
    if (item.chain) {
      box.dispatchEvent(new CustomEvent("applyChain", { detail: item.chain }));
    } else if (item.voice != null) {
      $("soundSearch").value = "";
      $("soundSearch").dispatchEvent(new Event("input"));
      $("soundChoice").value = item.voice;
      $("voicePalette").open = true;
    } else if (item.plugin) {
      plugins.value = item.plugin;
      plugins.dispatchEvent(new Event("change"));
    } else if (item.project) {
      $("studio").close();
      await openProjectFile(item.file);
    } else if (audio.test(item.path)) {
      await insertAudioFiles([item.file]);
      soundPanel();
    } else {
      const input = $(/\.sf2$/i.test(item.path) ? "fontFile" : "preset"),
        dt = new DataTransfer();
      dt.items.add(item.file);
      input.files = dt.files;
      input.dispatchEvent(new Event("change"));
    }
  });
  plugins.addEventListener("indexReady", refresh);
  refresh();
}

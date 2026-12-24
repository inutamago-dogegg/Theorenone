// Only states enabled in this session can cause third-party code to be loaded.
const enabledStates = new Set(),
  instrumentCache = new Map(),
  instrumentCosts = new Map();
function stateKey(v) {
  return JSON.stringify([v.plugin, v.state]);
}
function enableInstrument(v) {
  enabledStates.add(stateKey(v));
}
async function prepareInstruments(plan) {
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
    ]);
    const duration = Math.min(
      900,
      notes.reduce((d, n) => Math.max(d, n[1]), 0) + 1,
    );
    const key = JSON.stringify([v.plugin, v.state, notes]);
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
            plugin: v.plugin,
            state: v.state,
            notes,
            duration,
          });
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

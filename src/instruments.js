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
    const automation = pluginPoints(v.parameters, v.plugin, tm);
    const key = JSON.stringify([
      v.plugin,
      v.state,
      v.channel ?? 0,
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
            automation,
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

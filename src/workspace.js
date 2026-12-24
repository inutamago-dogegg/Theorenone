const panelWindows = new Map();
function detachedElement(id) {
  for (const { d } of panelWindows.values()) {
    if (d.id === id) return d;
    const child = d.ownerDocument.getElementById(id);
    if (child && d.contains(child)) return child;
  }
  return null;
}
function collectPanel(d) {
  const entry = panelWindows.get(d.id);
  if (!entry) return;
  panelWindows.delete(d.id);
  entry.placeholder.replaceWith(d);
  d.classList.remove("detached");
  entry.button.textContent = "別窓";
  if (!entry.child.closed) entry.child.close();
}
function collectPanels() {
  for (const { d } of [...panelWindows.values()]) collectPanel(d);
}
function separatePanel(d, button) {
  if (panelWindows.has(d.id)) {
    collectPanel(d);
    saveLayout();
    return;
  }
  const child = window.open("", "_blank", "popup,width=620,height=720");
  if (!child)
    return msg("別ウィンドウを開けません。パネルを閉じて開き直してください");
  const doc = child.document;
  doc.title =
    "Theorenone · " + (d.id === "editor" ? "Code" : $("workspace").value);
  doc.head.append(document.querySelector("style").cloneNode(true));
  const style = doc.createElement("style");
  style.textContent =
    "body{display:block}dialog.detached[open]{inset:0!important;width:100%!important;height:100%!important;max-width:none!important;max-height:none!important} .dockHandle button:not(.windowButton){display:none}";
  doc.head.append(style);
  if (document.documentElement.dataset.theme)
    doc.documentElement.dataset.theme = document.documentElement.dataset.theme;
  floatPanel(d, null);
  d.classList.remove("wide");
  d.classList.add("detached");
  const placeholder = document.createComment(d.id);
  d.before(placeholder);
  panelWindows.set(d.id, { d, child, button, placeholder });
  button.textContent = "戻す";
  doc.body.append(d);
  child.addEventListener("pagehide", () => collectPanel(d), { once: true });
  child.addEventListener("keydown", (e) => {
    if (e.key === "Escape") collectPanel(d);
  });
  saveLayout();
}
window.addEventListener("pagehide", collectPanels);
let cancelDockDrag = null;
let docking = false;
const logs = [];
function logStatus(message, level) {
  message = String(message);
  level ??= /失敗|できません|エラー|切断|不正|Error|上限|必要です/.test(message)
    ? "Error"
    : /ください|見つかりません|停止中|注意|遅延|不足/.test(message)
      ? "Warning"
      : /候補|試せます|推奨/.test(message)
        ? "Suggestion"
        : "Info";
  $("status").dataset.level = level;
  $("status").textContent = message;
  if (message !== logs[0]?.message || level !== logs[0]?.level)
    logs.unshift({ at: new Date().toLocaleTimeString(), message, level });
  if (logs.length > 150) logs.pop();
  const warnings = logs.filter(
    (x) => x.level === "Warning" || x.level === "Error",
  ).length;
  $("console").textContent =
    "ログ " + logs.length + (warnings ? " ⚠ " + warnings : "");
  if ($("logEntries") && $("studio")?.open) renderLog();
}
function renderLog() {
  const box = $("logEntries"),
    filter = $("filterLog").value.toLowerCase(),
    level = $("logLevel").value;
  box.replaceChildren();
  for (const item of logs) {
    if (
      (level && item.level !== level) ||
      !item.message.toLowerCase().includes(filter)
    )
      continue;
    const p = document.createElement("p");
    p.textContent = item.at + "　" + item.level + "　" + item.message;
    if (item.level === "Error" || item.level === "Warning")
      p.style.fontWeight = "bold";
    box.append(p);
  }
}
function diagnostics() {
  panel(
    "コンソール",
    '<p>音声出力 <select id="speaker"></select> <button id="chooseSpeaker">機器を選択</button></p><p>再生レート <select id="playRate"><option>44100</option><option>48000</option><option>88200</option><option>96000</option></select> Hz</p><button id="reconnect">音声出力に再接続</button><p><button id="scanKeyboard">MIDI 鍵盤を検出</button><select id="keyboardInput"></select> <button id="allOff">全離鍵</button></p><small>鍵盤は内蔵音源またはサンプラーの試奏用です。演奏は記録しません。</small><details id="nativeOut"></details><div id="routingIssues"></div><details id="layoutOptions"></details><p><select id="logLevel"><option value="">すべて</option><option>Error</option><option>Warning</option><option>Suggestion</option><option>Info</option></select><input type="search" id="filterLog" placeholder="ログ内を検索"></p><div id="logEntries"></div>',
  );
  devicePanel();
  hardwarePanel();
  layoutOptions();
  $("playRate").value = localStorage.playRate || "48000";
  speakerPanel();
  click("reconnect", async () => {
    const id = $("speaker").value,
      rate = $("playRate").value;
    let next;
    try {
      next = new AudioContext({
        sampleRate: +rate,
        latencyHint: "interactive",
      });
      if (id) await next.setSinkId(id);
      await next.resume();
      localStorage.setItem("outputRate:" + id, rate);
      localStorage.playRate = rate;
      localStorage.outputId = id;
    } catch (e) {
      if (next) await next.close();
      notice("出力先を変更できません。" + e.message);
      return;
    }
    const resume = playing,
      old = ctx;
    releaseKeys();
    stop();
    meters = [];
    ctx = next;
    try {
      if (resume) start();
      notice("音声出力を再接続しました");
    } catch (e) {
      notice(e.message);
    }
    if (old && old.state !== "closed") await old.close();
  });
  for (const [index, t] of model.tracks.entries()) {
    let reason = t.mute
      ? "ミュート中"
      : t.gain === 0
        ? "音量が 0"
        : t.route?.bus_gain === 0
          ? "バス " + t.route.bus + " が無音"
          : !t.solo && model.tracks.some((x) => x.solo)
            ? "他のトラックがソロ"
            : "";
    if (!reason) continue;
    let link = document.createElement("button");
    link.textContent = t.name + "　" + reason + "　設定へ";
    link.onclick = () => {
      ti = index;
      pi = 0;
      selected = -1;
      draw();
      $("studio").close();
      if (t.route?.bus_gain === 0) fxPanel();
      else workspace("Mix");
    };
    $("routingIssues").append(link);
  }
  const chains = [
    ...model.tracks.map((t, i) => [i, -1, t.inserts ?? []]),
    ...Object.entries(model.plan.outputFx ?? {}).map(([id, rows]) => [
      ti,
      +id,
      rows,
    ]),
  ];
  const loads = [];
  for (const [i, dest, entries] of chains) {
    const track = model.tracks[i];
    for (const v of [
      ...(dest < 0 && track.vst ? [track.vst] : []),
      ...entries,
    ]) {
      const cost = workerLoads.get(stateKey(v));
      if (!cost) continue;
      loads.push({ i, dest, v, ...cost });
    }
  }
  if (loads.length) {
    const box = document.createElement("details"),
      summary = document.createElement("summary");
    box.id = "cpuReport";
    summary.textContent = "音源・FX の CPU 処理時間";
    box.append(
      summary,
      "直近の同じ設定でのワーカー CPU 時間 ÷ 音声の長さ。読込を含む参考値です。キャッシュ再生時や PC 全体の使用率とは異なります。",
    );
    for (const cost of loads.sort((a, b) => b.ratio - a.ratio)) {
      const btn = document.createElement("button");
      btn.textContent =
        (cost.dest < 0
          ? model.tracks[cost.i].name
          : cost.dest
            ? "Bus " + cost.dest
            : "Master") +
        " · " +
        cost.v.plugin +
        "　" +
        cost.cpu.toFixed(2) +
        "秒 / " +
        cost.duration.toFixed(2) +
        "秒　" +
        (cost.ratio * 100).toFixed(1) +
        "%" +
        (cost.ratio >= 1 ? "　負荷大" : "");
      btn.onclick = () => {
        select(cost.i, 0);
        fxDestination = cost.dest;
        soundPanel();
      };
      box.append(document.createElement("br"), btn);
    }
    $("routingIssues").append(box);
  }
  for (const [i, destination, rows] of chains) {
    for (const entry of rows) {
      const samples = insertLatencies.get(stateKey(entry));
      if (!(samples >= 882) || entry.bypass) continue;
      const link = document.createElement("button");
      link.textContent =
        (destination < 0
          ? model.tracks[i].name
          : destination
            ? "Bus " + destination
            : "Master") +
        "　" +
        entry.plugin +
        "　" +
        (samples / 44.1).toFixed(1) +
        " ms　遅延の詳細";
      link.onclick = () => {
        select(i, 0);
        fxDestination = destination;
        soundPanel();
        for (const info of document.querySelectorAll(".latencyInfo"))
          info.open = true;
        document
          .querySelector(".latencyInfo")
          ?.scrollIntoView({ block: "center" });
      };
      $("routingIssues").append(link);
    }
  }
  $("filterLog").oninput = $("logLevel").onchange = renderLog;
  renderLog();
}
function mixView() {
  let rack = $("rack");
  rack.replaceChildren();
  model.tracks.forEach((t, i) => {
    let strip = document.createElement("div");
    strip.className = "strip";
    strip.style.borderTop = "6px solid " + trackPaint(i);
    strip.innerHTML =
      "<b>" +
      t.name +
      '</b><p></p><div class="stripMeters"><meter aria-label="左ピーク" min="-60" max="6" value="-60" high="0" style="width:95%"></meter><meter aria-label="右ピーク" min="-60" max="6" value="-60" high="0" style="width:95%"></meter></div><small>VOLUME</small><p><input aria-label="音量" type="range" min="0" max="150" value="' +
      t.gain +
      '"><output>' +
      t.gain +
      '</output></p><small>PAN</small><p><input aria-label="定位" type="range" min="-100" max="100" value="' +
      t.pan +
      '"><output>' +
      t.pan +
      "</output></p>";
    strip.querySelector("b").textContent = t.meta?.display_name || t.name;
    strip.querySelector("b").title = [t.name, t.meta?.role, t.meta?.memo]
      .filter(Boolean)
      .join("\n");
    strip.querySelector("p").textContent =
      t.vst?.plugin ?? (t.zones ? "Sampler" : voices[t.voice]);
    strip.querySelectorAll("input").forEach((slider, k) => {
      slider.oninput = () => (slider.nextSibling.value = slider.value);
      slider.onchange = () => mix(t, { [k ? "pan" : "gain"]: +slider.value });
    });
    for (let [text, fn, on] of [
      ["M", () => mix(t, { mute: 1 - t.mute }), t.mute],
      ["S", () => mix(t, { solo: 1 - t.solo }), t.solo],
      [
        "FX",
        () => {
          ti = i;
          pi = 0;
          draw();
          fxPanel();
        },
        !!(t.fx || t.tone),
      ],
      [
        "音源",
        () => {
          ti = i;
          pi = 0;
          draw();
          soundPanel();
        },
        !!t.vst,
      ],
    ]) {
      let button = document.createElement("button");
      button.textContent = text;
      button.onclick = fn;
      button.classList.toggle("on", !!on);
      strip.append(button);
    }
    rack.append(strip);
  });
}
function floatPanel(d, rect) {
  d.classList.toggle("floating", !!rect);
  const button = d.querySelector(".floatToggle");
  if (button) button.textContent = rect ? "固定" : "浮動";
  if (!rect) {
    for (const key of ["left", "top", "width", "height"])
      d.style.removeProperty(key);
    return;
  }
  const width = clamp(rect.width, 260, innerWidth),
    height = clamp(rect.height, 160, innerHeight);
  Object.assign(d.style, {
    left: clamp(rect.left, 0, innerWidth - width) + "px",
    top: clamp(rect.top, 0, innerHeight - height) + "px",
    width: width + "px",
    height: height + "px",
  });
}
function showPanel(d) {
  if (d.open) return;
  if (!docking) {
    d.showModal();
    return;
  }
  d.classList.add("docked");
  d.show();
  document.body.classList.add("withDock");
  let bar = document.createElement("div");
  bar.className = "dockHandle";
  bar.innerHTML =
    "<button class=dockPosition>左</button><button class=dockPosition>右</button><button class=dockPosition>下</button><button class=expandDock>拡大</button><button>閉じる</button>";
  d.prepend(bar);
  let [left, right, bottom, max, hide] = bar.children;
  if (d.id === "studio") {
    let btn = document.createElement("button");
    btn.id = "dualCode";
    btn.textContent = "＋ ソース";
    btn.onclick = () => {
      if ($("editor").open) $("editor").close();
      else openSplit();
    };
    bar.append(btn);
  }
  const float = document.createElement("button");
  float.className = "floatToggle";
  float.textContent = "浮動";
  float.onclick = () => {
    const r = d.getBoundingClientRect();
    d.classList.remove("wide");
    floatPanel(
      d,
      d.classList.contains("floating")
        ? null
        : {
            left: innerWidth / 5,
            top: innerHeight / 6,
            width: r.width,
            height: Math.min(r.height, innerHeight * 0.7),
          },
    );
    saveLayout();
  };
  bar.append(float);
  const external = document.createElement("button");
  external.textContent = "別窓";
  external.className = "windowButton";
  external.onclick = () => separatePanel(d, external);
  bar.append(external);
  const arrangement = document.createElement("select");
  arrangement.className = "dockMode";
  for (const [id, text] of [
    ["stack", "上下"],
    ["columns", "左右分割"],
    ["panel", "タブ · 操作"],
    ["source", "タブ · ソース"],
  ])
    arrangement.add(new Option(text, id));
  arrangement.value = document.body.dataset.dockMode || "stack";
  arrangement.onchange = () => {
    for (const dialog of [$("studio"), $("editor")]) {
      collectPanel(dialog);
      floatPanel(dialog, null);
      dialog.classList.remove("wide");
    }
    document.body.dataset.dockMode = arrangement.value;
    for (const menu of document.querySelectorAll(".dockMode"))
      menu.value = arrangement.value;
    saveLayout();
  };
  bar.append(arrangement);
  d.onpointerdown = () => {
    if (d.classList.contains("floating")) {
      document
        .querySelectorAll(".floating")
        .forEach((el) => (el.style.zIndex = "20"));
      d.style.zIndex = "21";
    }
  };
  d.onpointerup = () => {
    if (d.classList.contains("floating")) saveLayout();
  };
  for (const button of [left, right, bottom])
    button.onclick = () => {
      floatPanel(d, null);
      d.classList.remove("wide");
      document.body.classList.toggle("leftDock", button === left);
      document.body.classList.toggle("bottomDock", button === bottom);
      localStorage.dockPosition = button.textContent;
      saveLayout();
    };
  max.onclick = () => {
    floatPanel(d, null);
    d.classList.toggle("wide");
    saveLayout();
  };
  hide.onclick = () => d.close();
  bar.onpointerdown = (e) => {
    if (e.target !== bar) return;
    bar.setPointerCapture(e.pointerId);
    const rect = d.getBoundingClientRect();
    if (d.classList.contains("detached")) return;
    const before = document.body.style.cssText;
    const indicator = document.createElement("output");
    indicator.id = "dragHint";
    document.body.append(indicator);
    indicator.textContent = "ドラッグで調整　Esc で取消";
    cancelDockDrag = () => {
      indicator.remove();
      bar.onpointermove = null;
      document.body.style.cssText = before;
      if (d.classList.contains("floating")) floatPanel(d, rect);
      cancelDockDrag = null;
      saveLayout();
    };
    bar.onpointercancel = () => cancelDockDrag?.();
    bar.onpointermove = (ev) => {
      indicator.textContent =
        Math.round(ev.clientX) +
        " × " +
        Math.round(ev.clientY) +
        " px　Esc で取消";
      if (d.classList.contains("floating")) {
        floatPanel(d, {
          left: rect.left + ev.clientX - e.clientX,
          top: rect.top + ev.clientY - e.clientY,
          width: rect.width,
          height: rect.height,
        });
        return;
      }
      if (
        d.id === "editor" &&
        document.body.classList.contains("splitDock") &&
        (!document.body.dataset.dockMode ||
          document.body.dataset.dockMode === "stack")
      ) {
        document.body.style.setProperty(
          "--splitAt",
          clamp((ev.clientY / innerHeight) * 100, 35, 70) + "vh",
        );
        saveLayout();
        return;
      }
      let width = document.body.classList.contains("leftDock")
        ? ev.clientX
        : innerWidth - ev.clientX;
      document.body.style.setProperty(
        "--dockWidth",
        clamp(width, 280, Math.max(280, innerWidth - 660)) + "px",
      );
    };
    bar.onpointerup = () => {
      indicator.remove();
      cancelDockDrag = null;
      bar.onpointermove = null;
      saveLayout();
    };
  };
  d.onclose = () => {
    if (d.open) return;
    d.onclose = null;
    collectPanel(d);
    if (document.body.classList.contains("splitDock")) {
      document.body.classList.remove("splitDock");
      if (d.id === "studio" && $("editor").open) markView("Code");
      if ($("dualCode")) $("dualCode").textContent = "＋ ソース";
      saveLayout();
    }
    floatPanel(d, null);
    d.style.removeProperty("z-index");
    d.onpointerup = d.onpointerdown = null;
    bar.remove();
    d.classList.remove("wide", "docked");
    if (!document.querySelector("dialog.docked[open]")) {
      document.body.classList.remove("withDock");
      markView(baseView());
      saveLayout();
    }
  };
}
function saveLayout() {
  localStorage.layout = JSON.stringify({
    boardOrder: JSON.parse(localStorage.boardOrder || "[]"),
    boardHidden: JSON.parse(localStorage.boardHidden || "[]"),
    dockMode: document.body.dataset.dockMode || "stack",
    floating: Object.fromEntries(
      Array.from(document.querySelectorAll("dialog.floating[open]"), (d) => [
        d.id,
        d.getBoundingClientRect().toJSON(),
      ]),
    ),
    name: $("workspace").value,
    mix: baseView() === "Mix",
    split: document.body.classList.contains("splitDock"),
    at: document.body.style.getPropertyValue("--splitAt"),
    bottom: document.body.classList.contains("bottomDock"),
    left: document.body.classList.contains("leftDock"),
    width: document.body.style.getPropertyValue("--dockWidth"),
  });
}

const boardCommands = [
  "和声",
  "構成と配置",
  "ミキサー",
  "音源・素材",
  "サンプラー",
  "ライブラリ",
  "ステップ入力",
  "配置の変換",
  "トラック情報",
  "区間・ステム書き出し",
  "AI 操作・外部連携",
  "コンソール",
  "プロジェクト・復旧",
];
function revealTile(name) {
  if (!$("studio").open || !$("studio").classList.contains("board"))
    workspace("All");
  const d = $("studio");
  collectPanel(d);
  const tile = [...d.querySelector(".boardGrid").children].find(
    (t) => t.dataset.name === name,
  );
  if (!tile) return;
  const content = $("tile-" + name);
  if (content) collectPanel(content);
  d.querySelector(".maxTile")?.classList.remove("maxTile");
  tile.open = true;
  tile.firstElementChild.focus();
  tile.scrollIntoView({ block: "nearest" });
}
function boardTools(grid, tile, label, contents) {
  const name = tile.dataset.name;
  const old = $("tile-" + name);
  if (old) collectPanel(old);
  contents.id = "tile-" + name;
  contents.className = "tileBody";
  label.draggable = true;
  label.tabIndex = 0;
  label.ondragstart = (e) => {
    grid.dragTile = tile;
    e.dataTransfer.setData("text/plain", name);
  };
  tile.ondragover = (e) => {
    if (grid.dragTile) {
      e.preventDefault();
      tile.classList.add("dropTile");
    }
  };
  tile.ondragleave = () => tile.classList.remove("dropTile");
  label.ondragend = () => {
    grid.dragTile = null;
    grid
      .querySelectorAll(".dropTile")
      .forEach((t) => t.classList.remove("dropTile"));
  };
  tile.ondrop = (e) => {
    if (!grid.dragTile) return;
    e.preventDefault();
    tile.classList.remove("dropTile");
    const from = grid.dragTile;
    if (from !== tile) {
      if (from.compareDocumentPosition(tile) & Node.DOCUMENT_POSITION_FOLLOWING)
        tile.after(from);
      else tile.before(from);
      localStorage.boardOrder = JSON.stringify(
        [...grid.children].map((t) => t.dataset.name),
      );
      saveLayout();
    }
    grid.dragTile = null;
  };
  const pop = document.createElement("button"),
    max = document.createElement("button");
  pop.textContent = "別窓";
  max.textContent = tile.classList.contains("maxTile") ? "戻す" : "拡大";
  pop.className = "popTile";
  max.className = "zoomTile";
  pop.onclick = (e) => {
    e.preventDefault();
    tile.open = true;
    separatePanel(contents, pop);
  };
  max.onclick = (e) => {
    e.preventDefault();
    tile.open = true;
    tile.classList.toggle("maxTile");
    max.textContent = tile.classList.contains("maxTile") ? "戻す" : "拡大";
    tile.scrollIntoView({ block: "nearest" });
  };
  label.prepend(pop, max);
}

function finishPanelEdit() {
  if (!$("studio").classList.contains("board")) $("studio").close();
}
function syncBoard() {
  const grid = $("studio")?.querySelector(".boardGrid");
  if (!grid || !$("studio").open || grid.choice === p) return;
  grid.choice = p;
  const selector = $("boardTrack");
  selector.replaceChildren();
  model.tracks.forEach((t, i) =>
    t.places.forEach((place, j) =>
      selector.add(
        new Option(t.name + " · " + place.name + " / " + (j + 1), i + "," + j),
      ),
    ),
  );
  selector.value = ti + "," + pi;
  selector.onchange = () => select(...selector.value.split(",").map(Number));
  queueMicrotask(() => {
    if (!grid.isConnected || !$("studio").open) return;
    for (const [i, open] of [
      harmonyPanel,
      structurePanel,
      fxPanel,
      soundPanel,
      samplerPanel,
      null,
      stepPanel,
      transformPanel,
      metaPanel,
      renderPanel,
      controlPanel,
      diagnostics,
      recoveryPanel,
    ].entries()) {
      const tile = $("tile-" + boardCommands[i]);
      if (open && tile?.choice !== p) open();
    }
  });
}
function allPanels() {
  const d = $("studio");
  d.replaceChildren();
  d.classList.remove("reviewWide");
  d.classList.add("board");
  const grid = document.createElement("div");
  grid.className = "boardGrid";
  const selector = document.createElement("select");
  selector.id = "boardTrack";
  selector.setAttribute("aria-label", "編集するトラックと配置");
  const reset = document.createElement("button");
  reset.textContent = "すべて開く";
  reset.onclick = () => {
    for (const t of grid.children) {
      t.open = true;
      t.classList.remove("maxTile");
      t.querySelector(".zoomTile").textContent = "拡大";
    }
    d.scrollTop = 0;
  };
  d.append(selector, reset, grid);
  d.addEventListener(
    "close",
    () => {
      if (!grid.isConnected) return;
      reset.remove();
      if (!d.open) d.classList.remove("board");
      for (const { d: part } of [...panelWindows.values()])
        if (part.classList.contains("tileBody")) collectPanel(part);
      grid.remove();
      selector.remove();
    },
    { once: true },
  );
  showPanel(d);
  d.scrollTop = 0;
  for (const open of [
    harmonyPanel,
    structurePanel,
    fxPanel,
    soundPanel,
    samplerPanel,
    referencePanel,
    stepPanel,
    transformPanel,
    metaPanel,
    renderPanel,
    controlPanel,
    diagnostics,
    recoveryPanel,
  ])
    open();
  syncBoard();
  const order = JSON.parse(localStorage.boardOrder || "[]");
  for (const name of order) {
    const tile = [...grid.children].find((t) => t.dataset.name === name);
    if (tile) grid.append(tile);
  }
}
function markView(name) {
  const group = $("workspace");
  group.value = group.dataset.active = name;
  for (const button of group.querySelectorAll("[data-view]"))
    button.setAttribute(
      "aria-pressed",
      String(
        button.dataset.view === name || button.dataset.view === baseView(),
      ),
    );
}
function baseView() {
  return document.body.classList.contains("mixView") ? "Mix" : "Arrange";
}
function workspace(name) {
  collectPanels();
  if ($("studio").classList.contains("board")) {
    $("studio").classList.remove("board");
    $("studio").querySelector(".boardGrid")?.remove();
    $("boardTrack")?.remove();
  }
  for (let d of document.querySelectorAll("dialog[open]")) {
    d.close();
    d.onclose?.();
  }
  if (["Mix", "Arrange"].includes(name))
    document.body.classList.toggle("mixView", name === "Mix");
  document.body.classList.toggle(
    "bottomDock",
    localStorage.dockPosition === "下" ||
      (!localStorage.dockPosition && name === "AI"),
  );
  markView(name);
  if (baseView() === "Mix") mixView();
  let open = {
    All: allPanels,
    Compose: harmonyPanel,
    Reference: referencePanel,
    Sound: soundPanel,
    Code: openSource,
    AI: controlPanel,
  }[name];
  if (open) {
    docking = true;
    try {
      open();
    } finally {
      docking = false;
    }
  }
  saveLayout();
}
function initWorkspace() {
  const appearance = $("themeSettings"),
    theme = $("themeChoice");
  function displayTheme(value) {
    const root = document.documentElement;
    if (["indigo", "fire", "moon"].includes(value)) root.dataset.theme = value;
    else delete root.dataset.theme;
    for (const { d } of panelWindows.values()) {
      const r = d.ownerDocument.documentElement;
      if (root.dataset.theme) r.dataset.theme = root.dataset.theme;
      else delete r.dataset.theme;
    }
  }
  function restoreTheme() {
    displayTheme(localStorage.theme);
  }
  restoreTheme();
  window.addEventListener("storage", (e) => {
    if (e.key === "theme" && !appearance.open) restoreTheme();
  });
  click("appearance", () => {
    theme.value = localStorage.theme || "urban";
    appearance.showModal();
  });
  theme.onchange = () => displayTheme(theme.value);
  click("applyTheme", () => {
    localStorage.theme = theme.value;
    appearance.close();
  });
  click("cancelTheme", () => appearance.close());
  click("resetTheme", () => {
    theme.value = "urban";
    displayTheme("urban");
  });
  appearance.onclose = restoreTheme;
  window.addEventListener("resize", () => {
    for (const d of document.querySelectorAll("dialog.floating[open]"))
      floatPanel(d, d.getBoundingClientRect());
  });
  click("recoverPanels", () => {
    collectPanels();
    for (const d of document.querySelectorAll("dialog.floating[open]"))
      floatPanel(d, null);
    saveLayout();
  });
  click("resetLayout", () => {
    collectPanels();
    document.body.dataset.dockMode = "stack";
    document.body.classList.remove("leftDock", "bottomDock");
    delete localStorage.dockPosition;
    for (const name of ["--dockWidth", "--splitAt"])
      document.body.style.removeProperty(name);
    workspace("Arrange");
  });
  click("console", diagnostics);
  navigator.mediaDevices?.addEventListener("devicechange", checkSpeakers);
  markView(baseView());
  for (const button of $("workspace").querySelectorAll("[data-view]"))
    button.onclick = () =>
      workspace(
        button.dataset.view === $("workspace").value
          ? baseView()
          : button.dataset.view,
      );
  restoreLayout(JSON.parse(localStorage.layout || "{}"));

  window.addEventListener("keydown", (e) => {
    if (
      e.isComposing ||
      e.defaultPrevented ||
      document.querySelector("dialog[open]:not(.docked)")
    )
      return;
    if (e.key === "Escape" && cancelDockDrag) {
      cancelDockDrag();
      e.preventDefault();
      return;
    }
    if (e.key === "Escape" && document.querySelector("dialog.docked[open]"))
      workspace(baseView());
    if (e.key === "F6") {
      e.preventDefault();
      let group = [
        $("workspace").querySelector("[aria-pressed=true]"),
        $("play"),
        $("add"),
        $("console"),
      ];
      group[
        (group.indexOf(document.activeElement) + (e.shiftKey ? 3 : 1)) % 4
      ].focus();
    }
  });
  window.addEventListener("error", (e) => msg(e.message));
  window.addEventListener("unhandledrejection", (e) =>
    msg(e.reason?.message ?? String(e.reason)),
  );
}

function drawStripPeaks() {
  if (baseView() !== "Mix") return;
  const now = ctx?.currentTime ?? 0;
  const node = nodes.find(
    (n) =>
      n.meterData &&
      n.meterData.when <= now &&
      now < n.meterData.when + n.buffer.duration,
  );
  const frame = node ? (now - node.meterData.when) * 44100 : 0;
  const values = new Map(
    node?.meterData.peaks.findLast(([at]) => at <= frame)?.[1] ?? [],
  );
  document.querySelectorAll("#rack .stripMeters").forEach((pair, i) => {
    const v = values.get(i) ?? [0, 0];
    for (let k = 0; k < 2; k++) {
      const meter = pair.children[k],
        db = 20 * Math.log10(Math.max(0.001, v[k]));
      meter.value = db;
      meter.title = db.toFixed(1) + " dBFS";
    }
  });
}

function openSplit() {
  if (
    !$("studio").open ||
    !$("studio").classList.contains("docked") ||
    $("editor").open
  )
    return;
  docking = true;
  try {
    openSource();
  } finally {
    docking = false;
  }
  $("studio").classList.remove("wide");
  document.body.classList.add("splitDock");
  $("dualCode").textContent = "− ソース";
  saveLayout();
}
function restoreLayout(layout) {
  if (Array.isArray(layout.boardOrder))
    localStorage.boardOrder = JSON.stringify(layout.boardOrder);
  if (Array.isArray(layout.boardHidden))
    localStorage.boardHidden = JSON.stringify(layout.boardHidden);
  document.body.dataset.dockMode = layout.dockMode || "stack";
  document.body.classList.toggle("leftDock", !!layout.left);
  document.body.style.setProperty("--dockWidth", layout.width || "360px");
  document.body.style.setProperty("--splitAt", layout.at || "55vh");
  document.body.classList.toggle("mixView", !!layout.mix);
  if (layout.name) workspace(layout.name);
  if (layout.bottom !== undefined)
    document.body.classList.toggle("bottomDock", !!layout.bottom);
  if (layout.split) openSplit();
  for (const d of document.querySelectorAll("dialog.docked[open]"))
    if (layout.floating?.[d.id]) floatPanel(d, layout.floating[d.id]);
  saveLayout();
}
function layoutOptions() {
  const box = $("layoutOptions");
  box.innerHTML =
    '<summary>画面配置を管理</summary><input id="layoutName" maxlength="40" placeholder="配置の名前"><button id="storeLayout">保存</button><div></div>';
  const presets = JSON.parse(localStorage.presets ?? "[]");
  const save = () => {
    localStorage.presets = JSON.stringify(presets);
    layoutOptions();
  };
  click("storeLayout", () => {
    const name = $("layoutName").value.trim();
    if (!name || presets.some((p) => p.name === name))
      return notice("新しい名前を指定してください");
    presets.push({
      name,
      layout: JSON.parse(localStorage.layout || '{"name":"Arrange"}'),
    });
    save();
  });
  for (const [i, preset] of presets.entries()) {
    const row = document.createElement("p"),
      recall = document.createElement("button"),
      del = document.createElement("button");
    recall.textContent = preset.name;
    del.textContent = "削除";
    recall.onclick = () => restoreLayout(preset.layout);
    del.onclick = () => {
      presets.splice(i, 1);
      save();
    };
    row.append(recall, del);
    box.querySelector("div").append(row);
  }
}

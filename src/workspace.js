const panelWindows = new Map();
function syncMaxTile(grid) {
  grid.classList.toggle("hasMaxTile", !!grid.querySelector(":scope > .maxTile"));
}
// Native close and moving a dialog to another window also change the layout.
(() => {
  const dialogs = ["editor","studio"].map(id => document.getElementById(id));
  function sync() {
    const here = dialogs.filter(d => document.body.contains(d));
    const any = selector => here.some(d => d.matches(selector));
    const flags = document.body.classList;
    flags.toggle("hasFloating", any(".floating"));
    flags.toggle("editorOpen", any("#editor[open]"));
    flags.toggle("studioOpen", any("#studio[open]"));
    flags.toggle("openDock", any(".docked[open]"));
    flags.toggle("fixedDock", any(".docked[open]:not(.floating)"));
    flags.toggle("fixedBoard", any("#studio.board[open]:not(.floating)"));
    flags.toggle("normalDock", any(".docked[open]:not(.wide,.board,.floating,.detached)"));
  }
  const observer = new MutationObserver(sync);
  for (const d of dialogs) observer.observe(d, {attributeFilter:["open","class"]});
  sync();
})();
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
    "body{display:block}dialog.detached[open]{inset:0!important;width:100%!important;height:100%!important;max-width:none!important;max-height:none!important} .dockHandle :is(button:not(.windowButton),select){display:none} .dockHandle .dockMenu{display:contents}";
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
  child.addEventListener("focus",refreshCommandKeys);
  child.addEventListener("keydown", (e) => {
    if (e.key === "Escape") collectPanel(d);
    else if (shortcutTarget(e)) document.onkeydown(e);
  });
  saveLayout();
}
window.addEventListener("pagehide", collectPanels);
let cancelDockDrag = null;
let docking = false;
const logs = [];
const logLevels = {Error:"エラー",Warning:"注意",Suggestion:"候補",Info:"知らせ"};
// 出来なかった知らせは、押した所のすぐ近くに出す。次に何か押すと消える。
const callout = (() => {
  let at, when = -Infinity, box, timer;
  const close = () => { clearTimeout(timer); timer = null; box?.remove(); box = null; };
  function touched(e) {
    if (box?.contains(e.target)) return;
    // 弾き続けている間に出た知らせは、次の一音で消さない。
    if (!timer || e.key==="Escape" || e.ctrlKey || e.metaKey) close();
    at = e.target.closest?.("button,input,select,summary,canvas,label,.clip,.lane") ?? null;
    when = performance.now();
  }
  if (typeof window !== "undefined") {
    window.addEventListener("pointerdown",touched,true);
    window.addEventListener("keydown",e=>{ if (!["Shift","Control","Alt","Meta"].includes(e.key)) touched(e); },true);
    window.addEventListener("drop",touched,true);
  }
  function show(text,anchor = at,action) {
    // 操作と関わりのない知らせは、下の帯とログだけに出す。
    if (!action?.always && performance.now()-when > 60000) return false;
    if (document.querySelector("dialog:modal")) return false;
    close();
    box = document.createElement("div");
    box.id = "callout";
    box.setAttribute("role","alert");
    box.textContent = text;
    if (action) {
      const b = document.createElement("button");
      b.textContent = action.label;
      b.onclick = () => { close(); action.run(); };
      box.append(b);
    }
    document.body.append(box);
    // メニューや一覧から選んだ後は、それを開いたボタンの下へ出す。
    let r = anchor?.isConnected ? anchor.getBoundingClientRect() : null;
    if (r && !r.width) {
      const menu = anchor.closest("[popover]"), opener = menu && document.querySelector('[popovertarget="'+menu.id+'"]');
      r = opener?.getBoundingClientRect();
    }
    if (!r?.width) r = {left:innerWidth/2-box.offsetWidth/2,top:60,bottom:60};
    const below = r.bottom+8+box.offsetHeight < innerHeight-34;
    box.style.left = Math.max(8,Math.min(r.left,innerWidth-box.offsetWidth-8))+"px";
    box.style.top = Math.max(8,below ? r.bottom+8 : r.top-box.offsetHeight-8)+"px";
    if (action?.always) timer = setTimeout(close,12000);
    return true;
  }
  return {show,close};
})();
function logStatus(message, level) {
  message = String(message);
  level ??= /失敗|できません|エラー|切断|不正|Error|上限|必要です/.test(message)
    ? "Error"
    : /ください|見つかりません|停止中|注意|遅延|不足/.test(message)
      ? "Warning"
      : /候補|試せます|推奨/.test(message)
        ? "Suggestion"
        : "Info";
  if (level === "Error" || level === "Warning") callout.show(message);
  $("status").dataset.level = level;
  $("status").textContent = message;
  if (message !== logs[0]?.message || level !== logs[0]?.level)
    logs.unshift({ at: new Date().toLocaleTimeString(), message, level });
  if (logs.length > 150) logs.pop();
  const warnings = logs.filter(
    (x) => x.level === "Warning" || x.level === "Error",
  ).length;
  $("console").textContent =
    "ログ" + (warnings ? " ⚠ " + warnings : "");
  $("console").hidden = !warnings;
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
    p.textContent = item.at + "　" + logLevels[item.level] + "　" + item.message;
    if (item.level === "Error" || item.level === "Warning")
      p.style.fontWeight = "bold";
    box.append(p);
  }
}
function diagnostics() {
  panel("ログ", '<section class="taskPane"><button id="showDevices">音声・MIDI機器へ</button><div id="routingIssues"></div><p><select id="logLevel"><option value="">すべて</option>'+Object.entries(logLevels).map(([id,name])=>'<option value="'+id+'">'+name+'</option>').join("")+'</select><input type="search" id="filterLog" placeholder="ログ内を検索"></p><div id="logEntries"></div></section>');
  click("showDevices", audioDevicesPanel);
  renderDiagnostics();
}
function audioDevicesPanel() {
  panel("音声・MIDI機器", '<section class="taskPane"><p>音声出力 <select id="speaker"></select> <button id="chooseSpeaker">出力先を選択</button></p><p>サンプルレート <select id="playRate"><option>44100</option><option>48000</option><option>88200</option><option>96000</option></select> Hz</p><button id="reconnect">音声出力に再接続</button> <button id="showLog">ログ</button><p><button id="scanKeyboard">MIDI 鍵盤を検出</button><select id="keyboardInput"></select> <label class="inputSwitch" title="鍵盤で弾いた音を曲に入れる"><input type="checkbox" id="keyboardPlayIn">弾いて入力</label> <button id="allOff">鳴り続ける音を止める</button></p><details id="nativeOut"></details></section>');
  click("showLog", diagnostics);
  devicePanel();
  hardwarePanel();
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
}
function renderDiagnostics() {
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
    link.textContent = trackLabel(t) + "　" + reason + "　設定へ";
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
      "同じ設定で前回かかったCPU処理時間を音声の長さで割った値です。読み込み時間も含みます。キャッシュ再生時や PC 全体の使用率とは異なります。",
    );
    for (const cost of loads.sort((a, b) => b.ratio - a.ratio)) {
      const btn = document.createElement("button");
      btn.textContent =
        (cost.dest < 0
          ? trackLabel(model.tracks[cost.i])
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
        soundPage = "1";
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
          ? trackLabel(model.tracks[i])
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
        soundPage = "1";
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
function stripVolumeRows(value, prefix = "") {
  return `<p class="stripSound"></p><div class="stripMeters"><meter aria-label="${prefix}左ピーク" min="-60" max="6" value="-60" high="0"></meter><meter aria-label="${prefix}右ピーク" min="-60" max="6" value="-60" high="0"></meter></div><p class="stripFader"><input aria-label="${prefix}音量" type="range" min="0" max="150" value="${value}"><output>${volumeDb(value)}</output><span class="volumeScaleMarks" aria-hidden="true">${[[141,"+3"],[100,"0"],[50,"−6"],[25,"−12"],[0,"−∞"]].map(([at,text])=>`<i style="--at:${at/150}">${text}</i>`).join("")}</span></p>`;
}
function selectMixerPart(i) {
  if (ti !== i) select(i, 0, true);
}
function mixView() {
  let rack = $("rack");
  const lanes = SongTools.order(model);
  rack.replaceChildren();
  model.tracks.forEach((t, i) => {
    let strip = document.createElement("div");
    strip.className = "strip";
    strip.style.borderTop = "6px solid " + trackPaint(i);
    // Meters are matched by element order, so only the visible order changes.
    strip.style.order = lanes.indexOf(i);
    strip.innerHTML =
      "<b>" +
      t.name +
      "</b>" + stripVolumeRows(t.gain) +
      '<p class="stripPan"><input aria-label="パン" title="パン" type="range" min="-100" max="100" value="' +
      t.pan +
      '"><output>' +
      t.pan +
      "</output></p>";
    strip.toggleAttribute("aria-current", i === ti);
    strip.onclick = (e) => {
      if (!e.target.closest("input,button,select")) selectMixerPart(i);
    };
    strip.querySelector("b").textContent = trackLabel(t);
    strip.querySelector("b").title = [t.name, t.meta?.role, t.meta?.memo]
      .filter(Boolean)
      .join("\n");
    strip.querySelector("p").textContent =
      t.vst?.plugin ?? (t.zones ? "Sampler" : voiceLabel(t.voice));
    // 名前が楽器のままの間は、同じ言葉を二度出さない。段の高さは変えない。
    strip.querySelector("p").style.visibility =
      trackLabel(t).startsWith(strip.querySelector("p").textContent) ? "hidden" : "";
    strip.querySelectorAll("input").forEach((slider, k) => {
      FinishTools.bind(slider, slider.nextSibling, i, k ? "pan" : "gain");
    });
    FinishTools.sends(strip, i);
    const tools = document.createElement("div");
    tools.className = "stripTools";
    strip.append(tools);
    for (let [text, fn, on] of [
      ["M", () => mix(t, { mute: 1 - t.mute }), t.mute],
      ["S", () => mix(t, { solo: 1 - t.solo }), t.solo],
      [
        "FX",
        () => {
          selectMixerPart(i);
          fxPanel();
        },
        !!(t.fx || t.tone),
      ],
      [
        "音源",
        () => {
          selectMixerPart(i);
          soundPanel();
        },
        !!t.vst,
      ],
    ]) {
      let button = document.createElement("button");
      button.textContent = text;
      button.onclick = fn;
      if (text === "M" || text === "S") button.disabled = FinishTools.locked();
      button.classList.toggle("on", !!on);
      tools.append(button);
    }
    rack.append(strip);
  });
  mountSongVolume(rack);
  FinishTools.resets($("songVolume"));
}
function floatPanel(d, rect) {
  d.classList.toggle("floating", !!rect);
  const button = d.querySelector(".floatToggle");
  if (button) button.textContent = rect ? "パネルを戻す" : "パネルを切り離す";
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
  // 並べ方は時々しか変えないので、閉じるボタンの横の一覧にしまう。
  bar.innerHTML = '<button class="dockMenuButton" aria-haspopup="menu" popovertarget="'+d.id+'Dock">並べ方 ▾</button>'+
    '<div class="menu dockMenu" popover="auto" id="'+d.id+'Dock"><button class="dockPosition">左</button><button class="dockPosition">右</button><button class="dockPosition">下</button><button class="expandDock">拡大</button></div>'+
    '<button class="closeDock">閉じる</button>';
  d.prepend(bar);
  const options = bar.querySelector(".dockMenu"), hide = bar.querySelector(".closeDock");
  const [left, right, bottom, max] = options.children;
  options.addEventListener("beforetoggle", e => {
    if (e.newState !== "open") return;
    const at = options.previousElementSibling.getBoundingClientRect(), view = d.ownerDocument.defaultView;
    options.style.top = at.bottom+2+"px";
    options.style.left = Math.max(4,Math.min(at.left,view.innerWidth-204))+"px";
  });
  options.addEventListener("click", e => { if (e.target.closest("button")) options.hidePopover(); });
  if (d.id === "studio") {
    let btn = document.createElement("button");
    btn.id = "dualCode";
    btn.textContent = "＋ 曲のテキスト";
    btn.onclick = () => {
      if ($("editor").open) $("editor").close();
      else openSplit();
    };
    options.append(btn);
  }
  const float = document.createElement("button");
  float.className = "floatToggle";
  if (d.id === "studio" || d.id === "editor") float.id = d.id === "studio" ? "floatStudio" : "floatEditor";
  float.textContent = "パネルを切り離す";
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
  options.append(float);
  const external = document.createElement("button");
  external.textContent = "別窓";
  external.className = "windowButton";
  external.onclick = () => separatePanel(d, external);
  options.append(external);
  const arrangement = document.createElement("select");
  arrangement.className = "dockMode";
  for (const [id, text] of [
    ["stack", "上下"],
    ["columns", "左右分割"],
    ["panel", "タブ · 操作"],
    ["source", "タブ · 曲のテキスト"],
  ])
    arrangement.add(new Option(text, id));
  arrangement.value = document.body.dataset.dockMode || "stack";
  arrangement.onchange = () => {
    options.hidePopover();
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
  options.append(arrangement);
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
    if (e.target !== bar || !d.classList.contains("floating")) return;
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
    d.querySelector("#waveform")?.cleanup?.();
    if (d.classList.contains("board")) {
      for (const { d: part } of [...panelWindows.values()])
        if (part.classList.contains("tileBody")) collectPanel(part);
      d.classList.remove("board");
      d.querySelector(".boardGrid")?.remove();
      $("boardTrack")?.remove();
      $("resetBoard")?.remove();
      $("boardCompare")?.remove();
    }
    collectPanel(d);
    if (document.body.classList.contains("splitDock")) {
      document.body.classList.remove("splitDock");
      if (d.id === "studio" && $("editor").open) markView("Code");
      if ($("dualCode")) $("dualCode").textContent = "＋ 曲のテキスト";
      saveLayout();
    }
    floatPanel(d, null);
    d.style.removeProperty("z-index");
    d.onpointerup = d.onpointerdown = null;
    bar.remove();
    d.classList.remove("wide", "docked", "reviewWide");
    if (!document.querySelector("dialog.docked[open]")) {
      document.body.classList.remove("withDock");
      markView(baseView());
      saveLayout();
    }
  };
}
let dockSizes = {};
function dockSize(name) {
  const size = dockSizes[name] || {};
  document.body.style.setProperty(
    "--dockWidth",
    size.width || { Reference: "580px", Sound: "510px" }[name] || "360px",
  );
  document.body.style.setProperty("--dockHeight", size.height || "32vh");
}
function setupDockEdges() {
  const body = document.body;
  for (const d of [$("studio"), $("editor")]) {
    const edge = document.createElement("div");
    edge.className = "dockEdge";
    edge.tabIndex = 0;
    edge.setAttribute("role", "separator");
    body.append(edge);
    let config;
    function place() {
      const r = d.getBoundingClientRect();
      edge.hidden =
        !d.open ||
        !r.width ||
        !r.height ||
        d.matches(".floating,.wide,.board,.detached,.reviewWide");
      if (edge.hidden) return;
      const split = body.matches(".splitDock"),
        mode = body.dataset.dockMode || "stack";
      const bottom = !split && body.matches(".bottomDock");
      const stack = split && mode === "stack" && d.id === "editor";
      const horizontal = bottom || stack,
        left = r.left < 2;
      const columns = split && mode === "columns";
      config = {
        axis: horizontal ? "clientY" : "clientX",
        prop: stack ? "--splitAt" : bottom ? "--dockHeight" : "--dockWidth",
        size: stack ? r.top : bottom ? r.height : r.width,
        sign: stack ? 1 : bottom ? -1 : left ? 1 : -1,
        min: stack
          ? $("studio").getBoundingClientRect().top + 90
          : bottom
            ? 130
            : 280,
        max: stack
          ? innerHeight - 145
          : bottom
            ? innerHeight -
              parseFloat(
                getComputedStyle(body).getPropertyValue("--compareHeight") || 0,
              ) -
              436
            : columns
              ? innerWidth * 0.3
              : innerWidth - 360,
      };
      edge.setAttribute(
        "aria-orientation",
        horizontal ? "horizontal" : "vertical",
      );
      edge.title =
        (stack ? "上下の分割位置" : bottom ? "ドックの高さ" : "ドックの幅") +
        " · ドラッグで調整、ダブルクリックで戻す";
      edge.setAttribute("aria-label", edge.title);
      edge.setAttribute("aria-valuenow", Math.round(config.size));
      edge.setAttribute("aria-valuemin", Math.floor(config.min));
      edge.setAttribute(
        "aria-valuemax",
        Math.ceil(Math.max(config.min, config.max)),
      );
      Object.assign(edge.style, {
        left: (horizontal ? r.left : (left ? r.right : r.left) - 4) + "px",
        top: (horizontal ? r.top - 4 : r.top) + "px",
        width: (horizontal ? r.width : 8) + "px",
        height: (horizontal ? 8 : r.height) + "px",
      });
    }
    function adjust(c, delta) {
      body.style.setProperty(
        c.prop,
        Math.round(
          clamp(c.size + c.sign * delta, c.min, Math.max(c.min, c.max)),
        ) + "px",
      );
    }
    edge.onpointerdown = (e) => {
      if (e.button !== 0 || cancelDockDrag) return;
      const c = config,
        before = body.style.getPropertyValue(c.prop);
      edge.setPointerCapture(e.pointerId);
      edge.onpointermove = (ev) => adjust(c, ev[c.axis] - e[c.axis]);
      const finish = () => {
        edge.onpointermove =
          edge.onlostpointercapture =
          edge.onpointercancel =
            null;
        cancelDockDrag = null;
        saveLayout();
      };
      edge.onlostpointercapture = finish;
      edge.onpointercancel = cancelDockDrag = () => {
        body.style.setProperty(c.prop, before);
        finish();
      };
    };
    edge.onkeydown = (e) => {
      const delta = (
        config.axis === "clientX"
          ? { ArrowLeft: -12, ArrowRight: 12 }
          : { ArrowUp: -12, ArrowDown: 12 }
      )[e.key];
      if (delta) {
        e.preventDefault();
        adjust(config, delta);
        saveLayout();
      }
    };
    edge.ondblclick = () => {
      const name = $("workspace").value;
      if (config.prop === "--splitAt") body.style.removeProperty(config.prop);
      else {
        delete (dockSizes[name] || {})[
          config.prop === "--dockHeight" ? "height" : "width"
        ];
        dockSize(name);
      }
      saveLayout();
    };
    const resize = new ResizeObserver(place),
      changes = new MutationObserver(place);
    for (const el of [body, d]) {
      resize.observe(el);
      changes.observe(el, {
        attributes: true,
        attributeFilter: ["class", "style", "open", "data-dock-mode"],
      });
    }
    window.addEventListener("resize", place);
    place();
  }
}
function saveLayout() {
  if (document.querySelector("dialog.docked[open]"))
    dockSizes[$("workspace").value] = {
      width: document.body.style.getPropertyValue("--dockWidth"),
      height: document.body.style.getPropertyValue("--dockHeight"),
    };
  localStorage.layout = JSON.stringify({
    sizes: dockSizes,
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
  if (name === "ミキサー" && !$("studio").open) return fxPanel();
  if (name === "ライブラリ") return referencePanel();
  if (name === "AI 操作・外部連携") return ViewMenu.ai(true);
  if (name === "コンソール" && $("showLog")) diagnostics();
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
  const expanded = d.querySelector(".maxTile");
  if (expanded) {
    expanded.classList.remove("maxTile");
    syncMaxTile(expanded.parentElement);
    expanded.querySelector(".zoomTile").textContent = "拡大";
  }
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
    syncMaxTile(grid);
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
  if (!grid || !$("studio").open) return;
  $("boardCompare").disabled = $("compare").disabled;
  if (grid.choice === p) return;
  grid.choice = p;
  const selector = $("boardTrack");
  if (selector.song !== model) {
    selector.song = model;
    selector.replaceChildren();
    model.tracks.forEach((t, i) =>
      t.places.forEach((place, j) =>
        selector.add(
          new Option(trackLabel(t) + "　" + (Math.floor(place.bar)) + "小節目から", i + "," + j),
        ),
      ),
    );
  }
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
      null,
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
  d.classList.remove("withPrompt","withReference");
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
    syncMaxTile(grid);
    d.scrollTop = 0;
  };
  const startComparison = document.createElement("button");
  startComparison.id = "boardCompare";
  startComparison.textContent = $("compare").textContent;
  startComparison.onclick = () => {
    d.close();
    $("compare").click();
  };
  d.append(selector, reset, startComparison, grid);
  reset.id = "resetBoard";
  showPanel(d);
  d.scrollTop = 0;
  for (const open of [
    harmonyPanel,
    structurePanel,
    fxPanel,
    soundPanel,
    samplerPanel,
    stepPanel,
    transformPanel,
    metaPanel,
    renderPanel,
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
  for (const button of document.querySelectorAll("button[data-view]"))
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
  liveEffects.close();
  if (name === "AI") return ViewMenu.ai(true);
  if (name === "Reference") return ViewMenu.showReference();
  collectPanels();
  for (let d of document.querySelectorAll("dialog[open]")) {
    d.close();
    d.onclose?.();
  }
  if (name === "Mix") $("listening").dismiss?.();
  if (["Mix", "Arrange"].includes(name))
    document.body.classList.toggle("mixView", name === "Mix");
  document.body.classList.toggle(
    "bottomDock",
    localStorage.dockPosition === "下" ||
      (!localStorage.dockPosition && name === "AI"),
  );
  dockSize(name);
  if (name === "Sound") soundPage = "0";
  markView(name);
  if (baseView() === "Mix") mixView();
  let open = {
    All: allPanels,
    Compose: harmonyPanel,
    Sound: soundPanel,
    Code: openSource,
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
  setupDockEdges();
  setupEditorSizes();
  const padding = $("tabPadding");
  padding.value = localStorage.tabPadding || 14;
  padding.oninput = () => {
    document.body.style.setProperty("--tabPadding", padding.value + "px");
    localStorage.tabPadding = padding.value;
  };
  padding.oninput();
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
    if (e.key === "theme") {
      restoreTheme();
      theme.value = localStorage.theme || "urban";
    }
  });
  click("appearance", () => {
    theme.value = localStorage.theme || "urban";
    layoutOptions();
    appearance.showModal();
  });
  click("deviceSettings", () => {
    appearance.close();
    audioDevicesPanel();
    $("speaker").closest("details[data-name]")?.setAttribute("open", "");
    $("speaker").focus();
  });
  theme.onchange = () => {
    localStorage.theme = theme.value;
    displayTheme(theme.value);
  };
  click("closeSettings", () => appearance.close());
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
    dockSizes = {};
    padding.value = 14;
    padding.oninput();
    for (const name of ["--dockWidth", "--dockHeight", "--splitAt"])
      document.body.style.removeProperty(name);
    workspace("Arrange");
  });
  click("console", () => {
    diagnostics();
    $("filterLog").closest("details[data-name]")?.setAttribute("open", "");
  });
  navigator.mediaDevices?.addEventListener("devicechange", checkSpeakers);
  markView(baseView());
  for (const button of document.querySelectorAll("button[data-view]"))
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
    // 開いている一覧があれば、Escはそれだけを閉じる。
    if (e.key === "Escape" && document.querySelector(':is([popover="auto"],[popover=""]):popover-open')) return;
    // 参考の欄は、曲と並べて使い続ける。Escでは閉じず、欄での入力だけを終える。
    if (e.key === "Escape" && $("refLane").contains(document.activeElement)) return document.activeElement.blur();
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
        $("clipMenuButton"),
        $("commands"),
      ];
      group[
        (group.indexOf(document.activeElement) + (e.shiftKey ? 3 : 1)) % 4
      ].focus();
    }
  });
  window.addEventListener("error", (e) => {
    // 大きさの追従が次のコマに回っただけで、失敗ではない。
    if (!/^ResizeObserver loop/.test(e.message)) msg(e.message);
  });
  window.addEventListener("unhandledrejection", (e) =>
    msg(e.reason?.message ?? String(e.reason)),
  );
}

function drawStripPeaks() {
  const now = ctx?.currentTime ?? 0;
  const node = nodes.find(
    (n) =>
      n.meterData &&
      n.loopPlan !== null &&
      (n.meterData.previous?.start ?? n.meterData.start) <= now &&
      now < n.meterData.when + n.buffer.duration,
  );
  const data = node?.meterData;
  const audible = data && now < data.start ? data.previous : data;
  const frame = audible ? (now - audible.when) * 44100 : 0;
  drawSongPeak(audible, frame);
  if (baseView() !== "Mix") return !!audible;
  const values = new Map(
    audible?.peaks.findLast(([at]) => at <= frame)?.[1] ?? [],
  );
  let i = 0;
  for (const pair of $("rack").getElementsByClassName("stripMeters")) {
    if (pair.closest("#songVolume")) continue;
    const v = values.get(i++) ?? [0, 0];
    for (let k = 0; k < 2; k++) {
      const meter = pair.children[k],
        db = 20 * Math.log10(Math.max(0.001, v[k]));
      setLevel(meter, db);
    }
  }
  return !!audible;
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
  $("dualCode").textContent = "− 曲のテキスト";
  saveLayout();
}
function restoreLayout(layout) {
  if (Array.isArray(layout.boardOrder))
    localStorage.boardOrder = JSON.stringify(layout.boardOrder);
  if (Array.isArray(layout.boardHidden))
    localStorage.boardHidden = JSON.stringify(layout.boardHidden);
  document.body.dataset.dockMode = layout.dockMode || "stack";
  document.body.classList.toggle("leftDock", !!layout.left);
  dockSizes = layout.sizes || { [layout.name]: { width: layout.width } };
  document.body.style.setProperty("--splitAt", layout.at || "55vh");
  document.body.classList.toggle("mixView", !!layout.mix);
  if (layout.name && !["Reference", "AI"].includes(layout.name)) workspace(layout.name);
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
    '<summary>並びに名前を付けて残す</summary><input id="layoutName" maxlength="40" placeholder="配置の名前"><button id="storeLayout">保存</button><div></div>';
  const presets = getList("presets");
  const save = next => {
    if (saveList("presets", next, presets)) layoutOptions();
  };
  click("storeLayout", () => {
    const name = $("layoutName").value.trim();
    if (!name || presets.some((p) => p.name === name))
      return notice("新しい名前を指定してください");
    save([...presets, {
      name,
      layout: JSON.parse(localStorage.layout || '{"name":"Arrange"}'),
    }]);
  });
  for (const [i, preset] of presets.entries()) {
    const row = document.createElement("p"),
      recall = document.createElement("button"),
      del = document.createElement("button");
    recall.textContent = preset.name;
    del.textContent = "削除";
    recall.onclick = () => restoreLayout(preset.layout);
    del.onclick = () => {
      save(presets.filter((_, j) => i !== j));
    };
    row.append(recall, del);
    box.querySelector("div").append(row);
  }
}

// Editor geometry is a user preference and never enters the score or Undo.
function setupEditorSizes() {
  const body = document.body, rail = $("aiRail"), song = $("songArea");
  let saved = {};
  try { saved = JSON.parse(localStorage.editorSizes || "{}") || {}; } catch {}
  const compact = () => innerWidth <= 1000 && !body.classList.contains("withDock");
  const number = (key, fallback) => Number.isFinite(saved[key]) ? saved[key] : fallback;
  let ranges = {}, reference = 0;
  // 狭い窓のAI編集は、使う時だけ開く。自分で高さを決めてある時は、前のまま開いておく。
  let open = saved.railOpen ?? Number.isFinite(saved.railBottom);
  let closed = saved.railOpen === false;
  const slim = () => compact() && (closed || !open && !$("prompt")?.value.trim());
  function openRail(next) {
    if (next === !slim()) return;
    open = next;
    closed = !next;
    rail.scrollTop = 0;
    layout();
  }
  rail.addEventListener("focusin",e=>{ if (compact() && e.target.id !== "control") openRail(true); });
  $("control").onclick = () => {
    if (!compact()) return ViewMenu.ai(true);
    openRail(slim());
    saved.railOpen = open;
    localStorage.editorSizes = JSON.stringify(saved);
    if (open) $("prompt").focus();
  };
  // 書きかけの依頼、返事、届いた案は隠したままにしない。
  let shown = "";
  const arrived = () => {
    const now = [body.classList.contains("comparing"),...["codexState","answer"].map(id=>$(id)?.textContent.trim())].join("\n");
    if (now !== shown && (body.classList.contains("comparing") || $("codexState")?.textContent.trim() || $("answer")?.textContent.trim())) openRail(true);
    shown = now;
  };
  new MutationObserver(arrived).observe(rail,{childList:true,subtree:true,characterData:true});
  new MutationObserver(arrived).observe(body,{attributes:true,attributeFilter:["class"]});
  // 参考曲の欄を開いた分だけ並びの場所を広げ、パートの見える数を変えない。
  const songHeight = fallback => Number.isFinite(saved.songSize) ?
    saved.songSize + reference - (saved.songReference ?? reference) : fallback + reference;
  // 参考曲を曲の上に並べている間、右はAI編集だけになる。参考曲を見る幅とは別に覚える。
  const railKey = () => body.classList.contains("refAbove") ? "railAbove" : "railSize";
  function layout() {
    const lane = $("refLane");
    reference = lane.classList.contains("expanded") ? 0 : lane.offsetHeight;
    const small = compact();
    const available = innerHeight - 196 - (body.classList.contains("comparing") ? 44 : 0);
    function size(key, fallback, min, max) {
      max = Math.max(min, Math.floor(max));
      const value = clamp(Math.round(key === "songSize" ? songHeight(fallback) : number(key,fallback)), min, max);
      ranges[key] = {min,max,value};
      body.style.setProperty("--"+key, value+"px");
      return value;
    }
    const width = size(railKey(), innerWidth <= 1100 ? 260 : clamp(innerWidth*.23,288,370), 250,innerWidth-630);
    body.style.setProperty("--railSize",width+"px");
    let bottom = size("railBottom",116,92,available-300);
    if (body.classList.contains("railSlim") !== slim()) body.classList.toggle("railSlim",slim());
    if (slim()) body.style.setProperty("--railBottom",(bottom=32)+"px");
    if (compact()) $("control").setAttribute("aria-expanded",String(!slim()));
    else $("control").removeAttribute("aria-expanded");
    const height = size("songSize",innerHeight*(small ? .28 : .33),145,available-(small?bottom+125:180));
    size("waveSize",32,24,height-98);
    const maxLeft = Math.min(540,innerWidth-(small?0:width)-300);
    size("inspectorSize",275,230,maxLeft);
    const left = size("trackSize",275,245,maxLeft);
    if (left !== trackWidth) {
      trackWidth = left;
      draw(false, true);
    }
    for (const edge of edges) edge.place();
  }
  function separator(label, rect, dimension, sign = 1) {
    const el = document.createElement("div");
    el.className = "editorEdge";
    el.tabIndex = 0;
    el.title = label + "をドラッグで調整・ダブルクリックで初期化";
    el.setAttribute("role","separator");
    el.setAttribute("aria-label",label);
    body.append(el);
    function place() {
      const key = dimension();
      const {min,max,value} = ranges[key];
      const [x,y,w,h] = rect();
      el.hidden = w <= 0 || h <= 0 || body.classList.contains("splitDock") ||
        $("studio").matches("[open].board") || rail.classList.contains("reviewWide") ||
        key === "railBottom" && slim() || key === "waveSize" && $("refLane").classList.contains("expanded") || key === railKey() && body.classList.contains("noRail");
      const horizontal = w > h;
      el.setAttribute("aria-orientation",horizontal?"horizontal":"vertical");
      el.dataset.size = key;
      for (const [attr,n] of Object.entries({min,max,now:value}))
        el.setAttribute("aria-value"+attr,n);
      Object.assign(el.style,{left:x+"px",top:y+"px",width:w+"px",height:h+"px"});
    }
    const persist = () => localStorage.editorSizes = JSON.stringify(saved);
    const change = (key, next) => {
      saved[key] = clamp(next,ranges[key].min,ranges[key].max);
      if (key === "songSize") saved.songReference = reference;
      layout();
    };
    el.onpointerdown = e => {
      if (e.button !== 0) return;
      const key = dimension(), initial = ranges[key].value;
      const axis = el.getAttribute("aria-orientation")==="horizontal"?"clientY":"clientX";
      el.setPointerCapture(e.pointerId);
      el.onpointermove = ev => change(key,initial+sign*(ev[axis]-e[axis]));
      el.onlostpointercapture = () => {
        el.onpointermove = null;
        persist();
      };
    };
    el.ondblclick = () => { delete saved[dimension()]; layout(); persist(); };
    el.onkeydown = e => {
      const key = dimension(), range = ranges[key];
      if (e.key === "Enter") return el.ondblclick();
      const delta = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-1,ArrowDown:1}[e.key];
      if (!delta) return;
      e.stopPropagation();
      e.preventDefault();
      change(key,range.value + sign*delta*(e.shiftKey?32:8));
      persist();
    };
    return {place};
  }
  const horizontal = el => {
    const r = el.getBoundingClientRect();
    return [r.left,r.bottom-4,r.width,8];
  };
  const vertical = el => {
    const r = el.getBoundingClientRect();
    return [r.right-4,r.top,8,r.height];
  };
  const edges = [
    separator("タイムラインの高さ",()=>horizontal(song),()=>"songSize"),
    separator("参考波形の高さ",()=>horizontal($("refLane")),()=>"waveSize"),
    separator("トラック名欄の幅",()=>{ const r = $("timeline").getBoundingClientRect(); return [r.left+trackWidth-8,r.top,8,r.height]; },()=>"trackSize"),
    separator("音源・設定欄の幅",()=>vertical($("inspect")),()=>"inspectorSize"),
    separator("作曲支援とAI編集のサイズ",()=>{
      const r = rail.getBoundingClientRect();
      return compact() ? [r.left,r.top-4,r.width,8] : [r.left-4,r.top,8,r.height];
    },()=>compact()?"railBottom":railKey(),-1),
  ];
  const observer = new ResizeObserver(layout);
  for (const el of [song,rail,$("refLane"),$("inspect"),$("roll")]) observer.observe(el);
  new MutationObserver(layout).observe(body,{attributes:true,attributeFilter:["class"]});
  window.addEventListener("resize",layout);
  $("resetLayout").addEventListener("click",()=>{ saved={}; open=closed=false; delete localStorage.editorSizes; layout(); });
  layout();
}

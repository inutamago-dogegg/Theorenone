// 上の「表示」。今出ている物に印を付け、欄を出し入れする。選び方は次に開いた時も残す。
const ViewMenu = (() => {
  const body = document.body, lane = $("refLane");
  let saved = {};
  try { saved = JSON.parse(localStorage.view || "{}") || {}; } catch {}
  const flags = {rail:"noRail",inspect:"noInspect",keys:"noKeys",above:"refAbove",both:"refBoth"};
  const has = key => body.classList.contains(flags[key]);
  function set(key,on) {
    body.classList.toggle(flags[key],on);
    saved[key] = on;
    localStorage.view = JSON.stringify(saved);
  }
  const reference = () => lane.classList.contains("expanded");
  function ai(focus) {
    if (has("rail")) set("rail",false);
    if (!has("both") && reference()) referencePanel(false);
    sync();
    if (focus) $("prompt").focus();
  }
  function showReference() {
    if (has("rail")) set("rail",false);
    referencePanel(true);
  }
  const base = name => () => { if (document.querySelector("dialog.docked[open]") || baseView() !== name) workspace(name); };
  const items = {
    viewAI:[() => !has("rail") && (!reference() || has("both")),() => ai(true)],
    viewReference:[() => !has("rail") && reference(),showReference],
    viewBoth:[() => has("both"),() => { set("both",!has("both")); if (has("both")) showReference(); }],
    viewRail:[() => !has("rail"),() => { set("rail",!has("rail")); if (has("rail")) referencePanel(false); }],
    viewRoll:[() => baseView() === "Arrange" && !document.querySelector("dialog.docked[open]"),base("Arrange")],
    viewMix:[() => baseView() === "Mix" && !document.querySelector("dialog.docked[open]"),base("Mix")],
    viewEffects:[() => $("effectsTab").getAttribute("aria-pressed") === "true",() => fxPanel()],
    viewInspect:[() => !has("inspect"),() => set("inspect",!has("inspect"))],
    viewKeys:[() => !has("keys"),() => set("keys",!has("keys"))],
    viewAbove:[() => has("above"),() => {
      set("above",!has("above"));
      if (has("above")) referencePanel(false);
      else if (!lane.classList.contains("idle")) showReference();
      lane.alignWave?.();
    }],
    viewReset:[null,() => {
      for (const key of Object.keys(flags)) set(key,false);
      referencePanel(false);
      $("resetLayout").click();
    }]
  };
  for (const [id,[,run]] of Object.entries(items)) $(id).onclick = run;
  $("viewMenu").addEventListener("beforetoggle",e => {
    if (e.newState !== "open") return;
    for (const [id,[on]] of Object.entries(items)) if (on) {
      $(id).setAttribute("role","menuitemcheckbox");
      $(id).setAttribute("aria-checked",String(on()));
    }
  });
  $("tabReference").onclick = showReference;
  let comparing = false;
  // 参考の欄を開いた印を、画面の並びとタブへ写す。
  function sync() {
    const open = reference();
    // 狭い窓では、AI編集は下に、参考は右に出る。
    body.classList.toggle("sideRail",innerWidth > 1000 || body.classList.contains("withDock"));
    body.classList.toggle("railReference",open);
    $("control").setAttribute("aria-pressed",String(!open || has("both")));
    $("tabReference").setAttribute("aria-pressed",String(open));
    // 届いた案は、隠れたままにしない。
    const now = body.classList.contains("comparing");
    if (now && !comparing) {
      if (has("rail")) set("rail",false);
      if (open && !has("both") && body.classList.contains("sideRail")) referencePanel(false);
    }
    comparing = now;
  }
  for (const key of Object.keys(flags)) body.classList.toggle(flags[key],!!saved[key]);
  new MutationObserver(sync).observe(lane,{attributes:true,attributeFilter:["class"]});
  new MutationObserver(sync).observe(body,{attributes:true,attributeFilter:["class"]});
  window.addEventListener("resize",sync);
  sync();
  return {ai,showReference};
})();

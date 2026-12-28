const Moments = (() => {
  let raw = "[]", items = [], revision = 0, writing = 0, moving = false, deferred = false;
  const listeners = new Set(), warnings = new Map(), shown = new Set();
  let listing=0;
  const visible = () => document.getElementById("refList")?.getClientRects().length;
  const editing = () => document.querySelector("#rangeNames:popover-open input");
  function read() {
    try { return localStorage.getItem("references") || "[]"; }
    catch { return "[]"; }
  }
  raw = read();
  try {
    items = JSON.parse(raw).map((row,i) => ({...row,uuid:"legacy-"+i}));
  } catch { items = []; }
  function notify(ids=[]) {
    for (const fn of listeners) if (fn(ids) === false) listeners.delete(fn);
  }
  function warn(key,message) {
    if (!shown.has(key)) warnings.set(key,message);
    showWarning();
  }
  function showWarning() {
    if (!visible() || !warnings.size) return;
    const [key,message] = warnings.entries().next().value;
    warnings.delete(key);
    shown.add(key);
    notice(message);
  }
  async function call(action,data) {
    const res = await fetch("/moments/"+action,{method:"POST",headers:{"X-Theorenone":"1"},body:JSON.stringify(data)});
    if (!res.ok) throw Error(await res.text() || "保存先を確認してください");
    return action==="audio" ? res.arrayBuffer() : res.json();
  }
  const full = () => warn("full","空きが足りないため、残した瞬間を新しい保存場所へ移していません。今までの一覧はそのまま使えます");
  async function move(ids,source) {
    moving=true;
    try {
      const check=await call("check",{raw:source,ids});
      if (check.full) return full();
      const stuck=new Set(check.stuck);
      for (const id of ids) {
        if (stuck.has(id)) continue;
        let result=await call("move",{batch:check.batch,ids:[id]});
        if (result.expired) result=await call("move",{raw:source,ids:[id]});
        if (result.full) {full(); break;}
      }
      await refresh(false);
    } catch { /* 元の記録のまま使い、次に開いた時に続ける。 */ }
    finally {moving=false;}
  }

  async function refresh(migrate=true) {
    if (writing || editing()) { deferred=true; return; }
    deferred=false;
    const version=++revision, source=read();
    listing++;
    try {
      const result=await call("list",{raw:source});
      if (version!==revision) return;
      if (writing || editing()) { deferred=true; return; }
      raw=source;
      items=result.items;
      notify(result.legacy);
      if (result.unreadable) warn("bad","残した瞬間を"+result.unreadable+"件読めません。ほかの物は使えます");
      if (result.problem) warn("problem","残した瞬間を全部は出せません。"+result.problem);
      if (migrate && !moving && result.pending.length) void move(result.pending,source);
    } catch(e) {warn("problem","残した瞬間を全部は出せません。"+e.message);}
    finally {listing--;}
  }
  async function resolved(ref) {
    if (!ref.uuid.startsWith("legacy-")) return ref;
    const result=await call("list",{raw});
    const item=result.items.find(r=>r.uuid===result.legacy[+ref.uuid.slice(7)]);
    if (!item) throw Error("一覧を開き直してください");
    return item;
  }
  async function write(action,ref,data) {
    if (listing || ref?.uuid.startsWith("legacy-")) deferred=true;
    writing++;
    revision++;
    try {
      const current=ref && await resolved(ref);
      const result=await call(action,{raw:action==="keep"?undefined:raw,id:current?.uuid,seen:current?.mark,...data});
      if ("conflict" in result) return result;
      if (action==="keep") items.unshift(result);
      else items=items.flatMap(r=>r.uuid===ref.uuid || r.uuid===current.uuid ? (action==="hide" ? [] : [result]) : [r]);
      notify();
      return result;
    } finally {
      revision++;
      if (!--writing && deferred) void refresh();
    }
  }
  window.addEventListener("focus",()=>{if(visible()) void refresh();});
  document.addEventListener("toggle",event=>{
    if (event.target.id==="rangeNames" && event.newState==="closed" && deferred) void refresh();
    showWarning();
  },true);
  requestAnimationFrame(()=>setTimeout(()=>{
    void refresh();
    const observer=new IntersectionObserver(showWarning);
    const watch=()=>{const el=document.getElementById("refList"); if(el) observer.observe(el);};
    watch();
    document.addEventListener("click",()=>{if(warnings.size) requestAnimationFrame(showWarning);},true);
  },0));
  return {
    rebase(ref) {
      const start = ref.excerpt.a, length = ref.excerpt.b-start;
      const capped = ref.b>ref.excerpt.b && length===60*44100;
      // 初期の直しだけは区間の頭を基準にしている。
      if (ref.songBeat) {
        for (const beat of [ref.songBeat,ref.corrections,...Object.values(ref.estimates ?? {})])
          if (beat?.offset != null) beat.offset -= start/44100;
      }
      if (ref.parts?.corrections) ref.parts.corrections = ref.parts.corrections.map(([key,value]) =>
        [key.replace(/^(\d+):(\d+):/,(_,a,b)=>Math.max(0,a-start)+":"+Math.min(length,b-start)+":"),value]);
      ref.a=0;
      delete ref.b;
      delete ref.key;
      return capped ? "元の音声が見つかりません。残した範囲の、はじめの60秒だけを開いています"
        : "元の音声が見つかりません。残した範囲だけを開いています";
    },
    all:()=>items.map(row=>Array.isArray(row.profile) ? {...row,profile:row.profile.slice()} : {...row}),
    subscribe(fn) {listeners.add(fn); return ()=>listeners.delete(fn);},
    refresh,
    keep:row=>write("keep",null,{row,created:new Date().toISOString()}),
    rename:(ref,name)=>write("rename",ref,{seen:ref.mark,before:ref.rangeName || "",name}),
    remove:ref=>write("hide",ref,{}),
    open:async ref=>call("open",{raw,id:(await resolved(ref)).uuid}),
    audio:id=>call("audio",{id}),
  };
})();

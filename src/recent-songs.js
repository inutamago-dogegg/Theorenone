function recentTime(time, now = new Date()) {
  const d = new Date(time);
  if (time == null || !Number.isFinite(+d)) return "日時不明";
  const clock = [d.getHours(), d.getMinutes()].map(n => String(n).padStart(2,"0")).join(":");
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate()-1);
  if (d.toDateString() === now.toDateString()) return clock;
  const year = d.getFullYear() === now.getFullYear() ? "" : d.getFullYear()+"年";
  const day = year + (d.getMonth()+1)+"月"+d.getDate()+"日";
  return (d.toDateString() === yesterday.toDateString() ? year ? "昨日（"+day+"）" : "昨日" : day)+" "+clock;
}

function recentSummary(song) {
  const names = new Map();
  for (const t of song.tracks) {
    const name = trackLabel(t, false);
    names.set(name, (names.get(name) || 0)+1);
  }
  const shown = [...names].slice(0,3);
  const rest = song.tracks.length - shown.reduce((n,[,count]) => n+count,0);
  const tracks = shown.map(([name,count]) => name+(count > 1 ? "×"+count : "")).join("、");
  const bars = Math.ceil(song.grid.number(song.plan.end))-1;
  const hasSound = song.patterns.some(p => p.steps) || song.tracks.some(t =>
    t.regions?.length || t.performance?.length || t.clips.some(c => c.notes.length));
  return {hasSound, detail:tracks+(rest ? "　ほか"+rest+"トラック" : "")+"　"+bars+"小節"};
}

function recentRange({grid,plan}) {
  let first = Infinity;
  for (const events of [plan.notes,plan.regions])
    for (const event of events) first = Math.min(first,event.start);
  if (!Number.isFinite(first)) return null;
  const bar = first < grid.at(9) ? 1 : Math.floor(grid.number(first));
  return {bar, from:grid.at(bar), to:Math.min(plan.end,grid.at(bar+8))};
}

function recentPlayer(box) {
  let active;
  function cancel(message = "") {
    if (!active) return;
    const {button,status,nodes} = active;
    active = null;
    for (const node of nodes) node.stop();
    button.textContent = "▶";
    button.setAttribute("aria-pressed","false");
    status.textContent = message;
  }
  box.stopPreview = cancel;
  box.addEventListener("close", () => { if (!box.open) cancel(); });
  box.addEventListener("cancel", () => cancel());
  return async (button,status,read) => {
    if (active?.button === button) return cancel();
    cancel();
    stop();
    $("waveform")?.pauseReference?.();
    const job = active = {button,status,nodes:new Set()};
    const current = () => active === job && box.open && button.isConnected;
    button.textContent = "■";
    button.setAttribute("aria-pressed","true");
    status.textContent = "準備中…";
    let failure = "曲を読み込めません";
    try {
      unlock();
      const song = parse(await read());
      if (!current()) return;
      const plan = song.plan;
      if (plan.instruments.some(v => v && !v.plugin.startsWith("sf2:")) ||
          [...plan.inserts,...Object.values(plan.outputFx)].some(chain => chain.some(v => !v.native && !v.bypass)))
        return cancel("外部音源やエフェクトを使う曲は、開いてから聴いてください");
      const range = recentRange(song);
      if (!range) return cancel("再生できる音がありません");
      failure = "音声ファイルが見つからないため、試聴できません";
      for (const id of dependencies(song)) {
        await request("asset/"+id,{});
        if (!current()) return;
      }
      failure = "試聴できません。音源と音声出力を確認してください";
      const input = await prepareInstruments(safeAudioPlan(plan)), clock = timeline(plan);
      let when = 0;
      for (let from = range.from; from < range.to && current();) {
        if (when > ctx.currentTime+1) {
          await new Promise(resolve => setTimeout(resolve,60));
          continue;
        }
        const to = Math.min(range.to,Math.round(clock.tick(clock.seconds(from)+2)));
        const {buffer} = await renderEffectChunk(input,from,to,clock,plan);
        if (!current()) return;
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(outputNode());
        node.onended = () => {
          job.nodes.delete(node);
          if (current() && to === range.to) cancel();
        };
        when = Math.max(when,ctx.currentTime+0.01);
        node.start(when);
        job.nodes.add(node);
        status.textContent = range.bar+"小節目から試聴中";
        when += buffer.duration;
        from = to;
      }
    } catch {
      if (current()) cancel(failure);
    }
  };
}

function recentActions(file) {
  const actions = file.missing ? [["relocate","場所を選び直す"]] : [["duplicate","複製"]];
  if (!file.missing && file.canTrash) actions.push(["trash","ごみ箱へ送る"]);
  return [...actions,["remove","一覧から外す"]];
}

function recentMenu(row,file,run) {
  const more = document.createElement("button");
  more.className = "recentMore";
  more.textContent = "…";
  more.setAttribute("aria-label",file.name+"の操作");
  more.setAttribute("aria-haspopup","menu");
  more.setAttribute("aria-expanded","false");
  row.append(more);
  let menu;
  function close() {
    menu?.remove();
    menu = null;
    more.setAttribute("aria-expanded","false");
  }
  function show(last) {
    close();
    menu = document.createElement("div");
    menu.setAttribute("role","menu");
    for (const [action,label] of recentActions(file)) {
      const option = document.createElement("button");
      option.setAttribute("role","menuitem");
      option.tabIndex = -1;
      option.textContent = label;
      option.onclick = () => { close(); more.focus(); run(action); };
      menu.append(option);
    }
    menu.onkeydown = e => {
      const step = {ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[e.key];
      if (!step && e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (!step) { close(); more.focus(); return; }
      const items = [...menu.children];
      items[(items.indexOf(e.target)+step+items.length)%items.length].focus();
    };
    row.append(menu);
    more.setAttribute("aria-expanded","true");
    (last ? menu.lastChild : menu.firstChild).focus();
  }
  more.onclick = () => menu ? close() : show(false);
  more.onkeydown = e => {
    if (["ArrowUp","ArrowDown"].includes(e.key)) {
      e.preventDefault();
      show(e.key === "ArrowUp");
    }
  };
  row.onfocusout = e => {
    if (menu && !menu.contains(e.relatedTarget) && e.relatedTarget !== more) close();
  };
}

function installRecentSongs(box,openDraft) {
  const listen = recentPlayer(box);
  let summaries = new Map();
  const pending = new Map();
  const notices = [];
  const undoHere = new Set();
  click("recent",() => { undoHere.clear(); return render(); });
  async function render(focus) {
    box.stopPreview();
    const rows = document.createElement("div");
    rows.setAttribute("aria-busy","true");
    $("recentRows").replaceChildren(rows);
    if (!box.open) box.showModal();
    for (const message of notices.splice(0)) {
      const notice = document.createElement("div");
      notice.setAttribute("role","status");
      notice.textContent = message;
      rows.append(notice);
    }
    const now = new Date();
    function item(name,time,detail,open,read,current,error) {
      const row = document.createElement("div"), button = document.createElement("button");
      row.className = "recentSong";
      button.className = "recentOpen";
      button.disabled = !!error;
      for (const text of [name+(current ? "　開いている曲" : ""),time === "live" ? "編集中" : recentTime(time,now),[detail,error].filter(Boolean).join("　")]) {
        const span = document.createElement("span");
        span.textContent = text;
        button.append(span);
      }
      button.onclick = () => { box.stopPreview(); box.close(); open(); };
      row.append(button);
      if (!error) {
        const play = document.createElement("button"), status = document.createElement("div");
        play.className = "recentListen";
        play.textContent = "▶";
        play.setAttribute("aria-label",button.textContent+"を試聴");
        play.setAttribute("aria-pressed","false");
        status.setAttribute("role","status");
        play.onclick = () => listen(play,status,read);
        row.append(play,status);
      }
      rows.append(row);
      return row;
    }
    const files = songRequest("list",{manage:true}).catch(() => null);
    const previous = summaries;
    summaries = new Map();
    let drafts = [];
    try { drafts = songDrafts(); } catch { rows.append("下書きを読み込めません"); }
    const live = {text:src,key:draftKey,time:"live",name:$("title").value};
    if (songChanged() && !drafts.some(d => d?.key === draftKey && d.text === src && d.name === live.name))
      drafts = [live,...drafts];
    let start = performance.now(), marked = false;
    for (const entry of drafts) {
      const d = entry ?? {};
      if (performance.now()-start > 8) {
        await new Promise(resolve => setTimeout(resolve,0));
        if (!box.open || !rows.isConnected) return;
        start = performance.now();
      }
      let info = summaries.get(d.text) || previous.get(d.text);
      if (!info) {
        try { info = recentSummary(parse(d.text)); }
        catch { info = {error:"下書きを読み込めません"}; }
      }
      summaries.set(d.text,info);
      const current = d.key === draftKey && d.text === src && d.name === live.name;
      if (!info.error && !info.hasSound && !current) continue;
      marked ||= current;
      const name = !d.name || d.name === "Untitled" ? "名前のない曲" : d.name;
      item(name+"　下書き",d.time,info.detail,() => {
        if (d !== live) openDraft(d);
      },()=>d.text,current,info.error);
    }
    const list = await files;
    if (!rows.isConnected || !box.open) return;
    if (!list) {
      rows.setAttribute("aria-busy","false");
      return rows.append("保存した曲の一覧を読み込めません");
    }
    const counts = new Map();
    for (const f of list) if (!f.undo) counts.set(f.name,(counts.get(f.name)||0)+1);
    start = performance.now();
    for (const f of list) {
      if (f.undo && !f.trashed && !f.restored && !undoHere.has(f.id)) continue;
      if (performance.now()-start > 8) {
        await new Promise(resolve => setTimeout(resolve,0));
        if (!box.open || !rows.isConnected) return;
        start = performance.now();
      }
      const status = document.createElement("div");
      status.setAttribute("role","status");
      async function run(action) {
        if (pending.has(f.id)) return;
        let shared;
        if (action === "trash") {
          try { shared = JSON.parse(localStorage.activeSong || "null")?.id; } catch {}
        }
        if (action === "trash" && f.id === activeFile?.id) {
          status.textContent = "開いている曲です。別の曲を開いてから、ごみ箱へ送ってください";
          return;
        }
        status.textContent = action === "trash" ? "ごみ箱へ移動中…" : "処理中…";
        pending.set(f.id,status.textContent);
        try {
          const result = await songRequest(action,{id:f.id,active:activeFile?.id ?? null,shared});
          status.textContent = "";
          if (result?.message) notices.push(result.message);
          if (result && box.open) {
            if (action === "remove" && rows.isConnected) undoHere.add(result.focus);
            pending.delete(f.id);
            return render(rows.isConnected ? result.focus : null);
          }
        } catch (e) {
          if (status.isConnected && box.open) status.textContent = e.message;
          else {
            notices.push(e.message);
            if (box.open) return render(f.id);
          }
        } finally { pending.delete(f.id); }
      }
      status.textContent = pending.get(f.id) || "";
      if (f.undo) {
        const row = document.createElement("div"), undo = document.createElement("button");
        row.className = "recentSong recentUndo";
        undo.textContent = "戻す";
        undo.onclick = () => run("restore");
        row.append(f.name+(f.restored ? "を元の場所に戻しました。一覧に戻せます" :
          f.trashed ? "をごみ箱へ送りました" : "を一覧から外しました"),undo,status);
        rows.append(row);
        if (focus === f.id) undo.focus();
        continue;
      }
      const row = item(f.name,f.time,counts.get(f.name)>1 ? f.path : "",()=>loadSong(f.id),async () => {
        const [,body] = await songRequest("preview",{id:f.id});
        return /\.theopack$/i.test(f.name) ? unpack(body) : body.text();
      },!marked && f.id === activeFile?.id,f.missing && "見つかりません");
      row.classList.add("recentFile");
      recentMenu(row,f,run);
      row.append(status);
      if (focus === f.id) row.querySelector(f.missing ? ".recentMore" : ".recentOpen").focus();
    }
    if (!rows.hasChildNodes()) rows.textContent = "最近の曲はありません";
    rows.setAttribute("aria-busy","false");
  }
}

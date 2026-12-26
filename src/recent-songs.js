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

function installRecentSongs(box,openDraft) {
  const listen = recentPlayer(box);
  let summaries = new Map();
  click("recent",async () => {
    box.stopPreview();
    const rows = document.createElement("div");
    $("recentRows").replaceChildren(rows);
    box.showModal();
    const now = new Date();
    function item(name,time,detail,open,read,current,error) {
      const row = document.createElement("div"), button = document.createElement("button");
      row.className = "recentSong";
      button.className = "recentOpen";
      button.disabled = !!error;
      for (const text of [name+(current ? "　開いています" : ""),time === "live" ? "編集中" : recentTime(time,now),[detail,error].filter(Boolean).join("　")]) {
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
    }
    const files = songRequest("list",{}).catch(() => null);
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
    if (!list) return rows.append("保存した曲の一覧を読み込めません");
    const counts = new Map();
    for (const f of list) counts.set(f.name,(counts.get(f.name)||0)+1);
    for (const f of list) {
      item(f.name,f.time,counts.get(f.name)>1 ? f.path : "",()=>loadSong(f.id),async () => {
        const [,body] = await songRequest("preview",{id:f.id});
        return /\.theopack$/i.test(f.name) ? unpack(body) : body.text();
      },!marked && f.id === activeFile?.id,f.missing && "見つかりません");
    }
    if (!rows.hasChildNodes()) rows.textContent = "最近の曲はありません";
  });
}

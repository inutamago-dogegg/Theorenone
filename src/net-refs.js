// 右の列。検索が進んでも、開いた物と既に並んだ行には触れない。
globalThis.netRefs = (() => {
  const lane = $("refLane"), listeners = new Set();
  const messages = {offline:"つながりません",missing:"見つかりません",login:"Codexに入っていません",busy:"混んでいて届かない絵があります",
    other:"開けません"};
  function said(problem) {
    return /^limit/.test(problem) ? codexFailure(problem) : messages[problem] || messages.other;
  }
  function warn(problem,anchor) {
    callout.show(said(problem),anchor);
  }
  async function request(name,data={}) {
    const file = data instanceof File;
    const answer = await fetch("/refs/"+name+(file ? "/"+encodeURIComponent(data.name) : ""),{
      method:"POST",headers:{"X-Theorenone":"1","Content-Type":file ? data.type || "application/octet-stream" : "application/json"},
      body:file ? data : JSON.stringify(data)
    });
    const body = await answer.text();
    if (name === "own" && (answer.status === 404 || body === "unknown route" || /^\s*</.test(body))) throw Error("unavailable");
    const result = JSON.parse(body || "{}");
    if (!answer.ok || (result.problem && name !== "more")) throw Error(result.problem || "other");
    return result;
  }
  function el(tag,cls,text) {
    const node = document.createElement(tag);
    node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function button(mark,label,run) {
    const b = el("button","",mark);
    b.title = label;
    b.setAttribute("aria-label",label);
    b.onclick = async () => {
      try { await run(b); } catch (e) { warn(e.message,b); }
    };
    return b;
  }
  function https(value) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:") return url;
    } catch {}
  }
  const read = key => personalRecords.value("codex","netRefs",key) || [];
  let key = draftKey, identity = songIdentity, links = read(key);
  let root, input, back, filters, list, foot, progress, current, historyBox, file, wide;
  let opened, frame, clock, pauseWithSong = true, wasPlaying = playing, visible = false;
  let search, ticket = 0, previous = [], rows = [], mine, medium = "", undo, selection = 0;
  let fit, grid, afterFind, closeMenu = ()=>{};
  const same = (a,b)=>a && (a.url && a.url === b.url || a.id && a.id === b.id);
  function touch() {
    if (search) search.touched = true;
  }
  function watch(box) {
    box.addEventListener("scroll",()=>{ if (box.scrollTop>0) touch(); });
    for (const name of ["pointerover","focusin","click"])
      box.addEventListener(name,e=>{ if (e.target.closest(".nrRow,.nwCard")) touch(); },true);
  }
  // 広い一覧のキー操作は window で受け取られる。
  window.addEventListener("keydown",e=>{
    if (e.code !== "Space" && e.target.closest?.(".nrList,.nwGrid")) touch();
  },true);
  function showFit(batch) {
    fit.hidden = !batch?.length;
    fit.textContent = fit.hidden ? "" : "合う物"+batch.length+"件を上へ";
  }
  // 後から届いた分は、前の合う物の後へ足す。ボタンで上げた時は、押した分が見えるように先へ出す。
  function raise(pressed) {
    const batch = search.fit.map(row=>rows.find(r=>same(r,row)) || row), before = search.raised || [];
    search.raised = pressed ? [...batch,...before] : [...before,...batch];
    // 同じく合う曲なら、中で鳴らして時刻まで残せる所の物を先に置く。
    const later = row=>row.medium === "song" && !players[https(row.embed)?.hostname];
    if (!pressed) search.raised = [...search.raised.filter(r=>!later(r)),...search.raised.filter(later)];
    search.fit = null;
    showFit();
    display([...search.raised,...rows],0,true);
  }
  const link = row => links.find(x=>x.id === row.id);
  const write = () => personalRecords.write("codex","netRefs",links,key);
  const repaint = () => root?.querySelectorAll(".nrKeep").forEach(b=>paint(b,b.row));
  function changed() {
    repaint();
    for (const run of listeners) run();
  }
  // 大きな絵は読み終わるまで数秒かかるので、その間は＋を薄くし、二度押しても一度だけ残す。
  const saving = new Map();
  async function keep(row) {
    if (!row.kept && !row.open) {
      if (!saving.has(row)) {
        saving.set(row,request("keep",{row}).finally(()=>{ saving.delete(row); repaint(); }));
        repaint();
      }
      const saved = await saving.get(row);
      Object.assign(row,saved.row,{kept:true});
    }
    return row;
  }
  async function setHere(row,on=true) {
    touch();
    const song = songIdentity;
    if (on) await keep(row);
    if (song !== songIdentity) return;
    syncSong();
    if (on && !link(row)) links.unshift({id:row.id,title:row.title,at:opened === row ? clock ?? 0 : 0,text:""});
    if (!on) links = links.filter(x=>x.id !== row.id);
    write();
    changed();
    if (!on && row.missing) display(rows.filter(r=>r !== row));
    return row;
  }
  function paint(b,row) {
    const on = !!link(row);
    b.textContent = on ? "✓" : "＋";
    b.title = on ? "この曲から外す" : "この曲の参考に入れる";
    b.setAttribute("aria-label",b.title);
    b.setAttribute("aria-pressed",on);
    b.setAttribute("aria-busy",saving.has(row));
    b.style.opacity = saving.has(row) ? .35 : "";
  }
  function mark(row) {
    const save = button("","",()=>setHere(row,!link(row)));
    save.className = "nrKeep";
    save.row = row;
    paint(save,row);
    return save;
  }
  function similar(row) {
    const b = button("似た物","似た物を探す",()=>{
      input.value = "「"+row.title+"」に似た物";
      finding();
      return find(false,false,row);
    });
    b.className = "nrSimilar";
    return b;
  }
  // 開いている一つの題とボタン。
  function about(row,first=[],rest=[]) {
    const head = el("div","nrHead"), tools = el("div","nrTools");
    head.append(description(row),mark(row),button("×","閉じる",close));
    tools.append(...first,similar(row),...(row.url ? [site(row)] : []),...rest);
    return [head,tools];
  }
  function description(row) {
    const box = el("span","nrName");
    box.append(el("span","",row.title),el("small","",[row.author,row.site].filter(Boolean).join(" · ")));
    if (row.near) box.append(el("small","",row.near));
    return box;
  }
  async function remove(row) {
    const before = rows;
    await request("hide",{ids:[row.id]});
    if (rows !== before) return;
    if (opened?.id === row.id) close();
    const index = rows.indexOf(row);
    const restore = async () => {
      if (undo !== restore) return;
      await request("show",{ids:[row.id]});
      undo = null;
      if (source === rows) {
        rows.splice(index,0,row);
        display(rows);
      } else if (!search) await own();
      changed();
    };
    undo = restore;
    rows.splice(index,1);
    display(rows);
    const source = rows;
    changed();
    callout.show(row.title,line(index) || list,{label:"戻す",run:()=>restore().catch(e=>warn(e.message))});
  }
  const kinds = [["","すべて"],["music","曲"],["video","動画"],["picture","絵"],["comic","漫画"],["page","ほか"]];
  // 残した絵は、元の大きさのまま並べると重いので、小さくした物を受け取る。
  const marks = {
    song:"M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-5 0a2.5 2.5 0 0 1 5 0M19 16a2.5 2.5 0 1 1-5 0a2.5 2.5 0 0 1 5 0",
    video:"M3 5h18v14H3zM10 9v6l5-3z",
    picture:"M3 5h18v14H3zM3 17l5-5l4 4l3-3l6 5M16.5 9h.01",
    comic:"M4 3h16v18H4zM4 11h16M13 3v8M10 11v10",
    page:"M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"
  };
  marks.audio = marks.song;
  const thumb = row=>https(row.cover) ? row.cover : /^\/beside\/[\w-]+$/.test(row.cover) ? row.cover+"?small" : "";
  const line = i=>list.querySelectorAll(".nrRow")[i];
  const kind = row => ["audio","midi","song"].includes(row.medium) ? "music" : row.medium;
  function filter() {
    list.classList.toggle("long",list.children.length > 3);
    const types = new Set(rows.map(kind));
    if (types.size < 2 || !types.has(medium)) medium = "";
    filters.style.visibility = types.size ? "visible" : "hidden";
    for (const b of filters.children) b.setAttribute("aria-pressed",b.value === medium);
    let head;
    for (const item of list.children) {
      if (item.matches("h4")) { head = item; head.hidden = true; continue; }
      item.hidden = !!medium && item.dataset.kind !== medium;
      if (head && !item.hidden) head.hidden = false;
    }
  }
  function image(row,src,cls="") {
    // 一覧の小さな枠には種類の印、大きな枠にはサイトの名前。
    const none = ()=>{
      const box = el("div",cls+" nrNone",cls ? row.site || row.title : "");
      if (!cls) box.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+(marks[row.medium] || marks.page)+'"/></svg>';
      return box;
    };
    if (!src) return none();
    const pic = el("img",cls);
    pic.alt = "";
    if (!cls) pic.loading = "lazy";
    pic.referrerPolicy = "no-referrer";
    pic.onerror = ()=>pic.replaceWith(none());
    pic.src = src;
    return pic;
  }
  function append(batch,received,raised) {
    for (const row of batch) {
      if (same(search?.like,row)) { received?.push(row); continue; }
      const prior = rows.find(r=>same(r,row));
      received?.push(prior || row);
      if (prior) continue;
      const last = rows.at(-1);
      rows.push(row);
      if (mine && (!last || mine.has(last) !== mine.has(row)))
        list.append(el("h4","",mine.has(row) ? "この曲" : "これまでに残した物"));
      const line = el("div","nrRow");
      line.dataset.kind = kind(row);
      const view = button("",row.title,b=>open(row,b));
      view.className = "nrView";
      view.disabled = !!row.missing;
      if (!row.missing) view.append(image(row,thumb(row)));
      view.append(description(row));
      line.append(view,...(row.missing ? [] : [similar(row)]),...(row.missing && !link(row) ? [] : [mark(row)]));
      line.oncontextmenu = e=>{
        if (!row.kept || row.open || row.missing) return;
        e.preventDefault();
        callout.show(row.title,view,{label:"資料から消す",run:()=>remove(row).catch(e=>warn(e.message))});
      };
      list.append(line);
    }
    filter();
    if (search) globalThis.netRefsWide?.results(rows,raised);
  }
  function display(batch,top=0,raised=false) {
    rows = [];
    list.replaceChildren();
    for (const box of [filters,list]) box.classList.toggle("kept",!!mine);
    append(batch,null,raised);
    list.scrollTop = top;
  }
  function cancel() {
    ticket++;
    if (search?.busy && search.find != null) request("stop",{find:search.find}).catch(()=>{});
    if (search) search.busy = false;
    notice();
  }
  function notice(detail="") {
    const problem = search?.problem;
    const message = problem ? said(problem) : "";
    // 進みは一行に収め、止まった訳は最後まで見せる。
    progress.classList.toggle("brief",!message);
    if (search?.busy) {
      if (progress.lastChild?.title !== "止める")
        progress.replaceChildren(el("span",""),button("■","止める",cancel));
      progress.firstChild.textContent = ["検索中",message,detail].filter(Boolean).join("　");
    } else if (message)
      progress.replaceChildren(el("span","",message),button("もう一度","もう一度",()=>find(false,true)));
    else progress.replaceChildren();
  }
  async function own(again) {
    const token = ++ticket, text = input.value.trim();
    const local = ReferenceDesk.rows().filter(r=>r.title.toLowerCase().includes(text.toLowerCase()));
    const query = (ids=[])=>request("own",{text,media:[],ids,from:0,count:Math.max(300,ids.length)});
    const pinnedLinks = links.slice(0,300);
    const ids = text ? [] : pinnedLinks.filter(l=>!local.some(r=>r.id === l.id)).map(l=>l.id);
    try {
      const [recent,pinned] = await Promise.all([query(),ids.length ? query(ids) : {rows:[]}]);
      if (token !== ticket) return;
      const all = [...local,...pinned.rows,...recent.rows];
      const first = text ? [] : pinnedLinks.map(l=>all.find(r=>r.id === l.id) || {...l,missing:true});
      const next = [...first,...local,...recent.rows], key = JSON.stringify(next);
      // 読み直した後に同じ中身なら、見ている所を動かさない。
      if (again !== key) mine = text ? null : new Set(first);
      if (again !== key) display(next,again ? list.scrollTop : 0);
      if (recent.loading || recent.stale) setTimeout(()=>{ if (token === ticket) own(key); },300);
    } catch (e) {
      if (token === ticket) {
        mine = null;
        display(local);
        if (text) warn(e.message,input);
      }
    }
  }
  function snapshot() {
    return {...search,rows:[...rows],medium,top:list.scrollTop,busy:false};
  }
  function restore(item) {
    cancel();
    last = null;
    search = item;
    afterFind = item.find;
    showFit(item.fit);
    input.value = item.text;
    finding();
    medium = item.medium || "";
    mine = null;
    display(item.rows,item.top);
    notice();
    back.hidden = !previous.length;
    historyBox.replaceChildren();
  }
  async function find(follow=true,retry=false,like=search?.like) {
    const text = retry ? search.text : input.value.trim();
    if (!text) return;
    historyBox.replaceChildren();
    const prior = !retry && (last || (search && snapshot()));
    if (prior) previous.push(prior);
    last = null;
    cancel();
    const token = ticket, after = retry ? search.after : follow ? afterFind : undefined;
    if (like && text !== "「"+like.title+"」に似た物") like = undefined;
    showFit();
    search = {text,after,like,busy:true};
    list.scrollTop = 0;
    if (grid) grid.scrollTop = 0;
    back.hidden = !previous.length;
    mine = null;
    if (!retry) {
      medium = "";
      display([]);
    }
    notice();
    try {
      if (/^https?:\/\//i.test(text)) {
        const {row} = await request("look",{url:text});
        if (ticket !== token) return;
        await setHere(row);
        if (ticket === token) { append([row]); await open(row); }
        return;
      }
      const saved = text=>request("own",{text,media:[],ids:[],from:0,count:8})
        .then(r=>Array.isArray(r.rows) ? r.rows : []).catch(()=>[]);
      const initial = like ? like.author ? await saved(like.author) : [] : await saved(text);
      if (token !== ticket) return;
      append(initial);
      const {find} = await request("find",{text,after,like});
      if (token !== ticket) return request("stop",{find});
      afterFind = search.find = find;
      let seen = 0, expanded = false;
      const received = [];
      while (token === ticket && search.busy) {
        const part = await request("more",{find,seen,fit:search.gotFit || 0});
        if (token !== ticket) return;
        if (!Array.isArray(part.rows) || typeof part.done !== "boolean") throw Error(part.problem || "other");
        for (const {at,near} of part.changed || []) {
          const row = received[at], shown = line(rows.indexOf(row));
          if (!shown || row.near === near) continue;
          row.near = near;
          shown.querySelector(".nrView").lastElementChild.replaceWith(description(row));
        }
        append(part.rows,received);
        if (part.fit?.length) {
          search.gotFit = (search.gotFit || 0)+part.fit.length;
          search.fit = [...(search.fit || []),...part.fit.filter(row=>!same(like,row))];
          if (search.touched || list.scrollTop>0 || grid?.scrollTop>0 ||
              document.querySelector(".nrRow:hover,.nwCard:hover")) showFit(search.fit);
          else raise();
        }
        seen += part.rows.length;
        if (part.problem) search.problem = part.problem;
        if (!part.done) notice(Math.floor(part.seconds || 0)+"秒"+(part.doing?.host ? "　"+part.doing.host : ""));
        if (!expanded && part.words?.length) {
          expanded = true;
          const extra = await Promise.all(part.words.map(saved));
          if (token !== ticket) return;
          append(extra.flat());
        }
        if (part.done) break;
        await new Promise(resolve=>setTimeout(resolve,300));
      }
    } catch (e) {
      if (token === ticket) search.problem = e.message || "other";
    } finally {
      if (token === ticket) { search.busy = false; notice(); }
    }
  }

  // サイトの時刻を秒にそろえる。送り先は入口が返した埋め込みの origin に限る。
  const youtube = {
    init:()=>[{event:"listening",id:1,channel:"widget"}],
    auto:"autoplay=1",
    on:m=>({0:false,1:true,2:false,5:false})[m.event === "onStateChange" ? m.info : m.info?.playerState],
    time:m=>m.info?.currentTime,
    pause:()=>[{event:"command",func:"pauseVideo",args:[]}],
    play:t=>[{event:"command",func:"seekTo",args:[t,true]},{event:"command",func:"playVideo",args:[]}]
  };
  const players = {
    "www.youtube.com":youtube,"www.youtube-nocookie.com":youtube,
    "player.vimeo.com":{
      init:()=>["timeupdate","play","pause","ended"].map(value=>({method:"addEventListener",value})),
      auto:"autoplay=1", on:m=>({play:true,pause:false,ended:false})[m.event],
      time:m=>m.data?.seconds,
      pause:()=>[{method:"pause"}], play:t=>[{method:"setCurrentTime",value:t},{method:"play"}]
    },
    "w.soundcloud.com":{
      init:()=>["playProgress","play","pause","finish"].map(value=>({method:"addEventListener",value})),
      first:t=>[{method:"seekTo",value:t*1000}],
      auto:"auto_play=true", on:m=>({play:true,pause:false,finish:false})[m.method],
      time:m=>m.value?.currentPosition/1000,
      pause:()=>[{method:"pause"}], play:t=>[{method:"seekTo",value:t*1000},{method:"play"}]
    },
    "embed.nicovideo.jp":{
      init:()=>[], object:true,
      begin:()=>[{sourceConnectorType:1,playerId:"1",eventName:"play"}],
      on:m=>m.eventName === "playerStatusChange" ? m.data?.playerStatus === 2 : undefined,
      // 時刻の単位は公開されていない。同じ知らせの長さを、秒と分かっている長さと比べて決める。
      time:(m,f)=>{
        if (m.eventName === "loadComplete") f.seconds = m.data?.videoInfo?.lengthInSeconds;
        if (m.eventName !== "playerMetadataChange" || !f.seconds || !m.data?.duration) return;
        f.unit = m.data.duration > f.seconds*10 ? 1000 : 1;
        return m.data.currentTime/f.unit;
      },
      pause:()=>[{sourceConnectorType:1,playerId:"1",eventName:"pause"}],
      play:(t,f)=>[...(f.unit ? [{sourceConnectorType:1,playerId:"1",eventName:"seek",data:{time:t*f.unit}}] : []),
        {sourceConnectorType:1,playerId:"1",eventName:"play"}]
    },
    "open.spotify.com":{
      init:()=>[{command:"load_complete"}], object:true,
      begin:()=>[{command:"play"}], seek:t=>[{command:"seek",timestamp:t}],
      on:m=>typeof m.payload?.isPaused === "boolean" ? !m.payload.isPaused : undefined,
      time:m=>m.payload?.position/1000,
      // playは頭から鳴らし直すので、飛んだ後はresumeを送る。試聴が終わった後は、鳴り出してからしか飛べない。
      late:true,
      pause:()=>[{command:"pause"}], play:t=>[{command:"seek",timestamp:t},{command:"resume"}]
    }
  };
  function send(action,t) {
    if (!frame?.api) return;
    for (const msg of frame.api[action](t,frame))
      frame.contentWindow?.postMessage(frame.api.object ? msg : JSON.stringify(msg),frame.origin);
  }
  window.addEventListener("message",e=>{
    if (!frame?.api || e.source !== frame.contentWindow || e.origin !== frame.origin) return;
    let msg = e.data;
    if (typeof msg === "string") {
      try { msg = JSON.parse(msg); } catch { return; }
    }
    if (!msg) return;
    if (msg.event === "onError" || msg.event === "error") return refused();
    if (msg.method === "ready" || msg.event === "ready" || msg.type === "ready") send("init");
    // 押して開いた物は、その一押しで鳴らす。
    if (!frame.begun && frame.api.begin && (msg.type === "ready" || msg.eventName === "loadComplete")) {
      frame.begun = true;
      send("begin");
    }
    // 参考が鳴り始めた時だけ、自分の曲を止める。鳴っている間の知らせでは止めない。
    const on = frame.api.on(msg);
    if (on && !frame.on && pauseWithSong && playing) stopSong();
    if (on != null) frame.on = on;
    // 番地で始まりを渡せない所は、鳴り始めた時に一度だけ前の所へ飛ぶ。
    if (on && frame.from && frame.api.first) {
      send("first",frame.from);
      frame.from = 0;
    }
    const t = frame.api.time(msg,frame);
    if (Number.isFinite(t) && t >= 0) clock = t;
  });
  function jumpTo(at) {
    const f = frame;
    // Spotifyは試聴が終わっても止まったと知らせないので、知らせを待たずに曲を止める。
    if (pauseWithSong && playing) stopSong();
    // まだ鳴り始めていなければ、鳴り始めた時に飛ぶ。
    f.from = f.on == null ? at : 0;
    send("play",at);
    if (!f.api.late) return;
    // 飛べたかを一秒ごとに確かめ、違う所なら送り直す。鳴った後に止まったら、本人が止めたので何もしない。
    f.aim = at;
    let heard = !!f.on;
    const token = f.turn = {}, begun = performance.now();
    const check = ()=>{
      const passed = (performance.now()-begun)/1000;
      if (frame !== f || f.turn !== token || f.aim == null || passed>6) return;
      if (!f.on) {
        if (heard) return;
        send("begin");
      } else {
        heard = true;
        if (clock>=at-1 && clock<=at+passed+1) return;
        send("seek",at);
      }
      setTimeout(check,1000);
    };
    setTimeout(check,1000);
  }
  function remember() {
    const saved = opened && link(opened);
    if (saved && clock != null && saved.at !== clock) {
      saved.at = clock;
      write();
    }
  }
  function pause() {
    if (!frame) return;
    frame.aim = null;
    remember();
    if (frame.api && clock != null) send("pause");
    else {
      frame.replaceWith(button("▶","開く",()=>open(opened)));
      frame = null;
    }
  }
  function close() {
    lane.classList.remove("nrSite");
    remember();
    selection++;
    frame = opened = clock = null;
    current.replaceChildren();
  }
  function site(row) {
    return button("サイトで開く",row.site+"で開く",()=>request("site",{url:row.url}));
  }
  function refused() {
    frame = null;
    current.replaceChildren(...about(opened));
  }
  const stamp = t=>Math.floor(t/60)+":"+String(Math.floor(t%60)).padStart(2,"0");
  function moments(row,box,items,focus) {
    box.replaceChildren();
    for (const item of items) {
      const line = el("div","nrTools"), note = el("input","nrNote");
      note.value = item.text || "";
      note.setAttribute("aria-label","メモ");
      note.oninput = ()=>{
        item.text = note.value;
        const saved = link(row);
        if (saved) {
          saved.at = item.at;
          saved.text = note.value;
          write();
        }
      };
      note.onchange = ()=>saveMoment(row,item).catch(e=>warn(e.message,note));
      const jump = button(stamp(item.at),stamp(item.at),()=>{
        if (frame?.api) jumpTo(item.at);
        else if (!frame) return open(row);
      });
      line.append(jump,note);
      box.append(line);
      if (focus === item) note.focus();
    }
  }
  async function saveMoment(row,item) {
    const {moments=[],seen} = await request("item",{id:row.id});
    const next = moments.filter(m=>m.at !== item.at);
    next.push(item);
    next.sort((a,b)=>a.at-b.at);
    const result = await request("change",{id:row.id,seen,moments:next});
    if (result.row || result.moments) throw Error("other");
    return next;
  }
  async function markMoment(row,box,at) {
    const item = {at,text:""};
    await setHere(row);
    const items = await saveMoment(row,item);
    if (opened !== row) return;
    Object.assign(link(row),item);
    write();
    moments(row,box,items,item);
  }
  function player(row,url) {
    const f = frame = el("iframe","");
    f.title = row.title;
    f.origin = url.origin;
    f.api = players[url.hostname];
    f.sandbox = "allow-scripts allow-same-origin allow-popups";
    f.allow = "autoplay; encrypted-media";
    f.onload = ()=>{ if (frame === f) send("init"); };
    f.onerror = ()=>{ if (frame === f) refused(); };
    // 前に止めた所、リンクに付いた時刻から始める。
    const from = f.from = Math.floor(link(row)?.at || row.at || 0);
    if (from && url.hostname === "open.spotify.com") url.searchParams.set("t",from);
    if (from && f.api === youtube) url.searchParams.set("start",from);
    if (from && url.hostname === "player.vimeo.com") url.hash = "t="+from+"s";
    if (url.hostname === "embed.nicovideo.jp") {
      url.searchParams.set("jsapi",1);
      url.searchParams.set("playerId",1);
    }
    const auto = f.api?.auto?.split("=");
    if (auto) url.searchParams.set(...auto);
    // 一段で収まる形。大きな絵の形では、再生のボタンが枠の下に隠れる。
    if (url.hostname === "bandcamp.com" && !url.pathname.includes("artwork="))
      url.pathname = url.pathname.replace("/size=large/","/size=large/artwork=small/"+(url.pathname.includes("/track=") ? "tracklist=false/" : ""));
    // ニコニコは、番地が数字のページの中では開けない。同じアプリをlocalhostの名で挟む。
    if (url.hostname === "embed.nicovideo.jp") {
      if (from) url.searchParams.set("from",from);
      f.origin = "http://localhost:"+location.port;
      f.src = f.origin+"/refs/nico"+url.pathname.replace("/watch","")+url.search;
    } else f.src = url.href;
    const box = el("div","nrMoments"), menu = el("div","nrMenu");
    const toggle = button("自分の曲と一緒に鳴らす","自分の曲と一緒に鳴らす",()=>{
      pauseWithSong = !pauseWithSong;
      check();
      closeMenu();
    });
    const check = ()=>{
      toggle.textContent = (pauseWithSong ? "　 " : "✓ ")+toggle.title;
      toggle.setAttribute("aria-pressed",!pauseWithSong);
    };
    check();
    menu.hidden = true;
    menu.append(toggle);
    const more = button("…","その他",()=>{
      menu.hidden = !menu.hidden;
      more.setAttribute("aria-expanded",!menu.hidden);
    });
    closeMenu = ()=>{
      menu.hidden = true;
      more.setAttribute("aria-expanded",false);
    };
    more.onkeydown = toggle.onkeydown = e=>{
      if (e.key !== "Escape" || menu.hidden) return;
      e.stopPropagation();
      closeMenu();
      more.focus();
    };
    more.setAttribute("aria-expanded",false);
    const add = button("今の所を残す","今の所を残す",()=>{
      // 位置を教えるサイトでは、まだ鳴っていなくても始まりの所を残す。時刻を打つ欄は、教えないサイトだけ。
      if (f.api) return markMoment(row,box,clock ?? from);
      const line = el("label","nrTools nrTimeLine","時刻"), time = el("input","nrTime");
      time.setAttribute("aria-label","時刻");
      time.placeholder = "1:23";
      time.onkeydown = e=>{
        if (e.key === "Escape") line.remove();
        if (e.key !== "Enter" || !/^(?:\d+:)?\d+(?:\.\d+)?$/.test(time.value)) return;
        const at = time.value.split(":").reduce((a,b)=>60*a+Number(b),0);
        if (Number.isFinite(at)) markMoment(row,box,at).catch(err=>warn(err.message,add));
      };
      box.querySelector(".nrTimeLine")?.remove();
      line.append(time);
      box.prepend(line);
      time.focus();
    });
    current.append(f,...about(row,[add],[more]),menu,box);
    if (row.kept) request("item",{id:row.id}).then(data=>{
      if (frame === f && !box.childElementCount) moments(row,box,data.moments || []);
    }).catch(e=>warn(e.message,add));
  }
  async function open(row,anchor=input) {
    touch();
    let url = https(row.embed);
    let embedded = url && url.origin !== location.origin;
    const picture = row.medium === "picture";
    if (!row.open && !embedded && !picture && !https(row.url) &&
        !(row.kept && ["picture","video","audio"].includes(row.medium))) {
      callout.show("開けるリンクがありません",anchor);
      return;
    }
    root.classList.remove("nrFinding");
    // 手元の絵は読み取れた時だけ専用の欄へ渡す。
    if (row.kept && picture && thumb(row)) {
      const token = ++selection, pic = image(row,row.cover,"nrPicture");
      await pic.decode().catch(()=>{});
      if (token !== selection) return;
      if (pic.naturalWidth) {
        if (grid) globalThis.netRefsWide.close();
        return beside.pick(row);
      }
    }
    if (row.kept && row.medium === "video" && !row.embed && !row.url)
      return beside.pick(row);
    ViewMenu.showReference();
    close();
    const token = selection;
    opened = row;
    if (row.open) {
      ReferenceDesk.show(true);
      return row.open();
    }
    lane.classList.add("nrSite");
    ReferenceDesk.show(false);
    // Bandcampは、残した番地だけでは鳴らす画面の番号が分からないので、開く時にページで確かめる。
    if (!embedded && https(row.url)?.hostname.endsWith(".bandcamp.com")) {
      const found = await request("look",{url:row.url}).catch(()=>{});
      if (token !== selection) return;
      row.embed = found?.row?.embed || "";
      embedded = !!(url = https(row.embed));
    }
    if (row.medium === "audio" && row.kept) {
      const res = await fetch("/beside/"+encodeURIComponent(row.id));
      if (!res.ok) throw Error("missing");
      const blob = await res.blob();
      if (token === selection) await ReferenceDesk.open(new File([blob],row.title,{type:blob.type}));
      return;
    }
    if (embedded) player(row,url);
    else if (picture) {
      current.append(image(row,thumb(row) && row.cover,"nrPicture"),...about(row));
    } else if (row.url && ["page","comic"].includes(row.medium)) {
      current.append(...about(row));
    } else if (row.url) refused();
    else warn("missing");
  }

  let last;
  function reset() {
    cancel();
    search = last = null;
    showFit();
    notice();
    previous = [];
    back.hidden = true;
    medium = input.value = "";
    root.classList.remove("nrFinding");
    globalThis.netRefsWide?.results();
    historyBox.replaceChildren();
    return own();
  }
  function syncSong() {
    if (identity !== songIdentity) {
      if (root) close();
      identity = songIdentity;
      key = draftKey;
      links = read(key);
      undo = null;
      if (root) reset();
      changed();
    } else if (key !== draftKey) {
      key = draftKey;
      write();
    }
  }
  async function importFile() {
    const chosen = file.files[0];
    if (!chosen) return;
    file.value = "";
    const song = songIdentity;
    try {
      close();
      await ReferenceDesk.open(chosen);
      if (song !== songIdentity) return;
      ReferenceDesk.show(true);
      if (!ReferenceScore.midi(chosen)) {
        const {row} = await request("file",chosen);
        if (song === songIdentity) await setHere(row);
      }
      if (song === songIdentity) await reset();
    } catch (e) { warn(e.message,file.previousElementSibling); }
  }
  async function history() {
    const token = ticket;
    try {
      const past = await request("past");
      if (token !== ticket || document.activeElement !== input) return;
      historyBox.replaceChildren();
      for (const item of past.rows || past) {
        historyBox.append(button(item.text,item.text,()=>{
          if (search) previous.push(snapshot());
          restore(item);
        }));
      }
    } catch (e) { warn(e.message,input); }
  }
  const wideGrid = ()=>document.querySelector("#netRefsWide:not([hidden]) .nwGrid");
  function finding() {
    if (lane.classList.contains("besideWide")) return;
    const on = document.activeElement === input || !!input.value;
    root.classList.toggle("nrFinding",on);
    if (on && !lane.classList.contains("deskAway") && !lane.classList.contains("idle")) lane.scrollTop = 0;
  }
  function mount(node) {
    root = node;
    const bar = el("div","nrTools nrSearch");
    input = el("input","nrQuery");
    input.type = "search";
    input.placeholder = "雨の夜に合う静かなピアノ";
    input.setAttribute("aria-label","参考を探す");
    input.onclick = history;
    input.onfocus = finding;
    root.addEventListener("focusout",e=>{
      if (!input.value && !root.contains(e.relatedTarget)) root.classList.remove("nrFinding");
    });
    input.oninput = ()=>{
      finding();
      if (search) last = snapshot();
      showFit();
      cancel();
      search = null;
      historyBox.replaceChildren();
      notice();
      if (lane.classList.contains("besideWide")) globalThis.netRefsWide.results();
      else own();
      back.hidden = !last && !previous.length;
    };
    input.onkeydown = e=>{
      if (e.isComposing) return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (!input.value.trim()) return;
        find().catch(err=>warn(err.message,input));
        // 探し始めたら、Spaceは曲へ、矢印は並びへ効くようにする。
        (wideGrid() || list).focus({preventScroll:true});
      }
      if (e.key === "Escape") historyBox.replaceChildren();
      if (e.key === "ArrowDown") {
        e.preventDefault();
        (historyBox.firstChild || wideGrid() ||
          list.querySelector(".nrRow:not([hidden]) button:enabled"))?.focus();
      }
    };
    back = button("←","戻る",()=>{
      const item = last || previous.pop();
      last = null;
      if (item) restore(item);
    });
    back.hidden = true;
    file = el("input","");
    file.type = "file";
    file.accept = $("refFile").accept;
    file.hidden = true;
    file.onchange = importFile;
    wide = button("⤢","一覧を開く",()=>globalThis.netRefsWide?.open());
    wide.onmousedown = e=>e.preventDefault();
    wide.hidden = !globalThis.netRefsWide?.open;
    const local = button("","パソコンの曲を開く",()=>file.click());
    local.innerHTML = '<svg viewBox="0 0 16 14" aria-hidden="true"><path d="M1.5 12V2h4.6l1.6 2h6.8v8z"/></svg>';
    bar.append(back,input,local,file,wide);
    historyBox = el("div","nrHistory");
    current = el("div","nrCurrent");
    filters = el("div","nrTools nrFilters");
    for (const [value,label] of kinds) {
      const b = button(label,"",()=>{ medium = value; filter(); });
      b.value = value;
      filters.append(b);
    }
    list = el("div","nrList");
    list.tabIndex = -1;
    watch(list);
    fit = el("button","nrFit");
    fit.hidden = true;
    fit.onclick = ()=>raise(true);
    list.onkeydown = e=>{
      if (!["ArrowDown","ArrowUp"].includes(e.key)) return;
      e.preventDefault();
      const down = e.key === "ArrowDown";
      let line = e.target.closest(".nrRow");
      if (!line) {
        if (down) list.querySelector(".nrRow:not([hidden]) button:enabled")?.focus();
        else input.focus();
        return;
      }
      do { line = down ? line.nextElementSibling : line.previousElementSibling; } while (line && (line.hidden || !line.matches(".nrRow")));
      if (line) line.querySelector("button:enabled").focus();
      else if (!down) input.focus();
    };
    progress = el("div","nrTools nrProgress");
    // 一覧の下に出すので、出ても上の行は動かず、隠れない。
    foot = el("div","nrFoot");
    foot.append(fit,progress);
    root.append(bar,historyBox,current,filters,list,foot);
    lane.classList.add("withRefs");
    filter();
  }
  function sync() {
    syncSong();
    const node = $("netRefs");
    if (!node) return;
    if (root !== node) mount(node);
    const shown = !document.hidden && !!input.getClientRects().length && !document.querySelector("dialog:modal");
    if ((visible && !shown) || (playing && !wasPlaying && pauseWithSong)) pause();
    if (shown && !visible) {
      if (!lane.classList.contains("deskRequested") && !$("refManager").matches(":popover-open") && (frame || !$("referenceDesk").classList.contains("loaded")))
        ReferenceDesk.show(false);
      if (!search && !last && !lane.classList.contains("besideWide")) own();
    }
    if (!shown && !lane.classList.contains("expanded") && lane.classList.contains("deskAway")) ReferenceDesk.show(true);
    visible = shown;
    wasPlaying = playing;
    wide.hidden = !globalThis.netRefsWide?.open;
  }
  new MutationObserver(sync).observe(lane,{childList:true,attributes:true,attributeFilter:["class"]});
  // 「＋ 参考曲」など、一覧の外から手元の曲を開いたら、サイトの曲を閉じる。題は開くたびに書かれる。
  new MutationObserver(list=>{
    if (list.some(m=>m.target.id === "refTrack") && lane.classList.contains("deskAway")) close();
  }).observe(lane,{subtree:true,attributes:true,attributeFilter:["title"]});
  // 残した参考曲の一覧は、隠れた再生の欄の中から開く。
  lane.addEventListener("beforetoggle",e=>{
    if (e.target.id === "refManager" && e.newState === "open") ReferenceDesk.show(true);
  },true);
  new MutationObserver(syncSong).observe($("dirty"),{childList:true});
  document.addEventListener("visibilitychange",sync);
  window.addEventListener("pagehide",pause);
  window.addEventListener("pointerdown",e=>{
    if (!e.target.closest("#callout")) undo = null;
    if (!e.target.closest('.nrMenu,.nrCurrent [title="その他"]')) closeMenu();
    if (root && e.target !== input && !historyBox.contains(e.target)) {
      // 履歴を押下時に畳むと、その下の行がクリックの前に動く。
      if (root.classList.contains("nrFinding") && e.target.closest(".nrList,.nrFilters,.nrFoot")) return;
      historyBox.replaceChildren();
    }
  },true);
  lane.addEventListener("click",e=>{
    if (e.target.closest(".nrList,.nrFilters,.nrFoot")) historyBox.replaceChildren();
  },true);
  window.addEventListener("blur",()=>closeMenu());
  // ブラウザーで残して戻った時に、見ている所を動かさず足す。
  window.addEventListener("focus",()=>{
    if (root && visible && !search && !$("refLane").classList.contains("besideWide")) own(JSON.stringify(rows));
  });
  window.addEventListener("blur",()=>setTimeout(()=>{
    if (frame && document.activeElement === frame) frame.blur();
  },0));
  window.addEventListener("keydown",e=>{
    if (e.code === "Space" && e.target.closest?.("#netRefs :is(button,.nrList)") && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) $("play").click();
      return;
    }
    if (e.target.closest?.("#netRefsWide") || !undo || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== "z" ||
        e.target.closest("input,textarea,[contenteditable]") || !visible) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    callout.close();
    undo().catch(err=>warn(err.message));
  },true);
  setInterval(sync,150);
  sync();
  function addHere(batch) {
    syncSong();
    const ids = new Set(links.map(l=>l.id)), added = [];
    for (const {id,title} of batch) if (id && !ids.has(id)) {
      added.push({id,title,at:opened?.id === id ? clock ?? 0 : 0,text:""});
      ids.add(id);
    }
    links = added.concat(links);
    write();
    changed();
    refresh();
  }
  function refresh(hidden=[],original) {
    if (opened && hidden.includes(opened.id)) close();
    if (search && original) return display([...original,...rows],list.scrollTop);
    if (root && !search && visible) own();
    else if (list && hidden.length) display(rows.filter(r=>!hidden.includes(r.id)),list.scrollTop);
  }
  // 一覧は総数でスクロール位置を決めるため、初回の途中の件数を確定しない。
  async function listRequest(name,data) {
    let part = await request(name,data);
    while (name === "own" && part.loading) {
      await new Promise(resolve=>setTimeout(resolve,300));
      part = await request(name,data);
    }
    return part;
  }
  function controls(bar,box) {
    grid = box;
    if (bar) {
      if (!$("netRefs")) referencePanel(false);
      if (!root) sync();
      input.placeholder = "参考を探す";
      bar.prepend(back,input,fit);
      bar.append(wide);
      grid.before(historyBox);
      grid.after(progress);
      return search && rows;
    }
    input.placeholder = "雨の夜に合う静かなピアノ";
    const tools = root.querySelector(".nrSearch");
    tools.prepend(back,input);
    tools.append(wide);
    tools.after(historyBox);
    foot.append(fit,progress);
    if (!search) own();
  }
  return {request:listRequest,open,thumb,setHere,addHere,refresh,controls,watch,mark,paint,ids:()=>links.map(l=>l.id),here:row=>!!link(row),subscribe(run) {
    listeners.add(run);
    return ()=>listeners.delete(run);
  }};
})();

// 一覧の位置は曲の画面から読むだけ。選択は検索結果の通し番号で持つ。
globalThis.netRefsWide = (() => {
  const {request} = netRefs, pitch = 196;
  function el(tag,cls="",text) {
    const node = document.createElement(tag);
    node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function button(mark,label,run) {
    const b = el("button","",mark);
    b.title = label;
    b.setAttribute("aria-label",label);
    b.onclick = async e=>{
      try { await run(e); } catch { callout.show("開けません",b); }
    };
    return b;
  }
  function field(label) {
    const input = el("input");
    input.type = "search";
    input.placeholder = label;
    input.setAttribute("aria-label",label);
    return input;
  }
  function choices(label) {
    const select = el("select");
    select.setAttribute("aria-label",label);
    select.hidden = true;
    return select;
  }
  function update(select,values) {
    const value = select.value;
    select.hidden = !Array.isArray(values);
    if (select.hidden) values = [];
    if (values.length !== select.length-1 || values.some((v,i)=>select.options[i+1].value !== v))
      select.replaceChildren(new Option(select.getAttribute("aria-label"),""),...values.map(v=>new Option(v,v)));
    select.value = values.includes(value) ? value : "";
  }
  const root = el("div"), bar = el("div","nwBar"), grid = el("div","nwGrid");
  const space = el("div","nwSpace"), box = el("div","nwBox"), actions = el("div","nwActions");
  const text = field("参考を探す"), site = choices("サイト"), tool = choices("残したツール"), tag = field("タグ");
  const type = el("select"), menu = el("div","nwMenu"), steps = el("div");
  const here = button("この曲","この曲で使う物",()=>{
    here.setAttribute("aria-pressed",!onlyHere());
    reset();
  });
  const onlyHere = ()=>here.getAttribute("aria-pressed") === "true";
  const retry = button("もう一度開く","もう一度開く",()=>reset());
  root.id = "netRefsWide";
  menu.hidden = steps.hidden = actions.hidden = root.hidden = retry.hidden = box.hidden = true;
  type.setAttribute("aria-label","種類");
  grid.tabIndex = 0;
  grid.append(space);
  space.append(box);
  root.append(bar,grid,menu);
  document.body.append(root);
  let before, query, total, columns = 1, width, first = -1, ticket = 0, cursor = 0, anchor = 0;
  let chosen = new Set(), drag, undo, busy = false, timer, session = 0;
  const cards = new Map();
  function discard(card) {
    const video = card.querySelector("video");
    if (video) {
      video.removeAttribute("src");
      video.load();
    }
    card.remove();
  }
  function clear() {
    for (const card of cards.values()) discard(card);
    cards.clear();
    first = -1;
    ticket++;
  }
  function paint() {
    actions.hidden = !chosen.size;
    for (const [i,card] of cards) {
      card.classList.toggle("current",cursor === i);
      card.classList.toggle("selected",chosen.has(i));
      card.lastChild.setAttribute("aria-pressed",chosen.has(i));
      card.lastChild.textContent = chosen.has(i) ? "☑" : "☐";
      card.querySelector("small").textContent =
        [netRefs.here(card.row) && "この曲",card.row.author,card.row.site].filter(Boolean).join(" · ");
    }
  }
  function select(i,e) {
    if (e.shiftKey) {
      if (!e.ctrlKey && !e.metaKey) chosen.clear();
      for (let n=Math.min(anchor,i);n<=Math.max(anchor,i);n++) chosen.add(n);
    } else {
      anchor = i;
      if (chosen.has(i)) chosen.delete(i);
      else chosen.add(i);
    }
    cursor = i;
    grid.focus({preventScroll:true});
    paint();
  }
  async function view(row) {
    if (row.medium === "picture" || row.medium === "video" && !row.url && !row.embed) {
      close();
      await beside.pick(row);
    } else await netRefs.open(row);
  }
  function cardFor(row,i) {
    const card = el("div","nwCard");
    card.dataset.index = i;
    card.row = row;
    const open = button("",row.title,e=>{
      if (e.shiftKey || e.ctrlKey || e.metaKey) return select(i,e);
      cursor = i;
      paint();
      grid.focus({preventScroll:true});
      return view(row);
    });
    open.className = "nwView";
    const sample = row.medium === "video" && !row.url && !row.embed;
    const image = el(sample ? "video" : "img");
    if (sample && row.id && /^[\w-]+$/.test(row.id)) {
      image.preload = "metadata";
      image.muted = true;
      image.src = "/beside/"+row.id+"?sample";
    } else {
      image.alt = "";
      image.referrerPolicy = "no-referrer";
      if (/^\/beside\/[\w-]+$/.test(row.cover) || /^https:\/\//i.test(row.cover)) image.src = row.cover;
    }
    open.append(image,el("span","",row.title),el("small","",[row.author,row.site].filter(Boolean).join(" · ")));
    const mark = button("","選ぶ",e=>select(i,e));
    mark.className = "nwMark";
    open.disabled = mark.disabled = !row.id || !!row.missing;
    card.append(open,mark);
    space.append(card);
    cards.set(i,card);
  }
  function height() {
    space.style.height = Math.ceil(total/columns)*pitch+"px";
  }
  // /refs/own をまだ持たない本体でも、従来の棚から絵・動画を選べるようにする。
  let shelf;
  async function page(from,count) {
    const source = query;
    if (!shelf) {
      try { return await request("own",{...source,from,count}); }
      catch (e) {
        if (e.message !== "unavailable" || type.options[0].value !== "picture,video") throw e;
      }
      const response = await fetch("/beside/list",{method:"POST",headers:{"X-Theorenone":"1"}});
      const data = await response.json();
      if (!response.ok || !Array.isArray(data) || source !== query) throw Error();
      shelf = data.map(row=>({...row,medium:row.kind === "video" ? "video" : "picture",
        cover:row.id && row.kind !== "video" ? "/beside/"+row.id : ""}));
    }
    const rows = shelf.filter(r=>source.media.includes(r.medium) && (!source.tool || source.tool === r.tool) &&
      !source.site && (!source.ids.length || source.ids.includes(r.id)) &&
      [r.title,r.memo].join(" ").toLowerCase().includes(source.text.toLowerCase()));
    return {rows:rows.slice(from,from+count),total:rows.length};
  }
  async function draw() {
    if (root.hidden || !query) return;
    const start = Math.floor(grid.scrollTop/pitch)*columns;
    const count = (Math.ceil(grid.clientHeight/pitch)+1)*columns;
    if (start === first) return;
    if (total && (cursor<start || cursor>=start+count)) cursor = start;
    first = start;
    const token = ++ticket;
    for (const [i,card] of cards) if (i<start || i>=start+count) {
      discard(card);
      cards.delete(i);
    }
    if (onlyHere() && !query.ids.length) return;
    try {
      const result = await page(start,count);
      if (token !== ticket) return;
      if (chosen.size && total !== result.total) chosen.clear();
      if (!Array.isArray(result.rows) || !Number.isSafeInteger(result.total) || result.total<0) throw Error();
      update(site,result.sites);
      update(tool,result.tools);
      if (query.site !== site.value || query.tool !== tool.value) return reset();
      total = result.total;
      height();
      result.rows.slice(0,count).forEach((row,n)=>{
        const i = start+n;
        if (cards.has(i) && JSON.stringify(cards.get(i).row) !== JSON.stringify(row)) {
          discard(cards.get(i));
          cards.delete(i);
        }
        if (!cards.has(i)) cardFor(row,i);
        Object.assign(cards.get(i).style,{left:i%columns*width+4+"px",top:Math.floor(i/columns)*pitch+4+"px",
          width:width-8+"px",height:pitch-8+"px"});
      });
      retry.hidden = true;
      paint();
      // ほかのツールが足した物も、読み直しが済んだら並べる。
      if (result.stale) setTimeout(()=>{ if (token === ticket) { first = -1; draw(); } },300);
    } catch {
      if (token !== ticket) return;
      retry.hidden = false;
      callout.show("棚を読み取れません",retry);
    }
  }
  let lastWidth, lastHeight;
  function layout() {
    if (root.hidden) return;
    const top = $("timeline").getBoundingClientRect(), bottom = $("rollArea").getBoundingClientRect();
    const lane = $("refLane");
    const right = lane.classList.contains("expanded") ? Math.min(top.right,lane.getBoundingClientRect().left) : top.right;
    Object.assign(root.style,{left:top.left+"px",top:top.top+"px",width:right-top.left+"px",height:bottom.bottom-top.top+"px"});
    const index = Math.floor(grid.scrollTop/pitch)*columns, offset = grid.scrollTop%pitch;
    columns = Math.max(1,Math.floor(grid.clientWidth/188));
    width = grid.clientWidth/columns;
    height();
    grid.scrollTop = Math.floor(index/columns)*pitch+offset;
    if (width !== lastWidth || grid.clientHeight !== lastHeight) first = -1;
    lastWidth = width;
    lastHeight = grid.clientHeight;
    draw();
  }
  const resize = new ResizeObserver(layout);
  grid.onscroll = draw;
  function reset() {
    finish(true);
    clear();
    chosen.clear();
    cursor = anchor = total = grid.scrollTop = 0;
    retry.hidden = true;
    tag.value = "";
    tag.hidden = true;
    query = {text:text.value.trim(),media:type.value ? type.value.split(",") : [],
      ids:onlyHere() ? netRefs.ids() : [],site:site.value,tool:tool.value};
    height();
    paint();
    draw();
  }
  text.oninput = reset;
  type.onchange = site.onchange = tool.onchange = reset;
  netRefs.subscribe(()=>{
    if (root.hidden) return;
    if (onlyHere()) reset();
    else paint();
  });

  // 画面外を含む範囲は、操作を確定した時だけまとめて読む。
  async function apply(action) {
    if (busy || !chosen.size) return;
    const source = query, song = songIdentity, indices = [...chosen].sort((a,b)=>a-b);
    const batch = [], expected = total;
    busy = true;
    try {
      for (let n=0;n<indices.length;) {
        const from = indices[n];
        let count = 1;
        while (count<200 && indices[n+count] === from+count) count++;
        const result = await request("own",{...source,from,count});
        if (query !== source || song !== songIdentity) return;
        if (result.total !== expected || total !== expected || result.rows.length !== count) throw Error();
        for (const row of result.rows) {
          const visible = cards.get(indices[n++]);
          if (visible && visible.row.id !== row.id) throw Error();
          if (row.id && !row.missing) batch.push(row);
        }
      }
      if (!batch.length) return;
      await action(batch);
      if (source === query) {
        chosen.clear();
        tag.hidden = true;
        paint();
        grid.focus({preventScroll:true});
      }
    } finally { busy = false; }
  }
  async function remove(batch) {
    const ids = batch.map(r=>r.id), current = session;
    await request("hide",{ids});
    netRefs.refresh(ids);
    if (current !== session) return;
    reset();
    grid.focus({preventScroll:true});
    undo = async ()=>{
      await request("show",{ids});
      netRefs.refresh();
      if (current !== session) return;
      undo = null;
      reset();
    };
    callout.show(batch.length === 1 ? batch[0].title : batch.length+"件",bar,{label:"戻す",run:restore});
  }
  async function restore() {
    if (!undo || busy) return;
    busy = true;
    callout.close();
    try { await undo(); } catch { callout.show("開けません",bar); }
    finally { busy = false; }
  }
  const addTag = button("#","タグを付ける",async ()=>{
    if (tag.hidden || !tag.value.trim()) {
      tag.hidden = false;
      tag.focus();
      return;
    }
    const value = tag.value.trim();
    await apply(async batch=>{
      for (const {id} of batch) {
        const {tags=[],seen} = await request("item",{id});
        if (tags.includes(value)) continue;
        const result = await request("change",{id,seen,tags:[...tags,value]});
        if (result.tags || result.row) throw Error();
      }
    });
    tag.value = "";
  });
  tag.onkeydown = e=>{
    if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); addTag.click(); }
  };
  actions.append(button("＋","この曲に入れる",()=>apply(netRefs.addHere)),tag,addTag,
    button("×","資料から消す",()=>apply(remove)));

  let poll = 0;
  function stopPolling() {
    clearTimeout(timer);
    poll++;
  }
  async function browser(action) {
    stopPolling();
    const token = poll;
    const result = await request("browser",{do:action});
    if (token !== poll) return;
    const connected = !!result.browsers?.length;
    status.textContent = connected ? "✓" : "○";
    detach.hidden = !connected && !result.folder;
    steps.hidden = connected || action === "remove" || (action === "state" && steps.hidden);
    if (action !== "remove") timer = setTimeout(()=>browser("state").catch(()=>callout.show("開けません",menu)),3000);
  }
  const status = el("span"), install = button("ブラウザーから残せるようにする","ブラウザーから残せるようにする",()=>browser("install"));
  const detach = button("外す","外す",()=>browser("remove"));
  detach.hidden = true;
  for (const line of ["拡張機能の管理画面を開く","開発者モードをオンにする","拡張機能の読み込みで、開いたフォルダを選ぶ"])
    steps.append(el("div","",line));
  menu.append(status,install,detach,steps);
  const more = button("…","その他",()=>{
    menu.hidden = !menu.hidden;
    stopPolling();
    if (!menu.hidden) return browser("state");
  });
  bar.append(text,type,here,site,tool,actions,retry,more,button("×","閉じる",close));
  grid.onpointerdown = e=>{
    if (e.button || e.target.closest(".nwCard") || e.offsetX>=grid.clientWidth) return;
    const r = grid.getBoundingClientRect();
    drag = {x:e.clientX-r.left,y:e.clientY-r.top+grid.scrollTop,prior:chosen,id:e.pointerId,add:e.ctrlKey || e.shiftKey};
    grid.setPointerCapture(e.pointerId);
    grid.focus({preventScroll:true});
    chosen = new Set(drag.add ? drag.prior : []);
    paint();
  };
  grid.onpointermove = e=>{
    if (!drag) return;
    const r = grid.getBoundingClientRect(), x = clamp(e.clientX-r.left,0,grid.clientWidth);
    const y = clamp(e.clientY-r.top+grid.scrollTop,0,space.offsetHeight);
    const left = Math.min(x,drag.x), top = Math.min(y,drag.y), right = Math.max(x,drag.x), bottom = Math.max(y,drag.y);
    box.hidden = false;
    Object.assign(box.style,{left:left+"px",top:top+"px",width:right-left+"px",height:bottom-top+"px"});
    chosen = new Set(drag.add ? drag.prior : []);
    for (let i=Math.floor(top/pitch)*columns;i<total && Math.floor(i/columns)*pitch<bottom;i++) {
      const cx = i%columns*width, cy = Math.floor(i/columns)*pitch;
      if (cx+4<right && cx+width-4>left && cy+4<bottom && cy+pitch-4>top) chosen.add(i);
    }
    paint();
  };
  function finish(cancel) {
    if (!drag) return;
    if (cancel) chosen = drag.prior;
    grid.releasePointerCapture(drag.id);
    drag = null;
    box.hidden = true;
    paint();
  }
  grid.onpointerup = ()=>finish(false);
  grid.onpointercancel = ()=>finish(true);
  addEventListener("keydown",e=>{
    if (root.hidden || e.isComposing || document.querySelector("dialog:modal")) return;
    const ctrl = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
    if (key === "escape") {
      if (drag) finish(true);
      else close();
    } else if (!root.contains(e.target) || e.target.matches("input")) return;
    else if (e.target === type && e.code !== "Space") return;
    else if (ctrl && key === "z" && undo) restore();
    else if (ctrl && key === "a") {
      chosen = new Set(Array.from({length:total},(_,i)=>i));
      paint();
    } else if (e.code === "Space") {
      if (!e.repeat) $("play").click();
    } else if (key === "enter" && e.target === grid) cards.get(cursor)?.firstChild.click();
    else if (total && ["ArrowRight","ArrowLeft","ArrowUp","ArrowDown"].includes(e.key)) {
      const delta = {ArrowRight:1,ArrowLeft:-1,ArrowDown:columns,ArrowUp:-columns};
      cursor = clamp(cursor+delta[e.key],0,total-1);
      const y = Math.floor(cursor/columns)*pitch;
      grid.focus({preventScroll:true});
      if (y<grid.scrollTop) grid.scrollTop = y;
      else if (y+pitch>grid.scrollTop+grid.clientHeight) grid.scrollTop = y+pitch-grid.clientHeight;
      paint();
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  },true);
  function open(media=[]) {
    if (!root.hidden) return close();
    before = document.activeElement;
    status.textContent = "";
    detach.hidden = true;
    text.value = site.value = tool.value = "";
    site.hidden = tool.hidden = true;
    here.setAttribute("aria-pressed","false");
    type.replaceChildren(new Option(media.length ? "絵・動画" : "すべて",media.join(",")));
    for (const [value,name] of [["song,audio,midi,music","曲"],["video","動画"],["picture","絵"],["comic","漫画"],["page","ほか"]])
      if (!media.length || media.includes(value)) type.add(new Option(name,value));
    root.hidden = false;
    $("refLane").classList.add("besideWide");
    total = 0;
    layout();
    reset();
    for (const node of [$("timeline"),$("rollArea"),$("refLane"),grid]) resize.observe(node);
    grid.focus({preventScroll:true});
  }
  function close() {
    if (root.hidden) return;
    session++;
    finish(true);
    stopPolling();
    resize.disconnect();
    clear();
    if (undo) callout.close();
    shelf = query = undo = null;
    menu.hidden = steps.hidden = root.hidden = true;
    $("refLane").classList.remove("besideWide");
    before?.focus({preventScroll:true});
  }
  return {open,close};
})();

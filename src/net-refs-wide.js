// 一覧の位置は曲の画面から読むだけ。選択は検索結果の通し番号で持つ。
globalThis.netRefsWide = (() => {
  const {request} = netRefs;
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
  const site = choices("サイト"), tool = choices("残したツール"), tag = field("タグ");
  const type = el("select"), menu = el("div","nwMenu"), steps = el("div","nwSteps");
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
  netRefs.watch(grid);
  grid.append(space);
  space.append(box);
  root.append(bar,grid,menu);
  document.body.append(root);
  let before, query, total, width, first = -1, ticket = 0, cursor = 0, anchor = 0;
  let chosen = new Set(), drag, undo, busy = false, timer, session = 0;
  const cards = new Map(), known = new Map(), fresh = new WeakSet();
  let source, matches, ratios, lines = [], places = [];
  const selectable = i=>!matches || !!matches[i]?.id;
  const fallback = medium=>({video:1.78,song:1,audio:1,midi:1,music:1,comic:.7}[medium] || 1.5);
  const address = row=>row.cover || row.url || row.id;
  function ratio(row,value) {
    return known.get(address(row)) || (Number.isFinite(value) && value>0 ? value : fallback(row.medium));
  }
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
    grid.classList.toggle("picking",!!chosen.size);
    for (const [i,card] of cards) {
      card.classList.toggle("current",cursor === i);
      card.classList.toggle("selected",chosen.has(i));
      if (card.lastChild.row) netRefs.paint(card.lastChild,card.row);
      else {
        card.lastChild.setAttribute("aria-pressed",chosen.has(i));
        card.lastChild.textContent = chosen.has(i) ? "☑" : "☐";
      }
      card.querySelector("small").textContent =
        [card.row.near,netRefs.here(card.row) && "この曲",card.row.author,card.row.site].filter(Boolean).join(" · ");
    }
  }
  function select(i,e) {
    if (!selectable(i)) return;
    if (e.shiftKey) {
      if (!e.ctrlKey && !e.metaKey) chosen.clear();
      for (let n=Math.min(anchor,i);n<=Math.max(anchor,i);n++) if (selectable(n)) chosen.add(n);
    } else {
      anchor = i;
      if (chosen.has(i)) chosen.delete(i);
      else chosen.add(i);
    }
    cursor = i;
    grid.focus({preventScroll:true});
    paint();
  }
  async function view(row,anchor) {
    if (row.kept && row.medium === "video" && !row.url && !row.embed) {
      close();
      await beside.pick(row);
    } else await netRefs.open(row,anchor);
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
      return view(row,open);
    });
    open.className = "nwView";
    const sample = row.medium === "video" && !row.url && !row.embed;
    const image = el(sample ? "video" : "img");
    image[sample ? "onloadedmetadata" : "onload"] = ()=>{
      const value = sample ? image.videoWidth/image.videoHeight : image.naturalWidth/image.naturalHeight;
      if (!value || !Number.isFinite(value) || !ratios || cards.get(i) !== card) return;
      known.set(address(row),value);
      ratios[i] = value;
      distribute(lines[places[i].line]);
    };
    // 絵が無い、または取れない時は、枠の中にサイトの名前を出す。
    const none = ()=>el("div","nwNone",row.site || row.title);
    image.onerror = ()=>image.replaceWith(none());
    if (sample && row.id && /^[\w-]+$/.test(row.id)) {
      image.preload = "metadata";
      image.muted = true;
      image.src = "/beside/"+row.id+"?sample";
    } else {
      image.alt = "";
      image.referrerPolicy = "no-referrer";
      if (netRefs.thumb(row)) image.src = netRefs.thumb(row);
    }
    open.append(image.getAttribute("src") ? image : none(),el("span","",row.title),el("small","",[row.author,row.site].filter(Boolean).join(" · ")));
    if (!row.id) fresh.add(row);
    const mark = fresh.has(row) ? netRefs.mark(row) : button("","選ぶ",e=>select(i,e));
    if (!fresh.has(row)) mark.classList.add("nwPick");
    mark.classList.add("nwMark");
    open.disabled = mark.disabled = !!row.missing;
    card.append(open,mark);
    space.append(card);
    cards.set(i,card);
  }
  function position(i) {
    const card = cards.get(i);
    if (!card) return;
    const {left,w,line} = places[i], {top,h} = lines[line];
    Object.assign(card.style,{left:left+"px",top:top+4+"px",width:w+"px",height:h+40+"px"});
    const scale = w/h/ratios[i];
    card.firstChild.firstChild.style.objectFit = scale>1.35 || scale<1/1.35 ? "contain" : "cover";
  }
  const aspect = i=>clamp(ratios[i],.5,2.6);
  function distribute({start,end,h,full,index}) {
    let sum = 0, left = 4;
    for (let i=start;i<end;i++) sum += aspect(i);
    let room = width-8*(end-start);
    if (!full) room = Math.min(room,Math.max(100*(end-start),sum*h));
    // 先に最小幅を確保して、残りを比に応じて配る。
    const order = Array.from({length:end-start},(_,n)=>start+n).sort((a,b)=>aspect(a)-aspect(b));
    for (const i of order) {
      const w = Math.max(100,room*aspect(i)/sum);
      places[i] = {line:index,w};
      room -= w;
      sum -= aspect(i);
    }
    for (let i=start;i<end;i++) {
      places[i].left = left;
      left += places[i].w+8;
      position(i);
    }
  }
  function arrange(from=0) {
    lines.length = from;
    places.length = total;
    let top = lines.at(-1)?.bottom || 0;
    for (let start=lines.at(-1)?.end || 0;start<total;) {
      let end = start, sum = 0, h = Infinity;
      while (end<total && (end===start || (end-start+1)*108<=width)) {
        const next = (width-8*(end-start+1))/(sum+aspect(end));
        if (end>start && h<=210 && (next<130 || Math.abs(h-150)<Math.abs(next-150))) break;
        sum += aspect(end++);
        h = next;
        if (h<=150) break;
      }
      const full = end<total || h<=150;
      h = Math.round(full ? clamp(h,130,210) : 150);
      const line = {start,end,top,h,full,index:lines.length,bottom:top+h+48};
      lines.push(line);
      distribute(line);
      top = line.bottom;
      start = end;
    }
    space.style.height = top+"px";
    first = -1;
  }
  function at(y) {
    let lo = 0, hi = lines.length-1;
    while (lo<hi) {
      const mid = (lo+hi)>>1;
      if (lines[mid].bottom<=y) lo = mid+1;
      else hi = mid;
    }
    return lo;
  }
  // /refs/own をまだ持たない本体でも、従来の棚から絵・動画を選べるようにする。
  let shelf;
  async function page(from,count,initial) {
    const source = query;
    if (!shelf) {
      try { return await request("own",{...source,from,count,ratios:initial || undefined}); }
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
    if (root.hidden || !query || onlyHere() && !query.ids.length) return;
    const initial = !ratios;
    const line = at(grid.scrollTop), last = at(grid.scrollTop+grid.clientHeight);
    const prior = lines[Math.max(0,line-1)]?.start || 0;
    const start = lines[last]?.end-prior>60 ? lines[line].start : prior;
    if (line === first) return;
    first = line;
    const token = ++ticket;
    try {
      let result;
      if (!matches) {
        result = await page(start,Math.max(64,(lines[last]?.end || 0)-start),initial);
        if (token !== ticket) return;
        if (!Array.isArray(result.rows) || !Number.isSafeInteger(result.total) || result.total<0) throw Error();
        update(site,result.sites);
        update(tool,result.tools);
        if (query.site !== site.value || query.tool !== tool.value) return reset();
        if (!initial && total !== result.total) {
          chosen.clear();
          ratios = null;
          first = -1;
          return draw();
        }
        if (initial) {
          total = result.total;
          const offset = grid.scrollTop-(lines[line]?.top || 0), index = lines[line]?.start;
          ratios = Array.from({length:total},(_,i)=>ratio(result.rows[i-start] || {medium:query.media[0]},result.ratios?.[i]));
          arrange();
          first = line;
          if (index != null && total) {
            grid.scrollTop = lines[places[Math.min(index,total-1)].line].top+offset;
            first = -1;
            return draw();
          }
        }
        if (result.stale) setTimeout(()=>{ if (token === ticket) { first = -1; draw(); } },300);
      }
      const edge = at(grid.scrollTop+grid.clientHeight);
      const end = (lines[edge+1]?.end <= start+60 ? lines[edge+1] : lines[edge])?.end || 0;
      if (total && (cursor<start || cursor>=end)) cursor = lines[line].start;
      for (const [i,card] of cards) if (i<start || i>=end) {
        discard(card);
        cards.delete(i);
      }
      for (let i=start;i<end;i++) {
        const row = matches ? matches[i] : result.rows[i-start];
        if (!row) continue;
        if (cards.has(i) && cards.get(i).row !== row && JSON.stringify(cards.get(i).row) !== JSON.stringify(row)) {
          discard(cards.get(i));
          cards.delete(i);
        }
        if (!cards.has(i)) {
          cardFor(row,i);
          const value = known.get(address(row));
          if (value && value !== ratios[i]) {
            ratios[i] = value;
            distribute(lines[places[i].line]);
          }
        }
        position(i);
      }
      retry.hidden = true;
      paint();
    } catch {
      if (token !== ticket) return;
      retry.hidden = false;
      callout.show("棚を読み取れません",retry);
    }
  }
  let lastWidth, lastHeight;
  const column = ()=>[document.querySelector("#netRefs .nrCurrent"),$("referenceDesk")];
  function layout() {
    if (root.hidden) return;
    const top = $("songArea").getBoundingClientRect(), bottom = $("rollArea").getBoundingClientRect();
    const lane = $("refLane");
    const side = lane.getBoundingClientRect();
    // 右の列に出す物がない間は、その列まで使う。
    const right = !lane.classList.contains("expanded") ? top.right :
      column().some(node=>node?.offsetHeight) ? Math.min(top.right,side.left) : side.right;
    Object.assign(root.style,{left:top.left+"px",top:top.top+"px",width:right-top.left+"px",height:bottom.bottom-top.top+"px"});
    const line = lines[at(grid.scrollTop)], offset = grid.scrollTop-(line?.top || 0);
    width = grid.clientWidth;
    if (width !== lastWidth && line && ratios) {
      arrange();
      grid.scrollTop = lines[places[line.start].line].top+offset;
    }
    if (ratios && (width !== lastWidth || grid.clientHeight !== lastHeight)) first = -1;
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
    ratios = matches = null;
    query = {text:bar.querySelector(".nrQuery").value.trim(),media:type.value ? type.value.split(",") : [],
      ids:onlyHere() ? netRefs.ids() : [],site:site.value,tool:tool.value};
    arrange();
    paint();
    if (source) results(source);
    else draw();
  }
  function results(rows,raised=false) {
    if (root.hidden) return;
    if (raised) {
      // 選んだ行を新しい位置で引き直す。
      const selected = [...chosen].map(i=>matches[i]), current = matches[cursor], start = matches[anchor];
      source = rows;
      reset();
      chosen = new Set(selected.map(row=>matches.indexOf(row)).filter(i=>i>=0));
      cursor = Math.max(0,matches.indexOf(current));
      anchor = Math.max(0,matches.indexOf(start));
      paint();
      return;
    }
    if (source !== rows || !rows) {
      if (source && source !== rows) undo = null;
      source = rows;
      return reset();
    }
    update(site,[...new Set(rows.map(r=>r.site).filter(Boolean))]);
    tool.hidden = true;
    matches = rows.filter(r=>(!query.media.length || query.media.includes(r.medium)) &&
      (!site.value || site.value===r.site) && (!onlyHere() || netRefs.here(r)));
    if (!ratios) ratios = [];
    if (matches.length !== total) {
      for (let i=total;i<matches.length;i++) ratios.push(ratio(matches[i]));
      total = matches.length;
      arrange(Math.max(0,lines.length-1));
      draw();
    } else paint();
  }
  window.addEventListener("focus",()=>{
    if (root.hidden || busy || matches || !query) return;
    first = -1;
    draw();
  });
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
      if (matches) batch.push(...indices.map(i=>matches[i]).filter(r=>r.id && !r.missing));
      else for (let n=0;n<indices.length;) {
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
    const ids = batch.map(r=>r.id), current = session, original = source?.slice();
    await request("hide",{ids});
    netRefs.refresh(ids);
    if (current !== session) return;
    reset();
    grid.focus({preventScroll:true});
    undo = async ()=>{
      await request("show",{ids});
      netRefs.refresh([],original);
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
    // 隠しフォルダの奥を選ぶ所で止まらないよう、場所を貼り付けられるようにする。
    if (action === "install") steps.lastChild.textContent = await navigator.clipboard.writeText(result.folder)
      .then(()=>"拡張機能の読み込みで、フォルダの欄に貼り付ける",()=>choose);
    if (token !== poll) return;
    const connected = !!result.browsers?.length;
    status.textContent = connected ? "✓" : "";
    detach.hidden = !connected && !result.folder;
    steps.hidden = connected || action === "remove" || (action === "state" && steps.hidden);
    if (action !== "remove") timer = setTimeout(()=>browser("state").catch(()=>callout.show("開けません",menu)),3000);
  }
  const status = el("span"), install = button("ブラウザーから残せるようにする","ブラウザーから残せるようにする",()=>browser("install"));
  const detach = button("外す","外す",()=>browser("remove"));
  detach.hidden = true;
  const choose = "拡張機能の読み込みで、さっき開いたフォルダを選ぶ";
  for (const line of ["拡張機能の管理画面を開く","開発者モードをオンにする",choose])
    steps.append(el("div","",line));
  // Openverseの利用規約(第4条)で求められている表示。
  menu.append(status,install,detach,steps,el("div","nwCredit","絵の検索にOpenverseを使用。Openverseによる推奨や保証はない"));
  const more = button("…","その他",()=>{
    menu.hidden = !menu.hidden;
    stopPolling();
    if (!menu.hidden) return browser("state");
  });
  bar.append(type,here,site,tool,actions,retry,more,button("×","閉じる",close));
  grid.onpointerdown = e=>{
    if (e.button || e.target.closest(".nwCard") || e.offsetX>=grid.clientWidth) return;
    const r = grid.getBoundingClientRect();
    drag = {x:e.clientX-r.left,y:e.clientY-r.top+grid.scrollTop,prior:chosen,id:e.pointerId,add:e.ctrlKey || e.metaKey || e.shiftKey};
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
    for (let i=lines[at(top)]?.start;i<total;i++) {
      const {left:x,w,line} = places[i], row = lines[line];
      if (row.top>=bottom) break;
      if (selectable(i) && x<right && x+w>left && row.top+4<bottom && row.bottom-4>top) chosen.add(i);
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
    else if (e.target.matches("select") && e.code !== "Space") return;
    else if (ctrl && key === "z" && undo) restore();
    else if (ctrl && key === "a") {
      chosen = new Set(Array.from({length:total},(_,i)=>i).filter(selectable));
      paint();
    } else if (e.code === "Space") {
      if (!e.repeat) $("play").click();
    } else if (key === "enter" && e.target === grid) cards.get(cursor)?.firstChild.click();
    else if (total && ["ArrowRight","ArrowLeft","ArrowUp","ArrowDown"].includes(e.key)) {
      const {line,left,w} = places[cursor];
      if (key==="arrowleft" || key==="arrowright") cursor = clamp(cursor+(key==="arrowleft" ? -1 : 1),0,total-1);
      else {
        const next = lines[line+(key==="arrowup" ? -1 : 1)];
        let best = Infinity;
        if (next) for (let i=next.start;i<next.end;i++) {
          const distance = Math.abs(places[i].left+places[i].w/2-left-w/2);
          if (distance<best) { best = distance; cursor = i; }
        }
      }
      const {top:y,bottom} = lines[places[cursor].line];
      grid.focus({preventScroll:true});
      if (y<grid.scrollTop) grid.scrollTop = y;
      else if (bottom>grid.scrollTop+grid.clientHeight) grid.scrollTop = bottom-grid.clientHeight;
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
    site.value = tool.value = "";
    site.hidden = tool.hidden = true;
    here.setAttribute("aria-pressed","false");
    type.replaceChildren(new Option(media.length ? "絵・動画" : "すべて",media.join(",")));
    for (const [value,name] of [["song,audio,midi,music","曲"],["video","動画"],["picture","絵"],["comic","漫画"],["page","ほか"]])
      if (!media.length || media.includes(value)) type.add(new Option(name,value));
    root.hidden = false;
    $("refLane").classList.add("besideWide");
    source = netRefs.controls(bar,grid);
    total = 0;
    lines = [];
    layout();
    reset();
    for (const node of [$("timeline"),$("rollArea"),$("refLane"),grid,...column()]) if (node) resize.observe(node);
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
    shelf = query = undo = source = matches = null;
    netRefs.controls();
    menu.hidden = steps.hidden = root.hidden = true;
    $("refLane").classList.remove("besideWide");
    before?.focus({preventScroll:true});
  }
  return {open,close,results};
})();

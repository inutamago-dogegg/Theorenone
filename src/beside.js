// This view belongs to the local song record, never to the score.
globalThis.beside = (() => {
  const rail = $("aiRail"), timeline = $("timeline");
  const panel = document.createElement("div");
  panel.id = "beside";
  panel.hidden = true;
  panel.innerHTML = '<div class="besideBar"><button class="besideTitle"></button><button aria-label="閉じる">×</button></div><div class="besideBody"></div><div class="besideEdge"></div><div class="besideCorner"></div>';
  document.body.append(panel);
  const title = panel.querySelector(".besideTitle");
  const body = panel.querySelector(".besideBody");
  let place, generation = 0, stopMedia, large = false;
  const saved = () => personalRecords.value("codex","beside",draftKey);
  const save = () => personalRecords.write("codex","beside",place && {...place},draftKey);
  const url = item => "/beside/" + item.id;
  async function items() {
    const response = await fetch("/beside/list",{method:"POST",headers:{"X-Theorenone":"1"}});
    const data = await response.json();
    if (!response.ok) throw Error(data.error);
    return data;
  }
  function choose() {
    netRefsWide.open(["picture","video"]);
  }
  async function pick(row) {
    const token = ++generation;
    if (!row.kind) row = (await items()).find(item=>item.id === row.id);
    if (token !== generation) return;
    if (!row?.id) throw Error("missing");
    show(row);
    save();
  }

  function layout() {
    if (!place) return;
    timeline.style.marginRight = "";
    const r = rail.getBoundingClientRect();
    const narrow = getComputedStyle(rail).position !== "fixed";
    let {x,y,width,height} = place;
    rail.classList.toggle("besideDocked", !large && !narrow && !place.floating && !place.inSong);
    // 狭い窓では、下のAI編集の右端を空けて置く。曲の並びもマス目も隠さない。
    rail.classList.toggle("besideRow", narrow && !place.floating && !place.inSong);
    panel.classList.toggle("dockedPicture", !large && !place.floating && (!narrow || !!place.inSong));
    const song = $("songArea").getBoundingClientRect();
    if (place.inSong) {
      // 曲の並びの右端を空けて置く。どのクリップも、下の操作の列も隠さない。
      width = clamp((song.width-trackWidth)/2,160,320);
      height = Math.min(height,Math.max(100,song.height));
      x = song.right-width;
      y = Math.max(0,song.bottom-height);
      timeline.style.marginRight = width+"px";
    }
    if (large) {
      x = y = 0;
      width = innerWidth;
      height = innerHeight;
    } else if (place.inSong) {
      // 上で決めた。
    } else if (!narrow && !place.floating) {
      const bottom = r.bottom - 10;
      const top = $("aiContent").getBoundingClientRect().bottom + 8;
      height = Math.min(height,Math.max(70,bottom-top));
      width = r.width - 24;
      x = r.left + 12;
      y = Math.max(top,bottom-height);
      // Keep long proposals above the picture in the rail's scroll area.
      panel.style.visibility = getComputedStyle(rail).visibility;
      panel.style.clipPath = "inset(0 0 " + Math.max(0,y+height-r.bottom) + "px 0)";
    } else if (!place.floating) {
      width = 200;
      height = r.height-6;
      x = r.right-width-4;
      y = r.top+3;
    } else {
      width = Math.min(width,innerWidth);
      height = Math.min(height,innerHeight);
      x = clamp(x,0,innerWidth-width);
      y = clamp(y,0,innerHeight-height);
    }
    if (large || narrow || place.floating || place.inSong) {
      panel.style.visibility = "";
      panel.style.clipPath = "";
    }
    panel.classList.toggle("large",large);
    Object.assign(panel.style,{left:x+"px",top:y+"px",width:width+"px",height:height+"px"});
  }
  const resize = new ResizeObserver(layout);
  for (const el of [rail,$("aiContent"),$("songArea")]) resize.observe(el);
  addEventListener("resize",layout);
  rail.addEventListener("scroll",layout);

  function sequence(row, image, play, seek, fail) {
    let elapsed = 0, start = 0, raf = 0, index = -1;
    const ends = [];
    let total = 0;
    for (const seconds of row.durations) ends.push(total += seconds * 1000);
    const cache = new Map();
    let failed = false;
    function unreadable() {
      if (this !== image) return;
      failed = true;
      pause();
      fail.call(this);
    }
    function paint(ms) {
      elapsed = Math.min(ms,total);
      seek.value = elapsed / total;
      let lo = 0, hi = ends.length-1;
      while (lo < hi) {
        const mid = (lo+hi)>>1;
        if (elapsed < ends[mid]) hi = mid;
        else lo = mid+1;
      }
      if (lo === index) return;
      index = lo;
      for (const i of cache.keys()) if (i < lo || i > lo+3) cache.delete(i);
      for (let i=lo; i<Math.min(lo+4,row.count); i++) {
        if (cache.has(i)) continue;
        const frame = new Image();
        frame.src = url(row)+"/"+i;
        cache.set(i,frame);
      }
      const frame = cache.get(lo);
      if (image !== frame) {
        frame.onerror = unreadable;
        image.replaceWith(frame);
        image = frame;
        if (frame.complete && !frame.naturalWidth) unreadable.call(frame);
      }
    }
    function pause() {
      cancelAnimationFrame(raf);
      raf = 0;
      play.textContent = "▶";
    }
    function tick(now) {
      paint(Math.max(0,now-start));
      if (failed || elapsed >= total) pause();
      else raf = requestAnimationFrame(tick);
    }
    play.onclick = () => {
      if (raf || failed) return pause();
      start = performance.now() - (elapsed >= total ? 0 : elapsed);
      play.textContent = "Ⅱ";
      raf = requestAnimationFrame(tick);
    };
    seek.oninput = () => {
      paint(seek.value * total);
      start = performance.now()-elapsed;
    };
    paint(0);
    return pause;
  }
  function reset() {
    stopMedia?.();
    stopMedia = null;
    body.replaceChildren();
    panel.hidden = true;
    large = false;
    place = null;
    rail.classList.remove("besideDocked","besideRow");
    timeline.style.marginRight = "";
  }
  function show(row, position = place) {
    reset();
    place = {...(position || {floating:false,x:0,y:0,width:320,height:280}),id:row.id};
    title.textContent = row.title;
    if (!place.floating && getComputedStyle(rail).visibility === "hidden") place.inSong = true;
    panel.hidden = false;
    layout();
    const video = row.kind === "video";
    const media = document.createElement(video ? "video" : "img");
    body.append(media);
    function fail() {
      if (!body.contains(this) && !body.contains(media)) return;
      stopMedia?.();
      body.textContent = "この形式は開けません";
    }
    media.onerror = fail;
    if (row.kind === "image") {
      media.src = url(row);
      return;
    }
    const bar = document.createElement("div");
    bar.className = "besideBar";
    bar.innerHTML = '<button aria-label="動画の再生・停止">▶</button><input type="range" min="0" max="1" step="any" value="0" aria-label="動画の位置">';
    body.append(bar);
    const [play,seek] = bar.children;
    if (!video) {
      stopMedia = sequence(row,media,play,seek,fail);
      return;
    }
    const volume = document.createElement("input");
    volume.type = "range";
    volume.setAttribute("aria-label","動画の音量");
    volume.value = 0;
    bar.append(volume);
    media.muted = true;
    media.tabIndex = 0;
    media.preload = "metadata";
    media.src = url(row);
    volume.oninput = () => {
      media.volume = volume.value / 100;
      media.muted = !media.volume;
    };
    play.onclick = () => media.paused ? media.play().catch(()=>fail.call(media)) : media.pause();
    media.onplay = () => play.textContent = "Ⅱ";
    media.onpause = () => play.textContent = "▶";
    media.ontimeupdate = () => seek.value = media.currentTime/media.duration || 0;
    seek.oninput = () => { if (Number.isFinite(media.duration)) media.currentTime = seek.value*media.duration; };
    stopMedia = () => {
      media.onerror = null;
      media.pause();
      media.removeAttribute("src");
      media.load();
    };
  }
  body.onclick = e => {
    if (e.target.closest(".besideBar")) return;
    large = !large;
    layout();
  };
  panel.querySelector('[aria-label="閉じる"]').onclick = () => { reset(); save(); };
  addEventListener("keydown",e => {
    if (!place || document.querySelector("dialog[open]:not(.docked)")) return;
    if (e.key === "Escape" && large) {
      large = false;
      layout();
    } else if (e.code === "Space" && panel.contains(e.target)) {
      if (!e.repeat) $("play").click();
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  },true);

  let dragged = false;
  title.onclick = e => { if (!dragged || !e.detail) choose(); };
  panel.onpointerdown = e => {
    const handle = e.target;
    if (e.button || !handle.matches(".besideTitle,.besideCorner,.besideEdge")) return;
    dragged = false;
    if (large) return;
    const box = panel.getBoundingClientRect(), initial = {...place};
    handle.setPointerCapture(e.pointerId);
    handle.onpointermove = move => {
      const dx = move.clientX-e.clientX, dy = move.clientY-e.clientY;
      if (!dragged && Math.hypot(dx,dy)<4) return;
      dragged = true;
      if (handle === title) {
        const r = rail.getBoundingClientRect();
        place.inSong = false;
        place.floating = !(move.clientX>=r.left && move.clientX<=r.right && move.clientY>=r.top && move.clientY<=r.bottom);
        if (place.floating) Object.assign(place,{x:box.left+dx,y:box.top+dy,width:box.width,height:box.height});
      } else {
        const dock = panel.classList.contains("dockedPicture");
        place.height = clamp(box.height+(dock ? -dy : dy),100,innerHeight);
        if (!dock) {
          place.floating = true;
          place.x = box.left;
          place.y = box.top;
          if (handle.classList.contains("besideCorner")) place.width = clamp(box.width+dx,160,innerWidth);
        }
      }
      layout();
    };
    handle.onlostpointercapture = () => {
      handle.onpointermove = null;
      if (dragged) save();
    };
    handle.onpointercancel = () => { place = initial; layout(); };
  };
  async function restore() {
    const token = ++generation;
    globalThis.netRefsWide?.close();
    reset();
    const position = saved();
    if (!position) return;
    try {
      const row = (await items()).find(r=>r.id && r.id === position.id);
      if (token === generation && row) show(row,position);
    } catch { /* The picker offers a retry without blocking song loading. */ }
  }
  function copyTo(key) {
    if (key !== draftKey) personalRecords.write("codex","beside",saved() ?? null,key);
  }
  restore();
  return {choose,pick,restore,copyTo};
})();

// Like Strip::base_value, interpolate in elapsed audio time from the left point.
function volumeBetween(a, b, t) {
  if (a.curve === 7 && a.value > 0 && b.value > 0)
    return a.value * (b.value / a.value) ** t;
  let u = t;
  switch (a.curve) {
    case 1: u = 0; break;
    case 2: u = t*t*(3-2*t); break;
    case 3: u = t*t; break;
    case 4: u = t*(2-t); break;
    case 5: u = (2 ** (5*t)-1)/31; break;
    case 6: u = 3*(1-t)**2*t*.15 + 3*(1-t)*t*t*.95 + t**3; break;
  }
  return a.value + (b.value - a.value) * u;
}

function volumeFade(points, place, at, incoming) {
  const {start, stop} = place;
  const lo = incoming ? start : at, hi = incoming ? at : stop-1;
  if (lo < start || hi >= stop || lo >= hi) return [];
  const left = points.findLast(p => p.tick < lo);
  const right = points.find(p => p.tick > hi);
  if (points.some(p => lo <= p.tick && p.tick <= hi) ||
      (left && right && left.curve !== 1 && left.value !== right.value))
    throw Error("音量の点と重なるため変更しませんでした。線を開いて点を調整してください");
  const value = (left ?? right)?.value ?? 1;
  const changes = [];
  // The first point extends backwards. A hold ends exactly at the boundary.
  if (incoming && start && (!left || left.curve !== 1)) {
    if (left?.tick === start-1)
      throw Error("直前の音量の点を残しました。線を開いて調整してください");
    changes.push({tick:start-1, value, curve:1});
  }
  changes.push({tick:lo, value:incoming ? 0 : value, curve:0},
    {tick:hi, value:incoming ? value : 0, curve:1});
  if (!incoming && right?.tick !== stop) changes.push({tick:stop, value, curve:1});
  return changes;
}

const visibleVolumes = new Set();
if (typeof document !== "undefined") {
  const style = document.createElement("style");
  style.textContent = `
    #arr .row:is(.active,.volumeOpen.volumeOpen) { gap:4px; padding-inline:6px; }
    #arr .volumeToggle { flex:none; font-size:11px; padding:2px 4px; }
    #arr .row:not(.active) .volumeToggle:not(.on) { display:none; }
    #arr .clip :is(.fadeIn,.fadeOut) {
      position:absolute; top:1px; width:13px; min-width:0; height:13px; padding:0;
      font-size:10px; line-height:11px; cursor:ew-resize; touch-action:none; visibility:hidden;
    }
    #arr .clip .fadeIn { left:1px; }
    #arr .clip .fadeOut { right:1px; }
    #arr .clip:is(.active,:hover) :is(.fadeIn,.fadeOut) { visibility:visible; }
    #arr .clip:not(.narrow) .intent { right:15px; max-width:calc(100% - 30px); }
    #arr .clip.narrow:not(.active) :is(.fadeIn,.fadeOut) { visibility:hidden; }
    #arr .clip.narrow.active { overflow:visible; z-index:2; font-size:0; }
    #arr .clip.narrow.active .fadeOut { left:max(15px, calc(100% - 14px)); right:auto; }
    #arr .clip.narrow.active .intent { top:16px; left:15px; right:auto; width:15px; max-width:none; height:15px; padding:0; }
    #arr .clip.short:not(.narrow) .intent.empty { max-width:18px; padding:0 2px; text-overflow:clip; }
    #arr .clip.narrow:not(.active) .intent { visibility:hidden; }
  `;
  document.head.append(style);
}

// A clip cannot contain the restore point at stop. Keep ordinary level lines
// together by annotating only points made with a corner handle.
const fadeTag = /\s+\/\/ fade-(in|out) (\d+) (\d+) (\d+)$/;
function fixedAutomation(track) {
  const names = [...new Set(track.modulators?.map(m=>m.name))];
  return names.length ? "　周期変調「"+names.join("」「")+"」は元の位置に残ります" : "";
}

function movePlacement(lines,place,bar) {
  const text = placeText(place,bar);
  if (place.implicit) lines.splice(place.row,0,"  "+text);
  else patch(lines,place.row,text);
}

function arrangeFades(song, before, track, copy, extra, allowEdited=false) {
  const clock = timeline(song.plan);
  const groups = new Map(), manual = [], remove = [];
  for (const p of track.combined ?? track.automation ?? []) {
    if (p.lane !== 0) continue;
    const tag = song.lines[p.row].match(fadeTag);
    if (!tag) { manual.push(p); continue; }
    const index = before.places.findIndex(q=>q.start===+tag[2] && q.stop===+tag[3]);
    if (index < 0) { manual.push(p); continue; }
    remove.push(p);
    groups.set(tag[0],{index,incoming:tag[1]==="in",length:+tag[4]});
  }
  const fades = [...groups.values()];
  const conflict = "音量の点と重なるため変更しませんでした。線を開いて点を調整してください";
  function generate(places, items) {
    const result = new Map();
    for (const {index,incoming,length} of items) {
      const place = places[index];
      const {start,stop} = place;
      const size = Math.min(length,stop-start-(incoming ? 1 : 0));
      const at = incoming ? start+size : stop-size;
      const lo = incoming ? start : at, hi = incoming ? at : stop;
      if (places.some(q=>q!==place && q.start<hi && q.stop>lo) ||
          track.regions?.some(r=>r.start<hi && clock.seconds(r.start)+Math.round(r.length*r.stretch/100)/44100>clock.seconds(lo)))
        throw Error("同じパートの音が重なるため変更しませんでした。別のパートに分けてください");
      const add = volumeFade(manual,place,at,incoming);
      if (!add.length) throw Error("フェードが短すぎます。もう少し長くしてください");
      const tag = " // fade-"+(incoming?"in":"out")+" "+start+" "+stop+" "+size;
      for (const p of add) {
        const guard = p.tick<start || p.tick>=stop;
        const prior = result.get(p.tick);
        // At a shared edge the adjacent fade itself supplies the boundary value.
        if (prior && guard) continue;
        if (prior && !prior.guard) throw Error(conflict);
        result.set(p.tick,{...p,tag,guard});
      }
    }
    return result;
  }
  const previous = generate(before.places,fades);
  if (previous.size !== remove.length || remove.some(p=>{
    const old = previous.get(p.tick);
    return !old || old.value !== p.value || old.curve !== p.curve;
  })) {
    if (allowEdited) return null;
    throw Error("フェードの点が編集されています。点を残し、配置の変更を取り消しました");
  }
  if (copy) for (const f of [...fades])
    if (before.places[f.index]===copy) fades.push({...f,index:track.places.length-1});
  if (extra) {
    const same = fades.find(f=>f.index===extra.index && f.incoming===extra.incoming);
    if (same) same.length = extra.length;
    else fades.push(extra);
  }
  for (const f of fades) {
    const other = fades.find(g=>g!==f && g.index===f.index);
    const q = track.places[f.index];
    if (other && (other.incoming===f.incoming || other.length+f.length>=q.stop-q.start))
      throw Error(conflict);
  }
  const add = [...generate(track.places,fades).values()].sort((a,b)=>a.tick-b.tick);
  return {add,remove,points:[...manual,...add].sort((a,b)=>a.tick-b.tick)};
}

function placementScore(before,lines,copy,extra) {
  if (before.keepCurves) return lines.join("\n");
  const song = parse(lines.join("\n"));
  const track = song.tracks.find(t=>t.name===before.name);
  const movement = !extra && moveVolume(song,before,track,copy);
  const {add,remove} = movement ||
    arrangeFades(song,before,track,copy,extra);
  const deleted = new Set(remove.map(p=>p.row));
  if (movement && deleted.size) {
    const rows = [...deleted].sort((a,b)=>a-b);
    // Reuse the old slots, including those interleaved with placement lines.
    const text = add.map(p=>"  "+pointText(p)+p.tag);
    for (const [i,row] of rows.entries()) lines[row] = text[i] ?? null;
    lines.splice(rows.at(-1)+1,0,...text.slice(rows.length));
    return lines.filter(line=>line!==null).join("\n");
  }
  const kept = (track.automation ?? []).filter(p=>p.lane===0 && !deleted.has(p.row));
  for (const row of deleted) lines[row] = null;
  for (const p of add.reverse()) {
    const row = kept.find(q=>q.tick>p.tick)?.row ?? track.end;
    lines.splice(row,0,"  "+pointText(p)+p.tag);
  }
  return lines.filter(line=>line!==null).join("\n");
}

function editPlacement(track,change,copy=null,extra=null,song=model,keepPlaying=false) {
  if (!keepPlaying && song===model && !copy?.snapshot && !extra && !track.automation?.length && !track.parameters?.length) return edit(change);
  const lines = song.lines.slice();
  try {
    change(lines);
    const next = placementScore(track,lines,copy,extra);
    if (extra) visibleVolumes.add(track.name);
    return update(next,true,keepPlaying);
  } catch (error) {
    msg(error.message);
    draw();
    return false;
  }
}

// Repeated and reversed points share a single source line.
function localVolume(track, old, next, bar) {
  for (const place of track.places) {
    const source = place.clip.automation?.find(p=>p.row === old.row);
    if (!source || old.tick < place.start || old.tick >= place.stop) continue;
    const span = place.clip.span ?? place.clip.bars * bar;
    const local = place.reverse ? span-1-source.tick : source.tick;
    const repeat = old.tick-place.start-Math.round(local*place.factor);
    if (repeat && (place.fill !== "loop" || repeat < 0 || repeat % span)) continue;
    const tick = source.tick + Math.round((next.tick-old.tick)/place.factor)*(place.reverse ? -1 : 1);
    if (tick >= 0 && tick < span && next.tick >= place.start && next.tick < place.stop)
      return {...next,tick};
  }
}

function volumeLine(el, track, index) {
  const open = visibleVolumes.has(track.name);
  const scale = barWidth / model.bar;
  const width = parseFloat(el.parentElement.style.width) - trackWidth;
  let clock, range, mod, lane = EffectLines.selected.get(track.name) ?? 0;
  const title = () => EffectLines.names[lane]+"の線";
  const format = v => EffectLines.format(lane,v);
  const levels = list => (list ?? []).filter(p => p.lane === lane);
  let points, macro, clipRows;
  function current() {
    track = model.tracks[index];
    clock = timeline(model.plan);
    range = EffectLines.range(track,lane);
    mod = levels(track.modulators)[0]?.control;
    points = levels(track.combined ?? track.automation);
    macro = !points.length && levels(track.macroPoints)[0];
    clipRows = new Set(levels(track.clipPoints).map(p=>p.row));
  }
  current();
  const row = el.firstChild;
  const toggle = document.createElement("button");
  toggle.className = "volumeToggle";
  toggle.innerHTML = '<svg viewBox="0 0 16 14" aria-hidden="true"><path d="M1 11L5 4 10 8 15 2"/></svg>';
  toggle.setAttribute("aria-label","線で変える");
  toggle.title = title();
  toggle.setAttribute("aria-pressed", open);
  row.classList.toggle("volumeOpen", open);
  if (open) toggle.classList.add("on");
  toggle.onclick = () => {
    if (open) visibleVolumes.delete(track.name);
    else visibleVolumes.add(track.name);
    draw();
    if (!open) el.querySelector(".volumeScale select")?.focus({preventScroll:true});
  };
  row.querySelector(".voiceTag").after(toggle);
  const readout = document.createElement("div");
  readout.className = "volumeScale";
  readout.style.cssText = "position:absolute;top:39px;left:-5px;right:0;height:68px;background:inherit;color:inherit;font-size:12px;line-height:16px;text-align:right;padding-right:12px";
  row.append(readout);
  const menu = document.createElement("select");
  menu.setAttribute("aria-label","線の種類");
  menu.style.cssText="position:absolute;left:8px;top:4px;width:96px";
  for (const k of [0,5,1,2,3,4]) menu.add(new Option(EffectLines.names[k],k));
  menu.onclick = e=>e.stopPropagation();
  menu.onchange = () => {
    lane = +menu.value;
    EffectLines.selected.set(track.name,lane);
    toggle.title = title();
    current();
    label();
    paint(points);
  };
  const reason = document.createElement("small");
  reason.style.cssText="position:absolute;left:8px;top:34px;text-align:left;line-height:14px";
  readout.append(menu,reason);
  function label(value) {
    readout.hidden = !open && value === undefined;
    for (const mark of readout.querySelectorAll("span")) mark.remove();
    menu.value = lane;
    reason.textContent = mod ? "周期変調で動いています" : macro ? "マクロで動いています" :
      lane===0 ? "100%で元の音量" : "";
    for (const v of value === undefined ? [range.max,(range.min+range.max)/2,range.min] : [value]) {
      const mark = document.createElement("span");
      mark.style.cssText = "position:absolute;right:12px;top:"+(52*(range.max-v)/(range.max-range.min))+"px";
      mark.textContent = format(v);
      readout.append(mark);
    }
  }
  label();

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.style.cssText = "position:absolute;left:"+trackWidth+"px;bottom:0;height:68px;width:"+width+"px;touch-action:none;color:var(--accent);background:var(--panel)";
  const y = v => 60-52*(v-range.min)/(range.max-range.min);
  function paint(list, dragged) {
    const base = list[0]?.value ?? macro?.value ?? range.base;
    const generated = mod && EffectLines.wave(list,base,mod,clock,width/scale,2/scale,range.min);
    if (generated) list = generated;
    let path = "M0 "+y(list[0]?.value ?? base);
    for (let i=0; i<list.length; i++) {
      const a = list[i-1], b = list[i];
      if (a && a.curve === 1) path += " H"+b.tick*scale;
      else if (a && !generated) {
        const from = clock.seconds(a.tick), duration = clock.seconds(b.tick)-from;
        const steps = Math.min(128, Math.ceil((b.tick-a.tick)*scale/3));
        for (let j=1; j<steps; j++) {
          const tick = a.tick+(b.tick-a.tick)*j/steps;
          path += " L"+tick*scale+" "+y(volumeBetween(a,b,(clock.seconds(tick)-from)/duration));
        }
      }
      path += " L"+b.tick*scale+" "+y(b.value);
    }
    path += " H"+Math.max(width,(list.at(-1)?.tick ?? 0)*scale);
    if (dragged) {
      for (const line of svg.querySelectorAll(".volumePath,.volumeHit")) line.setAttribute("d",path);
      const shared=clipRows.has(dragged.row);
      const group=shared ? list.filter(p=>p.row===dragged.row) : [dragged];
      const dots=svg.querySelectorAll("[data-point]");
      let k=0;
      points.forEach((p,i)=>{
        if (shared ? p.row!==dragged.row : p!==dragged.old) return;
        const q=group[k++];
        if (q) dots[i].setAttribute("transform","translate("+q.tick*scale+" "+y(q.value)+")");
      });
      if (!dragged.old) {
        let dot=svg.querySelector(".pendingPoint");
        if (!dot) {
          dot=document.createElementNS(svg.namespaceURI,"circle");
          dot.setAttribute("class","pendingPoint");
          dot.setAttribute("r",5);
          dot.setAttribute("fill","currentColor");
          svg.append(dot);
        }
        dot.setAttribute("cx",dragged.tick*scale);
        dot.setAttribute("cy",y(dragged.value));
      }
      return;
    }
    svg.innerHTML = '<path d="M0 34H'+width+'" stroke="currentColor" opacity=".3" stroke-dasharray="4 4"/>'+
      '<path class="volumePath" d="'+path+'" stroke="currentColor" stroke-width="2" fill="none"/>'+
      '<path class="volumeHit" d="'+path+'" stroke="transparent" stroke-width="14" fill="none" style="cursor:crosshair"/>'+
      (generated ? [] : list).map((p,i)=>{
        const shared = clipRows.has(p.row);
        const title = EffectLines.names[lane]+" "+format(p.value)+(shared ? "（同じクリップすべてに反映）" : "");
        const shape = shared ? 'path d="M0 -6L6 0L0 6L-6 0Z"' : 'circle r="5"';
        return '<'+shape+' data-point="'+i+'" tabindex="0" aria-label="'+title+'" transform="translate('+p.tick*scale+' '+y(p.value)+')" fill="currentColor" stroke="var(--panel)" style="cursor:move"><title>'+title+'</title></'+(shared?"path":"circle")+'>';
      }).join("");
  }
  if (open) {
    el.append(svg);
    paint(points);
  } else if (lane === 0 && points.length) {
    // 閉じている時も、だんだん消した所や盛り上げた所が、並びの上で分かるようにする。
    paint(points);
    const glance = document.createElement("div");
    glance.className = "lineGlance";
    glance.style.cssText = "left:"+trackWidth+"px;width:"+width+"px";
    glance.innerHTML = '<svg viewBox="0 6 '+width+' 56" preserveAspectRatio="none" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="'+
      svg.querySelector(".volumePath").getAttribute("d")+'"/></svg>';
    svg.replaceChildren();
    el.append(glance);
  }
  el.refreshLine = () => {
    const next = model.tracks[index];
    if (!next || next===track) return;
    const old = range.base, motion=mod;
    current();
    if (open && (old!==range.base || motion!==mod)) { label(); paint(points); }
  };
  function allowed() {
    if (!EffectLines.writable()) return false;
    if (mod) msg("周期変調で動いています。「エフェクト」で周期変調を調整してください");
    else if (macro) msg("マクロで動いています。この値は「マクロ」で調整してください");
    else return model.tracks[index] === track;
    return false;
  }
  function save(add, old) {
    if (!allowed()) return;
    const own = levels(track.automation);
    const shared = old && clipRows.has(old.row);
    const moved = shared && add.length ? localVolume(track,old,add[0],model.bar) : add[0];
    if (add.length && !moved) return msg("クリップの外には移せません。元の点を残しました");
    if (add.some(a => points.some(p => p !== old && p.tick === a.tick)))
      return msg("同じ位置に点があります。元の点を残しました");
    if (add.length) visibleVolumes.add(track.name);
    const tag = old && model.lines[old.row].match(fadeTag)?.[0];
    const lines = model.lines.slice();
    if (lane === 1 && add.length) startReverb(lines,track);
    if (tag) for (const p of own) {
      if (lines[p.row].endsWith(tag)) lines[p.row] = lines[p.row].slice(0,-tag.length);
    }
    if (old && add.length) patch(lines,old.row,pointText({...moved,lane}));
    else if (old) lines.splice(old.row,1);
    else for (const a of [...add].reverse()) {
      const next = own.find(p=>p.tick>a.tick);
      lines.splice(next?.row ?? track.end,0,"  "+pointText({...a,lane}));
    }
    liveEffects.commit(lines.join("\n"));
  }
  function drag(e, preview, commit) {
    e.stopPropagation();
    if (e.button !== 0 || EffectLines.cancelStale || !allowed()) return;
    e.preventDefault();
    let movedPointer=false;
    const target = e.currentTarget, before=model;
    const valid = () => before===model && target.isConnected && !showA &&
      !alternate && !listeningRange && !liveEffects.comparing();
    EffectLines.cancelStale=()=>{ if (!valid()) clear(); };
    target.setPointerCapture(e.pointerId);
    function clear() {
      EffectLines.cancelStale=null;
      window.removeEventListener("blur",clear);
      liveEffects.previewLine(null);
      target.onpointermove = target.onpointerup = target.onlostpointercapture = target.onpointercancel = null;
      window.removeEventListener("keydown",escape,true);
      if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
      label();
      if (open && (target!==svg || movedPointer)) paint(points);
      else if (!open) {
        svg.remove();
        el.style.height = el.dataset.audioHeight ?? "";
      }
    }
    function escape(k) {
      if (k.key === "Escape") { k.stopPropagation(); clear(); }
    }
    window.addEventListener("keydown",escape,true);
    window.addEventListener("blur",clear);
    target.onpointercancel = target.onlostpointercapture = clear;
    target.onpointermove = ev => { movedPointer=true; valid() ? preview(ev) : clear(); };
    target.onpointerup = ev => { const ok=valid(); clear(); if (ok) commit(ev); };
  }
  const pointOf = e => points[e.target.dataset.point];
  svg.oncontextmenu = e => {
    current();
    e.preventDefault();
    if (pointOf(e)) save([],pointOf(e));
  };
  svg.tabIndex = 0;
  svg.setAttribute("aria-label","線　Enterで再生位置に点を追加、矢印で移動、Shiftで微調整、Homeで初期値、Deleteで削除");
  function focusPoint(at) {
    const t=model.tracks[index];
    const j=levels(t.combined ?? t.automation).findIndex(p=>p.tick===at);
    const root=$("arr").querySelectorAll(".lane")[index];
    (root?.querySelector('[data-point="'+j+'"]') ?? root?.querySelector("svg[tabindex]"))?.focus({preventScroll:true});
  }
  function initialAt(at) {
    const left=points.findLast(p=>p.tick<=at), right=points.find(p=>p.tick>at);
    return left && right ? volumeBetween(left,right,
      (clock.seconds(at)-clock.seconds(left.tick))/(clock.seconds(right.tick)-clock.seconds(left.tick)))
      : (left ?? right ?? macro)?.value ?? range.base;
  }
  svg.onkeydown = e => {
    current();
    const old=pointOf(e);
    if (!old && e.key!=="Enter") return;
    if (!["Delete","Enter","Home","ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.key)) return;
    e.stopPropagation();
    e.preventDefault();
    if (!allowed()) return;
    const at=old?.tick ?? Math.round(tick);
    if (e.key==="Delete") save([],old);
    else {
      const dx=(e.key==="ArrowRight")-(e.key==="ArrowLeft");
      const dy=(e.key==="ArrowDown")-(e.key==="ArrowUp");
      const a={tick:clamp(at+dx*(e.shiftKey?1:step()),0,20000000),curve:old?.curve??0,
        value:e.key==="Home"?range.base:EffectLines.moved(range,initialAt(at),0,false)};
      if (dy) a.value=clamp(a.value-dy*range.unit*(e.shiftKey?1:lane===4?100:5),range.min,range.max);
      if (!points.some(p=>p.tick===a.tick && p!==old)) save([a],old);
      focusPoint(a.tick);
      return;
    }
    focusPoint(at);
  };
  let clicked;
  svg.ondblclick = e => {
    current();
    const old=pointOf(e) ?? points.find(p=>p.tick===clicked);
    if (old) save([{...old,value:range.base}],old);
  };
  svg.onpointerdown = e => {
    current();
    const old = pointOf(e);
    clicked=old?.tick;
    if (!old && !e.target.classList.contains("volumeHit")) return;
    const rect = svg.getBoundingClientRect();
    const i = points.indexOf(old);
    const at = Math.max(0, Math.round((e.clientX-rect.left)/scale));
    const initial = old?.value ?? initialAt(at);
    const point = ev => {
      const tick = (old?.tick ?? at)+Math.round((ev.clientX-e.clientX)/scale/(ev.shiftKey?10:1));
      const value = EffectLines.moved(range,initial,ev.clientY-e.clientY,ev.shiftKey);
      return {tick:clamp(tick,old ? (points[i-1]?.tick ?? -1)+1 : 0,
        old ? (points[i+1]?.tick ?? 20000001)-1 : 20000000),
        value,curve:old?.curve ?? 0};
    };
    drag(e,ev=>{
      const a = point(ev);
      label(a.value);
      let list;
      if (old && clipRows.has(old.row)) {
        a.row = old.row;
        const source=localVolume(track,old,a,model.bar);
        if (!source) {
          paint(points);
          liveEffects.previewLine(null);
          return;
        }
        list=EffectLines.shared(track,points,old,source,model.bar);
      } else list=[...points.filter(p=>p!==old),a].sort((a,b)=>a.tick-b.tick);
      paint(list,{...a,old});
      if (playing) liveEffects.previewLine(EffectLines.preview(model.plan,index,lane,list));
    },ev=>{
      const a = point(ev);
      if (!old || a.tick !== old.tick || a.value !== old.value) save([a],old);
      focusPoint(a.tick);
    });
  };

  if (open) el.style.height = "108px";
  row.style.height = "39px";
  el.beginFade = (e,j,incoming) => {
    current();
    if (lane!==0) {
      menu.value="0";
      menu.onchange();
    }
    const place = track.places[j];
    const changes = ev => {
      const distance = Math.round((ev.clientX-e.clientX)*(incoming?1:-1)/scale);
      if (distance<=0) return null;
      const at = clamp(incoming ? place.start+distance : place.stop-distance,place.start,place.stop-1);
      return {index:j,incoming,length:incoming ? at-place.start : place.stop-at};
    };
    drag(e,ev=>{
      try {
        const fade = changes(ev);
        const preview = fade ? arrangeFades(model,track,track,null,fade) : null;
        label();
        readout.hidden = false;
        if (!open && !svg.isConnected) {
          el.style.height = (parseFloat(el.dataset.audioHeight || "40")+68)+"px";
          el.append(svg);
        }
        paint(preview?.points ?? points);
        if (playing) liveEffects.previewLine(preview ? EffectLines.preview(model.plan,index,0,preview.points) : null);
      } catch {
        liveEffects.previewLine(null);
        paint(points);
        label();
      }
    },ev=>{
      try {
        const fade = changes(ev);
        if (fade && allowed()) editPlacement(track,()=>{},null,fade);
      } catch (error) { msg(error.message); }
    });
  };
}

function volumeHandles(el,box,j) {
  box.classList.toggle("narrow",parseFloat(box.style.width)<46);
  // The empty memo button must not cover the middle, where a clip is grabbed.
  box.classList.toggle("short",parseFloat(box.style.width)<150);
  for (const incoming of [true,false]) {
    const handle = document.createElement("button");
    handle.className = incoming ? "fadeIn" : "fadeOut";
    handle.textContent = incoming ? "◢" : "◣";
    handle.title = incoming ? "右へ引いてフェードイン" : "左へ引いてフェードアウト";
    handle.setAttribute("aria-label",handle.title);
    box.append(handle);
    handle.onpointerdown = e => el.beginFade(e,j,incoming);
  }
}

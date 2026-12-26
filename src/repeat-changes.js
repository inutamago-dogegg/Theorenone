function repeatPoint(p, tick = p.tick) {
  return pointText({...p,tick});
}

function repeatControls(song, track, begin, end, extra, stop, slices, edit) {
  const width = end - begin, time = timeline(song.plan);
  const { lines } = song;
  for (const {control:m} of track.modulators ?? []) {
    if (m.steps.length && m.steps.every(v=>v===m.steps[0])) continue;
    if (m.depth && (m.wave === "random" || slices.some(([,,shift])=>shift % m.period)))
      stop("周期変調の波形がずれます。周期に合う範囲を選ぶか変調を外してください");
  }
  if (track.automation?.some(p=>lines[p.row].match(fadeTag))) {
    try { arrangeFades(song,track,track,null,null); }
    catch (err) { stop(err.message); }
  }
  const fades = new Map(), groups = new Map(), output = [];
  const local = new Set(track.clipPoints);
  for (const p of track.combined ?? track.automation ?? []) {
    const tag = p.lane === 0 && lines[p.row].match(fadeTag);
    if (tag && track.places.some(q => q.start === +tag[2] && q.stop === +tag[3])) {
      const at = tag[1]==="in" ? +tag[2] + +tag[4] : +tag[3] - tag[4];
      const edge = tag[1]==="in" ? +tag[2] : +tag[3]-1;
      if (slices.some(([lo,hi])=>[lo,hi].some(tick=>Math.min(at,edge)<tick && tick<=Math.max(at,edge))))
        stop("フェードの途中です。フェード全体を選んでください");
      fades.set(tag[0], tag);
      lines[p.row] = "";
      continue;
    }
    if (!groups.has(p.lane)) groups.set(p.lane, []);
    groups.get(p.lane).push({...p,edge:!local.has(p) && isMoveEdge(lines[p.row],p),local:local.has(p)});
    if (!local.has(p)) lines[p.row] = "";
  }
  edit?.completeLanes(track,groups);
  for (const points of groups.values()) {
    if (!edit?.mixed && points.every(p=>p.value===points[0].value)) {
      // A constant point inside the cut can also set the value outside it.
      if (edit && !points.some(p=>slices.some(([lo,hi])=>lo<=p.tick && p.tick<hi)))
        output.push({...points[0],tick:0,edge:true,local:false});
      for (const p of points) if (!p.local) {
        for (const [lo,hi,shift] of slices)
          if (lo<=p.tick && p.tick<hi) output.push({...p,tick:p.tick+shift});
      }
      continue;
    }
    function slice(lo, hi, shift) {
      for (const p of points)
        if (lo <= p.tick && p.tick < hi)
          output.push({...p, tick:p.tick + shift});
      // A jump needs two distinct ticks. Sample only segments cut by the splice.
      for (let i = 1; i < points.length; i++) {
        const a = points[i-1], b = points[i];
        if (a.tick >= hi || b.tick < lo || a.tick >= lo && b.tick < hi) continue;
        const left = Math.max(lo, a.tick), right = Math.min(hi-1, b.tick);
        const steps = a.curve > 1 && a.curve !== 7 ? Math.min(64, right-left) : 1;
        for (let k = 0; k <= steps; k++) {
          const tick = left + Math.round((right-left)*k/(steps || 1));
          if (tick === a.tick || tick === b.tick || k && left === right) continue;
          const ratio = (time.seconds(tick)-time.seconds(a.tick))/(time.seconds(b.tick)-time.seconds(a.tick));
          output.push({...a,tick:tick+shift,value:volumeBetween(a,b,ratio),curve:a.curve===1 || a.curve===7?a.curve:0,edge:true,local:false});
        }
        if (a.tick >= lo && a.curve > 1 && a.curve !== 7) {
          const start = output.find(p=>p.lane===a.lane && p.tick===a.tick+shift);
          if (start && !start.local) start.curve = 0;
        }
      }
      if ((lo || edit?.mixed) && !points.some(p=>p.tick===lo)) {
        if (points.at(-1).tick < lo) output.push({...points.at(-1),tick:lo+shift,curve:1,edge:true,local:false});
        if (points[0].tick > lo) output.push({...points[0],tick:lo+shift,curve:1,edge:true,local:false});
      }
      if (edit && points[0].tick>=hi && hi-lo>1)
        output.push({...points[0],tick:hi-1+shift,curve:1,edge:true,local:false});
      if (hi < Infinity && points.at(-1).tick < hi-1)
        output.push({...points.at(-1),tick:hi-1+shift,curve:1,edge:true,local:false});
    }
    for (const part of slices) slice(...part);
  }
  const changes = edit ? edit.controls(track,output,fades,slices) :
    {points:output,edges:[...fades.values()].map(tag=>({tag,slices}))};
  if (!changes) return;
  const {points:combined,edges} = changes;
  const manual = combined.filter(p=>p.lane===0).sort((a,b)=>a.tick-b.tick);
  const tagged = new Map();
  for (const {tag:[,kind,x,y,z],slices} of edges) {
    const incoming = kind === "in", edge = incoming ? +x : +y-1;
    const at = incoming ? +x + +z : +y - z;
    for (const [lo,hi,shift] of slices) {
      if (edge < lo || edge >= hi) continue;
      const start = Math.max(+x,lo)+shift, stopTick = Math.min(+y,hi)+shift;
      const tag = " // fade-"+kind+" "+start+" "+stopTick+" "+z;
      let points;
      try { points = volumeFade(manual,{start,stop:stopTick},at+shift,incoming); }
      catch { stop("音量の点とフェードが重なります。線を開いて調整してください"); }
      for (const p of points) {
        const guard = p.tick < start || p.tick >= stopTick;
        if (guard && tagged.has(p.tick)) continue;
        tagged.set(p.tick,{...p,lane:0,tag});
      }
    }
  }
  combined.push(...tagged.values());
  const mark = p=>p.edge ? " // move-edge "+pointText(p) : "";
  for (const lane of new Set(combined.map(p=>p.lane))) {
    // Compare the values that will be written, not their unrounded samples.
    const scale = lanes[lane]==="cutoff" ? 1 : 100;
    const line = combined.filter(p=>p.lane===lane).map(p=>({...p,value:Math.round(p.value*scale)/scale}));
    for (const p of pruneEdges(line)) if (!p.local) extra.push(repeatPoint(p)+(p.tag ?? mark(p)));
  }
  if (edit) return edit.parameters(extra,mark);
  const params = new Map();
  for (const p of track.parameters ?? []) {
    const key = JSON.stringify([p.id,p.param]);
    if (!params.has(key)) params.set(key,[]);
    params.get(key).push(p);
  }
  for (const list of params.values()) {
    list.sort((a,b)=>a.tick-b.tick);
    const added = [];
    const write = (p,tick)=>added.push({...p,tick});
    for (const p of list) if (p.tick>=begin) {
      const edge = isMoveEdge(lines[p.row],p);
      if (p.tick>=end) lines[p.row]="";
      write({...p,edge},p.tick+width);
    }
    for (const tick of [begin,end]) {
      const p = list.findLast(q=>q.tick<=tick) ?? track.vst?.defaults?.find(q=>
        q.id===list[0].id && q.param===list[0].param);
      if (p && (p.tick??-1)<tick) write({...p,edge:true},tick+width);
    }
    for (const p of added.sort((a,b)=>a.tick-b.tick))
      extra.push(pointText(p)+mark(p));
  }
}

// Use the actual tempo staircase, including the samples of a cut ramp.
function repeatTempo(song, slices) {
  const {plan,lines,tempoPoints} = song;
  const mixed = slices.some(([,,,owner])=>owner && owner!==song);
  if (!tempoPoints.length && !mixed) return timeline(plan);
  // Keep editable ramps unless an insertion boundary cuts one.
  const cuts = slices.flatMap(([lo,hi])=>[lo,hi]);
  const cut = mixed || tempoPoints.some((p,i)=>p.shape && cuts.some(tick=>
    (tempoPoints[i-1]?.tick ?? 0)<tick && tick<=p.tick));
  const tempos = [];
  for (const [tick,hi,shift,owner=song] of slices) {
    const points = cut ? owner.plan.tempos : owner.tempoPoints;
    const p = owner.plan.tempos.findLast(q=>q.tick<=tick) ?? {us:Math.floor(60000000/owner.plan.bpm)};
    const initial = !tick && !shift && owner===song;
    if (!initial && !points.some(q=>q.tick===tick)) tempos.push({...p,shape:undefined,tick:tick+shift});
    for (const q of points)
      if (q.tick>=tick && q.tick<hi) tempos.push({...q,shape:!initial && q.tick===tick?undefined:q.shape,tick:q.tick+shift});
  }
  for (const p of tempoPoints) lines[p.row]="";
  lines[tempoPoints[0]?.row ?? lines.length]=tempos.map(p=>"tempo_at "+p.tick+" "+p.us+(!cut && p.shape?" "+p.shape:"")+
    (p.unit && p.unit!=="1/4"?" "+p.unit:"")).join("\n");
  const initial = plan.tempos[0];
  if (!cut && initial?.tick===0 && tempos[0]?.tick!==0) tempos.unshift(initial);
  return timeline({...plan,tempos:cut ? tempos : renderTempoPoints(plan.bpm,tempos,ok=>{
    if (!ok) throw Error("テンポの変化が多すぎます。曲は変更していません");
  })});
}

function repeatMeter(song, slices) {
  const {plan,lines,meterRows,grid} = song;
  if (!meterRows.length && !slices.some(([,,,s])=>s && (s.meterRows.length ||
      s.plan.beats!==plan.beats || s.plan.denominator!==plan.denominator))) return {grid,bar:song.bar};
  const meters = [];
  for (const [tick,hi,shift,owner=song] of slices) {
    const source = owner.plan;
    const [,n,d] = source.meters.findLast(m=>m[0]<=tick) ?? [0,source.beats,source.denominator];
    // Explicit even for the same signature: a change can end a short bar.
    if (tick || shift || owner!==song) meters.push([tick+shift,n,d]);
    for (const [at,num,den] of source.meters)
      if ((at>tick || !tick && !shift && !at) && at<hi) meters.push([at+shift,num,den]);
  }
  // The conductor requires a positive tick for every subsequent meter.
  let {beats,denominator} = plan;
  if (meters[0]?.[0]===0) {
    [,beats,denominator] = meters.shift();
    const row = lines.findIndex(line=>/^\s*meter\s/.test(line));
    patch(lines,row,"meter "+beats+"/"+denominator);
  }
  for (const row of meterRows) lines[row]="";
  lines[meterRows[0] ?? lines.length]=meters.map(([tick,n,d])=>"meter_at "+tick+" "+n+"/"+d).join("\n");
  return {grid:meterGrid(beats,denominator,meters),bar:beats*3840/denominator};
}

function repeatSections(song, first, last, nextGrid, fresh) {
  const {lines,arrangement,grid} = song, count = last-first;
  const end = grid.at(last), parts = [], copies = new Map();
  const tail = arrangement.sections.find(s=>s.begin<end && end<=s.stop);
  for (const s of arrangement.sections) {
    const bars = s===tail ? last-1-s.at : s.bars;
    parts.push({name:s.name,at:s.at+(s.begin>=end?count:0),bars});
    if (s!==tail) continue;
    if (bars<s.bars) patch(lines,s.row,"section "+s.name+" "+bars+"bars");
    function add(name,at,n) {
      parts.push({name,at,bars:n});
      lines[s.row]+="\n  section "+name+" "+n+"bars";
    }
    for (const q of arrangement.sections) {
      const a=Math.max(first-1,q.at), b=Math.min(last-1,q.at+q.bars);
      if (a>=b) continue;
      const name=fresh(q.name+"_");
      copies.set(q.name,name);
      add(name,a+count,b-a);
    }
    if (bars<s.bars) add(fresh(s.name+"_"),last-1+count,s.bars-bars);
  }
  for (const m of arrangement.markers) {
    const at=grid.number(m.tick)-1;
    function marker(name,pos) {
      const s=parts.findLast(q=>q.at<=pos);
      return "marker "+name+" at "+s.name+(pos===s.at?"":" + "+(pos-s.at)+"bars");
    }
    if (at>=last-1) patch(lines,m.row,marker(m.name,at+count));
    else {
      patch(lines,m.row,marker(m.name,at));
      if (at>=first-1) lines[m.row]+="\n  "+marker(fresh(m.name+"_"),at+count);
    }
  }
  return (p,a,shift)=>{
    const tick=a+shift, bar=nextGrid.number(tick);
    const copy=shift && a<end && copies.get(p.section);
    if (copy && !p.offset && parts.find(s=>s.name===copy).at+1===bar) return copy;
    if (Number.isInteger(bar)) return "bar "+bar;
    const s=parts.find(q=>nextGrid.at(q.at+q.bars+1)>tick);
    if (!s) return null;
    const offset=tick-nextGrid.at(s.at+1);
    return s.name+" "+(offset<0?"-":"+")+" "+Math.abs(offset)+"/3840";
  };
}

function chordBars(g) {
  return g.text.includes("|") ? g.text.trim().replace(/\|\s*$/,"").split("|").map(x=>x.trim()) :
    g.text.trim().split(/\s+/);
}

function writeChords(lines,g,groups) {
  lines[g.row]="chords "+g.name+" { "+groups.join(" | ")+" | }";
  for (let i=g.row+1;i<=g.end;i++) lines[i]="";
}

function controllerDefault(kind,param) {
  return kind===1?8192:kind===0?({7:100,10:64,11:127}[param]??0):0;
}

function repeatScoreEvents(song, begin, end, stop) {
  const {lines,bar,controllerRows,plan} = song, width=end-begin;
  if (controllerRows.length) {
    const events = controllerRows.map(p=>p.event).sort((a,b)=>a[0]-b[0]);
    const result = events.filter(e=>e[0]<end);
    const key = e=>e.slice(1,4).join("/");
    const changed = new Map(events.filter(e=>begin<=e[0] && e[0]<end).map(e=>[key(e),e]));
    for (const [id,e] of changed) {
      const prev=events.findLast(q=>q[0]<=begin && key(q)===id);
      if (prev?.[0]===begin || prev?.[4]===e[4]) continue;
      const [,ch,kind,param]=e;
      const fallback=controllerDefault(kind,param);
      result.push([end,ch,kind,param,prev?.[4]??fallback]);
    }
    for (const [tick,...data] of events)
      if (tick>=begin) result.push([tick+width,...data]);
    for (const p of controllerRows) lines[p.row]="";
    lines[controllerRows[0].row]=result.map(([tick,ch,...data])=>
      ["midi_event",tick,ch+1,...data].join(" ")).join("\n");
  }
  for (const g of song.progressions) {
    const groups=chordBars(g);
    if (groups.length*bar<=begin) continue;
    if (begin%bar || end%bar) stop("コードの小節と拍子が合いません。コードの小節に合わせて選んでください");
    while (groups.length<end/bar) groups.push("N.C.");
    groups.splice(end/bar,0,...groups.slice(begin/bar,end/bar));
    writeChords(lines,g,groups);
  }
}

function repeatBacking(song,t,begin,end,extra,fresh,stop,slices) {
  const {lines,bar}=song, width=end-begin;
  if (t.manual) for (let i=t.row+1;i<t.end;i++) {
    const m=lines[i].match(/^\s*override bar (\d+) \{/);
    if (!m) continue;
    const tick=(+m[1]-1)*bar;
    if (tick<begin) continue;
    if (width%bar) stop("伴奏の小節に合わせて選んでください");
    const moved=lines[i].replace(/bar \d+/,"bar "+(+m[1]+width/bar));
    if (tick>=end) lines[i]=moved;
    else {
      extra.push(moved.trim());
      do extra.push(lines[++i]); while (!/^\s*}/.test(lines[i]));
    }
  }
  const pattern=song.patterns.find(p=>p.name===t.apply);
  if (!pattern?.steps || !t.places.some(p=>p.start<end && p.stop>begin &&
    ((p.start-begin)%bar || (p.stop-p.start)%bar || width%bar))) return;
  // A placement restarts the step cycle. Keep its phase by writing the hits.
  writeDrums(song,t,pattern,slices,bar,extra,fresh);
}

function writeDrums(song,t,pattern,slices,outputBar,extra,fresh) {
  const {lines,bar}=song;
  const hits=drumNotes(pattern,bar), notes=[];
  for (const p of t.places)
    for (let at=p.start;at<p.stop;at+=bar)
      for (const hit of hits) {
        const start=at+hit.start;
        for (const [lo,hi,shift] of slices)
          if (lo<=start && start<hi) notes.push({...hit,start:start+shift});
      }
  lines[t.applyRow]="";
  if (!notes.length) return;

  const name=fresh("beat");
  const span=notes.reduce((n,p)=>Math.max(n,p.start+1),0);
  extra.push("clip "+name+" {","  bars "+Math.ceil(span/outputBar),"  span "+span);
  for (const n of notes.sort((a,b)=>a.start-b.start)) extra.push("  "+noteText(n));
  extra.push("}","at bar 1 use "+name);
  return true;
}

// Read every slice from the same snapshot, including swaps and overlapping moves.
function moveVolume(song,before,track,copy) {
  const moves = [];
  let index = 0;
  before.places.forEach(p=>{
    if (p === before.removed) return moves.push({from:p,to:{start:0,stop:0}});
    const q = track.places[index++];
    if (q.start!==p.start) moves.push({from:p,to:q});
  });
  if (copy) moves.push({from:copy,to:track.places.at(-1),copy:true});
  if (!moves.length) return;
  const contains = (p,t)=>p.start<=t && t<p.stop;
  const cuts = new Set([0,Infinity]);
  for (const m of moves) {
    cuts.add(m.to.start).add(m.to.stop);
    if (m.copy) continue;
    cuts.add(m.from.start).add(m.from.stop);
    for (const p of before.places)
      if (p.start<m.from.stop && p.stop>m.from.start) cuts.add(p.start).add(p.stop);
  }
  const slices = [];
  for (const start of [...cuts].sort((a,b)=>a-b)) {
    const last = slices.at(-1);
    if (last) last.stop = start;
    if (start===Infinity) break;
    const incoming = moves.filter(m=>contains(m.to,start));
    if (incoming.length>1 && new Set(incoming.map(m=>m.from.start-m.to.start)).size>1)
      throw Error("移動先で二つのオートメーションが重なります。別々に移動してください");
    const vacant = moves.some(m=>!m.copy && contains(m.from,start)) &&
      !(before.removed && before.places.length===1 ? [] : track.places).some(p=>contains(p,start));
    const offset = incoming.length ? incoming[0].from.start-incoming[0].to.start : vacant ? null : 0;
    const source = incoming[0]?.copy && copy.snapshot;
    if (!last || last.offset!==offset || last.source!==source) slices.push({start,offset,source});
  }
  const add = [], remove = [];
  function merge(result) {
    add.push(...result.add);
    remove.push(...result.remove);
  }
  for (const lane of new Set([...(track.automation ?? []),...(copy?.snapshot?.automation ?? [])].map(p=>p.lane))) {
    const own = (track.automation ?? []).filter(p=>p.lane===lane);
    const fadesOnly = lane===0 && own.every(p=>fadeTag.test(song.lines[p.row]));
    if (fadesOnly && !before.removed && !copy?.snapshot) {
      const fades = arrangeFades(song,before,track,copy,null,true);
      if (fades) { merge(fades); continue; }
    }
    const points = (before.combined ?? before.automation ?? []).filter(p=>p.lane===lane);
    merge(moveLine(song,track,slices,points,own,lane,fadesOnly));
  }
  const groups = new Map();
  for (const p of [...(track.parameters ?? []),...(copy?.snapshot?.parameters ?? [])]) {
    const key = JSON.stringify([p.id,p.param]);
    if (!groups.has(key)) groups.set(key,[]);
    if (!copy?.snapshot?.parameters?.includes(p)) groups.get(key).push(p);
    else groups.get(key).sample = p;
  }
  for (const own of groups.values()) {
    const {id,param} = own[0] ?? own.sample;
    // VST points are events. Before the first event the plug-in owns the
    // value unless the instrument explicitly supplied a default.
    const initial = track.vst?.defaults?.find(p=>p.id===id && p.param===param)?.value;
    let value = initial;
    remove.push(...own);
    own.sort((a,b)=>a.tick-b.tick);
    function event(tick,next,tag=null) {
      if (tag===null && (next===value || next===undefined)) return;
      const p = {id,param,tick,value:next};
      add.push({...p,tag:tag ?? " // move-edge "+pointText(p)});
      value = next;
    }
    for (const {start,stop,offset,source} of slices) {
      if (offset===null) continue;
      if (source) {
        pasteParameter(source,id,param,start,stop,offset,initial,event);
        continue;
      }
      const lo = start+offset;
      const prior = own.findLast(p=>p.tick<lo);
      const first = own.find(p=>p.tick>=lo);
      // Don't advance an inferred restore event ahead of the first explicit change.
      const restore = prior && isMoveEdge(song.lines[prior.row],prior) &&
        initial===undefined && first?.value===prior.value && first.tick<stop+offset &&
        !own.some(p=>p.tick<lo && !isMoveEdge(song.lines[p.row],p));
      if (!restore && first?.tick!==lo) event(start,prior?.value ?? initial);
      for (const p of own) {
        if (p.tick<lo || p.tick>=stop+offset) continue;
        const line = song.lines[p.row];
        event(p.tick-offset,p.value,isMoveEdge(line,p) ? null : line.match(/\s+\/\/.*$/)?.[0] ?? "");
      }
    }
  }
  return {add,remove};
}

function pointText(p) {
  if (p.param!==undefined)
    return "vst_point "+encodeURIComponent(p.id)+" "+encodeURIComponent(p.param)+" "+p.tick+" "+Math.round(p.value*10000);
  const name = lanes[p.lane ?? 0];
  return name+" "+p.tick+" "+Math.round(p.value*(name==="cutoff"?1:100))+" "+p.curve;
}

function isMoveEdge(line,p) {
  const text = pointText(p);
  return line.trim()===text+" // move-edge "+text;
}

function moveLine(song,track,slices,points,remove,lane,edited) {
  const scale = lanes[lane]==="cutoff" ? 1 : 100;
  const byTick = new Map(remove.map(p=>[p.tick,p]));
  const clock = timeline(song.plan);
  const fraction = (a,b,t)=>(clock.seconds(t)-clock.seconds(a))/(clock.seconds(b)-clock.seconds(a));
  function sample(t) {
    const a = points.findLast(p=>p.tick<=t), b = points.find(p=>p.tick>t);
    if (!a || !b || a.tick===t) return (a ?? b).value;
    return volumeBetween(a,b,fraction(a.tick,b.tick,t));
  }
  const add = [];
  const local = new Set((track.clipPoints ?? []).filter(p=>p.lane===lane).map(p=>p.tick));
  function put(tick,value,curve,tag=null) {
    if (local.has(tick)) return;
    const p = {lane,tick,value:Math.round(value*scale)/scale,curve};
    add.push({...p,tag:tag ?? " // move-edge "+pointText(p),edge:tag===null});
  }
  for (const {start,stop,offset,source} of slices) {
    if (source) {
      const list = (source.combined ?? source.automation ?? []).filter(p=>p.lane===lane);
      if (list.length) add.push(...moveLine(source.song,track,[{start,stop,offset}],list,
        (source.automation ?? []).filter(p=>p.lane===lane),lane,false).add);
      continue;
    }
    if (!points.length) continue;
    if (offset===null) {
      // Join the two surviving neighbours. At song start extend the right value.
      if (start) put(start,sample(start-1),points.findLast(p=>p.tick<start)?.curve===1 ? 1 : 0);
      else put(0,sample(stop),1);
      if (stop-1>start && points.findLast(p=>p.tick<start)?.curve!==1) put(stop-1,sample(stop),1);
      continue;
    }
    const lo = start+offset, hi = stop-1+offset;
    const ticks = new Set(points.filter(p=>lo<=p.tick && p.tick<=hi).map(p=>p.tick));
    if (start || offset) ticks.add(lo);
    if (isFinite(hi)) ticks.add(hi);
    const ordered = [...ticks].sort((a,b)=>a-b);
    for (let i=0;i<ordered.length;i++) {
      const t = ordered[i], end = ordered[i+1];
      const a = points.findLast(p=>p.tick<=t), b = points.find(p=>p.tick>t);
      const curve = a?.curve ?? 1;
      const split = b && a && (a.tick!==t || b.tick!==end);
      const linearize = split && curve>=2 && curve<=6 && end!==undefined;
      const original = a?.tick===t && byTick.get(t);
      const tag = !edited && original && song.lines[original.row].match(fadeTag);
      const owner = tag && track.places.find(p=>p.start===+tag[2]-offset && p.stop===+tag[3]-offset);
      const edge = original && isMoveEdge(song.lines[original.row],original);
      const suffix = !original || edge ? null : owner ? " // fade-"+tag[1]+" "+owner.start+" "+owner.stop+" "+tag[4] :
        original && !tag && !edited ? song.lines[original.row].match(/\s+\/\/.*$/)?.[0] ?? "" : "";
      put(t-offset,sample(t),linearize ? 0 : t===hi && !original ? 1 : curve,suffix);
      // A cropped easing curve no longer has its original endpoints. Approximate
      // only those pieces, below the resolution of this lane.
      if (linearize) {
        function refine(l,r) {
          if (r-l<2) return;
          const mid = Math.floor((l+r)/2);
          if ([.25,.5,.75].every(u=>{
            const x = l+(r-l)*u;
            return Math.abs(sample(x)-sample(l)-(sample(r)-sample(l))*fraction(l,r,x))<.1/scale;
          })) return;
          refine(l,mid);
          put(mid-offset,sample(mid),0);
          refine(mid,r);
        }
        refine(t,end);
      }
    }
  }
  const neighbours = (track.clipPoints ?? []).filter(p=>p.lane===lane);
  return {add:pruneEdges([...add,...neighbours]).filter(p=>!local.has(p.tick)),remove};
}

// Only discard generated points. Include clip-local neighbours in the test.
function pruneEdges(points) {
  const kept = [];
  for (const p of [...points].sort((a,b)=>a.tick-b.tick)) {
    while (kept.at(-1)?.edge) {
      const a = kept.at(-2), b = kept.at(-1);
      const flat = (!a || a.value===b.value) && b.value===p.value;
      const held = a?.curve===1 && a.value===b.value && b.curve===1;
      if (!flat && !held) break;
      kept.pop();
    }
    kept.push(p);
  }
  while (kept.length>1 && kept.at(-1).edge && kept.at(-1).value===kept.at(-2).value) kept.pop();
  return kept;
}

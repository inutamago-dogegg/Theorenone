// Read every slice from the same snapshot, including swaps and overlapping moves.
function moveVolume(song,before,track,copy) {
  const remove = (track.automation ?? []).filter(p=>p.lane===0);
  const moves = [];
  before.places.forEach((p,i)=>{
    const q = track.places[i];
    if (q.start!==p.start) moves.push({from:p,to:q});
  });
  if (copy) moves.push({from:copy,to:track.places.at(-1),copy:true});
  if (!moves.length || !remove.length) return;
  let edited = false;
  if (remove.every(p=>fadeTag.test(song.lines[p.row]))) {
    const fades = arrangeFades(song,before,track,copy,null,true);
    if (fades) return fades;
    edited = true;
  }
  const points = (before.combined ?? before.automation).filter(p=>p.lane===0);
  const byTick = new Map(remove.map(p=>[p.tick,p]));
  const clock = timeline(song.plan);
  const fraction = (a,b,t)=>(clock.seconds(t)-clock.seconds(a))/(clock.seconds(b)-clock.seconds(a));
  function sample(t) {
    const a = points.findLast(p=>p.tick<=t), b = points.find(p=>p.tick>t);
    if (!a || !b || a.tick===t) return (a ?? b).value;
    return volumeBetween(a,b,fraction(a.tick,b.tick,t));
  }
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
      throw Error("移動先で二つの音量の線が重なります。別々に移動してください");
    const vacant = moves.some(m=>!m.copy && contains(m.from,start)) &&
      !track.places.some(p=>contains(p,start));
    const offset = incoming.length ? incoming[0].from.start-incoming[0].to.start : vacant ? null : 0;
    if (!last || last.offset!==offset) slices.push({start,offset});
  }
  const add = [];
  const local = new Set((track.clipPoints ?? []).filter(p=>p.lane===0).map(p=>p.tick));
  function put(tick,value,curve,tag="") {
    if (!local.has(tick)) add.push({tick,value,curve,tag});
  }
  for (const {start,stop,offset} of slices) {
    if (offset===null) {
      // Join the two surviving neighbours. At song start extend the right value.
      if (start) put(start,sample(start-1),0);
      else put(0,sample(stop),1);
      if (stop-1>start) put(stop-1,sample(stop),1);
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
      const suffix = owner ? " // fade-"+tag[1]+" "+owner.start+" "+owner.stop+" "+tag[4] :
        original && !tag && !edited ? song.lines[original.row].match(/\s+\/\/.*$/)?.[0] : "";
      put(t-offset,sample(t),t===hi ? 1 : linearize ? 0 : curve,suffix);
      // A cropped easing curve no longer has its original endpoints. Approximate
      // only those pieces, below the score's one-percent resolution.
      if (linearize) {
        function refine(l,r) {
          if (r-l<2) return;
          const mid = Math.floor((l+r)/2);
          if ([.25,.5,.75].every(u=>{
            const x = l+(r-l)*u;
            return Math.abs(sample(x)-sample(l)-(sample(r)-sample(l))*fraction(l,r,x))<.001;
          })) return;
          refine(l,mid);
          put(mid-offset,sample(mid),0);
          refine(mid,r);
        }
        refine(t,end);
      }
    }
  }
  return {add,remove};
}

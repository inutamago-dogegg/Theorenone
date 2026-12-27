// Compare from the saved take to the current song. Bar endpoints are inclusive.
function songChanges(previous, current) {
  const fail = text => ({text, changes:[]});
  let a, b;
  try { a = typeof previous === "string" ? parse(previous) : previous; }
  catch { return fail("前の形を読み取れません"); }
  try { b = previous === current ? a : typeof current === "string" ? parse(current) : current; }
  catch { return fail("今の曲を読み取れません"); }
  try { return compareSongs(a,b); }
  catch { return fail("曲の情報が足りず比べられません"); }
}

function compareSongs(a,b) {
  const groups = [];
  const key = value => JSON.stringify(value,(k,v)=>/^(row|.*Row)$/.test(k)?undefined:v);
  const clean = s => s.replace(/[\r\n]+/g," ");
  const label = t => clean(typeof trackLabel==="function" ? trackLabel(t) :
    t.meta?.display_name || (/^Track_\d+$/.test(t.name) ?
      (t.vst?.plugin ?? voiceLabel(t.voice))+" "+Number(t.name.slice(6)) : t.name));
  const bars = s => Math.ceil(s.grid.number(s.plan.end))-1;
  const names = s => [...(s.arrangement.barNames??[])].sort((x,y)=>x.first-y.first);
  const oldNames = names(a), newNames = names(b);
  const range = (first,last) => first===last ? String(first) : first+"〜"+last;
  function add(kind,track=null,first=null,last=null,text=track?track+" の"+kind:kind) {
    groups.push({size:0,text,items:[{kind,track,first,last}]});
  }
  function check(kind,x,y,track) {
    if (key(x)!==key(y)) add(kind,track);
  }
  const meter = p => [p.beats,p.denominator,p.meters];
  const meterChanged = key(meter(a.plan))!==key(meter(b.plan));
  const tempo = p => [p.bpm,p.tempos];
  check("テンポ",tempo(a.plan),tempo(b.plan));
  if (meterChanged) add("拍子");
  const chords = s => s.progressions.map(g=>chordBars(g).map(x=>x.replace(/\s+/g," "))).sort();
  check("コード進行",chords(a),chords(b));
  const nameIndex=groups.length;
  check("全体の音量",a.plan.song_volume??100,b.plan.song_volume??100);
  check("全体のエフェクト",[a.plan.outputFx,[...a.buses].sort()],[b.plan.outputFx,[...b.buses].sort()]);
  check("調律",a.tuning,b.tuning);
  check("MIDIの操作",a.plan.controls,b.plan.controls);

  // Use the score before mute/solo filtering and millisecond offsets.
  function part(s,t,i) {
    const channel = s.plan.channels.find(c=>c.track===i);
    const points = channel?.automation??[];
    const settings = {
      音色:[t.voice,t.vst,t.zones,t.parameters,t.keyswitch],
      音量:t.gain, 左右:t.pan, ミュート:t.mute, ソロ:t.solo,
      エフェクト:[t.fx,t.tone,t.inserts,t.route,t.aux,t.receives,t.returns,
        channel?.modulators,points.filter(p=>p.lane!==0)],
      音量の線:points.filter(p=>p.lane===0)
    };
    const events = new Map(), ticks = [];
    let crosses = false;
    function put(start,data,len) {
      const n = Math.floor(s.grid.number(start));
      if (!events.has(n)) events.set(n,[]);
      events.get(n).push(JSON.stringify([start-s.grid.at(n),data]));
      if (meterChanged) ticks.push(JSON.stringify([start,data]));
      if (start+len>s.grid.at(n+1)) crosses=true;
    }
    for (const n of t.performance??[])
      put(n.start,[n.pitch,n.len,n.vel,n.offsetMs??0,n.cents??0,n.articulation,n.played??0],n.len);
    for (const p of t.places) if (p.tight!=null || p.bounce || p.scatter || p.feelMap || p.roll!=null || p.division)
      put(p.start,["feel",p.tight,p.bounce,p.division,p.scatter,p.roll,p.borrow,p.feelMap],0);
    for (const {start,row,...audio} of t.regions??[]) put(start,audio,0);
    for (const [n,list] of events) events.set(n,JSON.stringify(list.sort()));
    return {t,settings,events,ticks:ticks.sort(),crosses};
  }
  const parts = s => s.tracks.map((t,i)=>part(s,t,i));
  const left=parts(a), right=parts(b);
  const byName = new Map(right.map(p=>[p.t.name,p]));
  const candidates = matchParts(a,b);
  const pairs = left.map((p,i)=>{
    const exact = byName.get(p.t.name);
    if (exact) return exact;
    // Slot alone cannot distinguish a rename from replacing an instrument.
    const q=right[i];
    if (!q || candidates[i]!==q.t || left.length!==right.length ||
        !sameEvents(p,q) || (!p.events.size && key(p.settings)!==key(q.settings))) return null;
    const unique = list => list.filter(r=>sameEvents(p,r)).length===1;
    return unique(left)&&unique(right) ? q : null;
  });
  function sameEvents(p,q) {
    return p.events.size===q.events.size && [...p.events].every(([n,v])=>q.events.get(n)===v);
  }
  const all = [...right,...left.filter((p,i)=>!pairs[i])];
  const labels = all.map(p=>label(p.t));
  function display(p) {
    const name=label(p.t);
    return labels.indexOf(name)===labels.lastIndexOf(name)?name:name+"（"+p.t.name+"）";
  }
  const notes=[];
  left.forEach((p,i)=>{
    const q=pairs[i];
    if (!q) return add("削除",display(p),null,null,display(p)+" を削除");
    const track=display(q);
    for (const k of Object.keys(p.settings)) check(k,p.settings[k],q.settings[k],track);
    if (meterChanged && key(p.ticks)===key(q.ticks)) return;
    const diff=[...new Set([...p.events.keys(),...q.events.keys()])]
      .filter(n=>p.events.get(n)!==q.events.get(n)).sort((x,y)=>x-y);
    if (!diff.length) return;
    const items=[];
    for (const n of diff) {
      if (items.at(-1)?.last===n-1) items.at(-1).last=n;
      else items.push({kind:"音",track,first:n,last:n});
    }
    notes.push({size:diff.length,items});
  });
  for (const q of right) if (!pairs.includes(q)) add("追加",display(q),null,null,display(q)+" を追加");

  const before=bars(a), after=bars(b);
  const simple = !meterChanged && left.length===right.length && pairs.every(Boolean) &&
    ![...left,...right].some(p=>p.crosses || p.t.regions?.length || p.t.combined?.length ||
      p.t.automation?.length || p.t.parameters?.length) &&
    [a,b].every(s=>!s.plan.meters.length && !s.plan.tempos.length &&
      !s.plan.controls?.length && !s.progressions.length && s.plan.end===s.grid.at(bars(s)+1));
  const edit = simple && (before!==after || (notes.length && notes.every(g=>g.size>=2))) &&
    songBarEdit(left,pairs,before,after,oldNames,newNames);
  if (edit) {
    notes.length=0;
    groups.unshift({size:Infinity,text:edit.text,items:[edit.item]});
  }
  if (edit ? edit.namesChanged : key(oldNames)!==key(newNames)) {
    add("小節の名前");
    groups.splice(edit?1:nameIndex,0,groups.pop());
  }
  if (!edit && (before!==after || (a.plan.end!==b.plan.end && !groups.some(g=>g.text==="テンポ"))) && !meterChanged && !(groups.some(g=>g.text==="テンポ") && all.some(p=>p.t.regions?.length)))
    add("曲の長さ");
  const together=notes.length>1 && notes.length===left.length && notes.length===right.length &&
    notes.every(g=>g.items.length===notes[0].items.length && g.items.every(({first,last},i)=>
      first===notes[0].items[i].first && last===notes[0].items[i].last));
  for (const g of together?[notes[0]]:notes) {
    const {first,last,track}=g.items[0];
    const name=oldNames.find(n=>n.first===first && n.last===last+1)?.name;
    const named=g.items.length===1 && name && newNames.some(n=>n.first===first && n.last===last+1 && n.name===name);
    const largest=[...g.items].sort((x,y)=>(y.last-y.first)-(x.last-x.first)).slice(0,3);
    const where=largest.sort((x,y)=>x.first-y.first).map(r=>range(r.first,r.last)).join("、")+(g.items.length===1 && first===last?"小節目":"小節")+
      (g.items.length>3?"、ほか"+(g.items.length-3)+"か所":"");
    g.text=(together?"全パート":track)+" "+where+(named?"（"+clean(name)+"）":"");
    if (together) g.items=notes.flatMap(n=>n.items);
    groups.push(g);
  }
  // Stable sort keeps score order for equal areas, then settings in fixed order.
  groups.sort((x,y)=>y.size-x.size);
  const changes=groups.flatMap(g=>g.items);
  const text=groups.slice(0,3).map(g=>g.text).join("、")+(groups.length>3?"、ほか"+(groups.length-3)+"件":"");
  return {text:text || (a.lines.join("\n")===b.lines.join("\n")?"今と同じ":"音は同じ"),changes};
}

function songBarEdit(left,right,before,after,oldNames,newNames) {
  function sequence(parts,count) {
    const rows=Array.from({length:count},()=>[]);
    parts.forEach((p,i)=>{for (const [n,v] of p.events) rows[n-1].push([i,v]);});
    return rows.map(row=>JSON.stringify(row));
  }
  const x=sequence(left,before), y=sequence(right,after);
  let lo=0, tail=0;
  while (lo<Math.min(before,after) && x[lo]===y[lo]) lo++;
  while (tail<Math.min(before,after) && x[before-tail-1]===y[after-tail-1]) tail++;
  const exact = (names,first,last) => names.find(n=>n.first===first && n.last===last+1)?.name;
  function result(kind,first,last,to) {
    const adding=kind==="追加", repeat=kind==="もう一回";
    const size=last-first+1;
    let namesChanged=false;
    if (oldNames.length || newNames.length) {
      // Replay only the editor's name mapping, never write to either score.
      let parts=[{from:1,size:Infinity}];
      const fragment=takeBars(parts,first,last+1);
      if (!adding && !repeat) parts=removeBars(parts,first,last+1);
      if (adding) parts=insertBars(parts,first,[{from:1,size,empty:true}]);
      else if (repeat || to) parts=insertBars(parts,to??last+1,fragment);
      let at=1;
      for (const part of parts) { part.at=at; at+=part.size; }
      const lines=[];
      rewriteBarNames({lines,arrangement:{barNames:oldNames}},parts);
      // New material may bring its own names. Compare the surviving bars.
      const kept=newNames.filter(n=>!adding || n.first<first || n.last>last+1);
      namesChanged=(lines[oldNames[0]?.row??0]??"")!==barNameLines(kept).join("\n");
    }
    const names=adding?newNames:oldNames;
    const name=exact(names,first,last);
    const unique=name && names.filter(n=>n.name===name).length===1;
    const span=unique && !repeat ? name.replace(/[\r\n]+/g," ") :
      first===last?first+"小節目":first+"〜"+last+"小節";
    return {text:span+"を"+(to===1?"曲の頭へ":to?to+"小節目へ":"")+kind,
      item:{kind,track:null,first,last,...(to?{to}:{})},namesChanged};
  }
  if (before!==after) {
    const size=Math.abs(before-after), overlap=lo+tail-Math.min(before,after);
    // The possible insertions span exactly one copy of the repeated phrase.
    if (after>before && overlap===size && x.slice(lo-size,lo).some(row=>row!=="[]"))
      return result("もう一回",lo-size+1,lo);
    if (overlap!==0) return;
    return result(before<after?"追加":"削除",lo+1,lo+size);
  }
  const end=before-tail;
  if (lo>=end) return;
  // Equal notes at the edges can hide part of a move. A unique name gives
  // candidate boundaries, but every bar still has to match the permutation.
  const namedMoves=[];
  for (const n of oldNames) {
    const dest=newNames.find(m=>m.name===n.name);
    if (!dest || dest.first===n.first || dest.last-dest.first!==n.last-n.first ||
        n.last>before+1 || dest.last>after+1 ||
        oldNames.some(m=>m!==n && m.name===n.name) ||
        newNames.some(m=>m!==dest && m.name===n.name)) continue;
    const start=Math.min(n.first,dest.first)-1, stop=Math.max(n.last,dest.last)-1;
    if (start>lo || stop<end || (start===lo && stop===end)) continue;
    const shift=dest.first<n.first ? n.first-dest.first : n.last-n.first;
    let i=start;
    while (i<stop && y[i]===x[start+(i-start+shift)%(stop-start)]) i++;
    if (i===stop) namedMoves.push({n,dest,start,stop,shift});
  }
  if (namedMoves.length) {
    const move=namedMoves.sort((a,b)=>a.n.last-a.n.first-(b.n.last-b.n.first) ||
      a.dest.first-b.dest.first)[0];
    if (namedMoves.every(m=>m.start===move.start && m.stop===move.stop && m.shift===move.shift))
      return result("移動",move.n.first,move.n.last-1,move.dest.first);
  }
  // A single block move rotates exactly the differing interval.
  const ids=new Map();
  const encode=row=>{if (!ids.has(row)) ids.set(row,ids.size); return ids.get(row);};
  if (x.indexOf(y[lo],lo+1)<0) return;
  const old=x.slice(lo,end).map(encode), next=y.slice(lo,end).map(encode);
  const doubled=","+old.concat(old).join(",")+",", target=","+next.join(",")+",";
  const pos=doubled.indexOf(target);
  if (pos<1 || doubled.lastIndexOf(target)!==pos) return;
  const split=lo+doubled.slice(0,pos).split(",").length-1;
  const front=exact(oldNames,lo+1,split), back=exact(oldNames,split+1,end);
  const moveBack=!!front!==!!back ? !!back : end-split<=split-lo;
  return moveBack ? result("移動",split+1,end,lo+1) :
    result("移動",lo+1,split,lo+1+end-split);
}

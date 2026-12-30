const assert=require("node:assert/strict");
const read=f=>require("node:fs").readFileSync("src/"+f+".js","utf8");
const studio=read("studio");
const {R,C,blank,parse,meterGrid}=Function(["feel-model","language","pattern","functions","model",
  "volume-move","volume-line","bar-names","repeat-notes","repeat-changes","repeat-model","range-model",
  "restore-bars","song-changes","clip-edit","chord-rhythm","chord-model"].map(read).join("\n")+
  "\n"+studio.slice(studio.indexOf("const placeDefaults"),studio.indexOf("function transformPanel"))+
  "\nlet model; return {R:ChordRhythm,C:ChordModel,blank,parse,meterGrid}")();
const grid=meterGrid(4,4,[]), triad=[60,64,67];
const notes=(id,end=3840,g=grid,start=0)=>R.notes(start,end,triad,g,id);
const starts=ns=>[...new Set(ns.map(n=>n.start))];
const four=notes("eighth",15360);
assert.equal(four.length,96);
assert.equal(starts(four).length,32);
assert.deepEqual(starts(notes("off")),[480,1440,2400,3360]);
assert.ok(notes("off").every(n=>n.len===480));
assert.deepEqual(R.notes(0,1920,[67,60,64],grid,"up").map(n=>n.pitch),[60,64,67,60]);
for (const [n,d] of [[3,4],[6,8]]) {
  const g=meterGrid(n,d,[]);
  assert.deepEqual(starts(notes("quarter",g.at(2),g)),[0,960,1920]);
  assert.equal(notes("eighth",g.at(2),g).length,18);
}
// 小節の頭が一番強く、拍の間が一番弱い。前の版の、同じ強さで並べた刻みも同じ刻みと読む。
const strength=id=>parse(C.write(C.open(blank,parse(blank),{ti:0,pi:0,a:0,b:3840}),
  {root:0,kind:"",replace:false,rhythm:id},blank)).plan.notes.filter(n=>n.pitch===60).map(n=>n.vel);
assert.deepEqual(strength("quarter"),[88,76,82,76]);
assert.deepEqual(strength("eighth"),[88,70,76,70,82,70,76,70]);
assert.deepEqual(strength("off"),[88,76,82,76]);
const flat=R.analyze(notes("eighth").map(n=>({...n,vel:88})),grid);
assert.equal(flat.current,"eighth");
assert.ok(flat.apply("hold").every(n=>n.vel===88));
const change=meterGrid(4,4,[[3840,3,8],[5280,6,8]]);
assert.deepEqual(starts(notes("quarter",6300,change,3800)),[3800,3840,4800,5280,6240]);
assert.equal(notes("quarter",6300,change,3800).at(-1).len,60);
assert.deepEqual(notes("off",480),notes("hold",480));
const range={ti:0,pi:0,a:0,b:3840};
const pick={root:0,kind:"",replace:false,rhythm:"hold"};
const session=C.open(blank,parse(blank),range);
const held=C.write(session,pick,blank);
assert.equal(held,blank.replace("bars 4",`bars 4
    at 0/3840 C4:3840/3840(vel=88)
    at 0/3840 E4:3840/3840(vel=88)
    at 0/3840 G4:3840/3840(vel=88)`));
const select=(text,ids=[0,1,2])=>C.selection(text,parse(text),0,0,ids);
const base=select(held);
const sound=plan=>plan.notes.map(({start,len,pitch,vel})=>({start,len,pitch,vel}));
for (const rhythm of Object.keys(R.patterns)) {
  const p={...pick,rhythm};
  const preview=C.preview(session,p), written=parse(C.write(session,p,blank));
  assert.deepEqual(sound(preview.plan),sound(written.plan));
  assert.deepEqual(sound({notes:preview.ghost}),sound(written.plan));
  assert.deepEqual(sound(parse(base.apply(rhythm).source).plan),sound(written.plan));
  const saved=base.apply(rhythm);
  const reopened=select(saved.source,saved.indices);
  assert.equal(reopened.current,rhythm);
  assert.deepEqual(sound(parse(reopened.apply("hold").source).plan),sound(parse(held).plan));
  assert.deepEqual(sound(parse(reopened.apply("quarter").source).plan),sound(parse(base.apply("quarter").source).plan));
}
// 6/8は、三つずつのまとまりの頭が強い。3/4は同じ長さでも四分音符で数える。前の版の強弱も同じ刻みと読む。
{
  const six=meterGrid(6,8,[]), three=meterGrid(3,4,[]);
  const soft=(g,id)=>R.notes(0,2880,[60],g,id).map(n=>[n.start,n.soft]);
  assert.deepEqual(soft(six,"eighth"),[[0,0],[480,16],[960,16],[1440,6],[1920,16],[2400,16]]);
  assert.deepEqual(soft(three,"eighth").map(n=>n[1]),[0,18,12,18,6,18]);
  assert.deepEqual(starts(R.notes(0,2880,triad,six,"chop")),[0,960,1440,2400]);
  for (const id of ["eighth","chop","push","up"]) for (const even of [false,true]) for (const end of [1440,2880]) {
    // 三音を一度ずつしか鳴らさない長さは、元の強さの差と刻みの強弱を見分けられない。
    if (id==="up" && even && end===1440) continue;
    const made=R.notes(0,end,triad,six,id,even).map(({soft=0,...n})=>({...n,vel:88-soft}));
    const read=R.analyze(made,six);
    const back=read.apply("hold");
    if (id!=="push" || end>1440) assert.equal(read.current,id,[id,even,end].join());
    assert.deepEqual(back.map(n=>[n.start,n.len,n.vel]),triad.map(()=>[0,end,88]),[id,even,end].join());
  }
}
// 小節の途中で替わる和音も替わり目で鳴り、伸ばした形へ元の長さで戻せる。三拍子でも小節の外へ出ない。
assert.deepEqual(starts(notes("push")),[0,1440,2880]);
assert.deepEqual(starts(notes("chop")),[0,720,1440,2400,2880]);
for (const id of ["push","chop"]) {
  for (const [a,b] of [[0,1920],[0,7680],[960,3840]]) {
    const made=R.notes(a,b,triad,grid,id);
    assert.equal(Math.min(...starts(made)),a);
    assert.ok(made.every(n=>n.start+n.len<=b));
    const back=R.analyze(made.map(n=>({...n,vel:88-n.soft})),grid);
    assert.equal(back.current,id);
    const held=back.apply("hold");
    assert.equal(Math.min(...starts(held)),a);
    assert.equal(Math.max(...held.map(n=>n.start+n.len)),b);
    assert.ok(held.every(n=>n.vel===88));
  }
  const three=meterGrid(3,4,[]);
  assert.ok(notes(id,2880,three).every(n=>n.start+n.len<=2880));
}
assert.equal(base.apply("eighth").indices.length,24);
assert.equal(base.apply("quarter").indices.length,12);
assert.equal(base.apply("hold").source,held);
for (const option of ["transpose=1","reverse=1","invert=60","scale=80"])
  assert.throws(()=>select(held.replace("use part1","use part1 "+option)),{code:"LOCKED"});
const tiny=held.replaceAll("3840/3840","240/3840");
assert.deepEqual(sound(parse(select(tiny).apply("off").source).plan),sound(parse(tiny).plan));
const uneven=tiny.replaceAll("at 0/3840","at 240/3840").replace("G4:240/","G4:480/");
assert.deepEqual(sound(parse(select(uneven).apply("up").source).plan),sound(parse(uneven).plan));
const line="    at 0/1 D4:1/2 // keep";
const original=held.replace("bars 4","bars 4\n"+line).replace("C4:3840/3840(vel=88)",
  "C4:1200/3840(vel=65,+11c,offset=3ms,played=4) // comment");
for (const shared of [false,true]) {
  const text=shared?original.replace("use part1","use part1\n  at bar 5 use part1"):original;
  const edit=select(text,[1,2,3]), result=edit.apply("quarter");
  assert.ok(result.source.includes(line) && result.source.includes("// comment"));
  const places=parse(result.source).tracks[0].places;
  const picked=result.indices.map(i=>places[0].clip.notes[i]);
  const low=picked.filter(n=>n.pitch===60);
  assert.deepEqual(low.map(n=>n.len),[960,240]);
  assert.deepEqual(low.map(n=>n.vel),[65,53]);
  assert.ok(low.every(n=>n.cents===11 && n.offsetMs===3 && !n.played));
  assert.ok(picked.every(n=>n.pitch!==62));
  if (shared) {
    assert.equal(edit.notice,"このクリップだけ変わります");
    assert.deepEqual(places[1].clip.notes,parse(text).tracks[0].places[1].clip.notes);
  }
}
const many=held.replace("bars 4","bars 4\n    at 1/1 D4:1/4\n    at 2/1 E4:1/2\n    at 3/1 F4:1/1");
const arp=parse(select(many,[0,1,2,3,4,5]).apply("up").source);
assert.equal(arp.plan.notes.length,8+2+4+8);
for (const id of Object.keys(R.patterns)) {
  let text=blank;
  for (const [i,root] of [0,0,5,7].entries()) {
    const s=C.open(text,parse(text),{...range,a:i*3840,b:(i+1)*3840});
    text=C.write(s,{...pick,root,rhythm:id},text);
  }
  const song=parse(text), indices=song.tracks[0].places[0].clip.notes.map((_,i)=>i);
  const all=select(text,indices);
  assert.equal(all.current,id);
  const restored=parse(all.apply("hold").source).plan.notes;
  assert.deepEqual(starts(restored),[0,3840,7680,11520]);
  assert.equal(restored.length,12);
  assert.ok(restored.every(n=>n.len===3840));
  for (const at of starts(restored))
    assert.deepEqual(restored.filter(n=>n.start===at).map(n=>n.pitch),
      [...new Set(song.plan.notes.filter(n=>n.start>=at && n.start<at+3840).map(n=>n.pitch))]);
}
const edited=notes("quarter").map(n=>({...n,vel:75}));
edited[4].pitch++;
const manual=R.analyze(edited,grid);
assert.equal(manual.current,null);
const joined=manual.apply("hold");
assert.equal(joined.find(n=>n.pitch===60).len,3840);
for (const n of edited) assert.ok(joined.some(p=>p.pitch===n.pitch && p.start<=n.start && p.start+p.len>=n.start+n.len));
const shared=held.replace("use part1","use part1 // local\n  at bar 5 use part1");
const changeRange=(text,id,r=range)=>C.existing(C.open(text,parse(text),r)).apply(id).source;
const local=changeRange(changeRange(shared,"up"),"eighth");
assert.match(local,/override=.*\/\/ local/);
assert.equal(parse(local).tracks[0].places[0].clip.notes.length,24);
assert.deepEqual(sound(parse(changeRange(local,"hold")).plan),sound(parse(shared).plan));
const middle=changeRange(held,"eighth",{...range,a:960,b:2880});
assert.deepEqual(starts(parse(middle).plan.notes).sort((a,b)=>a-b),[0,960,1440,1920,2400,2880]);
const bounded=changeRange(held,"quarter",{...range,a:480,b:2400});
assert.deepEqual(parse(bounded).plan.notes.filter(n=>n.pitch===60).map(n=>[n.start,n.len]).sort((a,b)=>a[0]-b[0]),
  [[0,480],[480,480],[960,960],[1920,480],[2400,1440]]);
for (const rhythm of Object.keys(R.patterns)) {
  const s=C.open(shared,parse(shared),{...range,a:320,b:2240});
  const replacement={...pick,rhythm,replace:true};
  const preview=C.preview(s,replacement), actual=parse(C.write(s,replacement,shared));
  assert.deepEqual(sound(preview.plan),sound(actual.plan));
  assert.deepEqual(sound({notes:preview.ghost}),sound(actual.plan).filter(n=>n.start>=320 && n.start<2240));
}
const sequence=blank.replace("bars 4","bars 4\n    at 0/1 C4:1/4 E4:1/4 G4:1/4 // keep");
const changed=select(sequence,[0,1]).apply("eighth").source;
assert.ok(changed.includes("// keep"));
assert.deepEqual(sound(parse(changed).plan).find(n=>n.pitch===67),sound(parse(sequence).plan)[2]);
for (const id of ["quarter","eighth","off","up"]) {
  const result=notes(id,3840,grid,320);
  assert.equal(result[0].start,320);
  assert.equal(result[0].len,id==="quarter"?640:160);
}
let seed=17;
const random=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n);
for (let i=0;i<300;i++) {
  const start=random(9000),end=start+1+random(5000);
  for (const id of Object.keys(R.patterns)) {
    const result=notes(id,end,change,start);
    assert.ok(result.length);
    for (const n of result)
      assert.ok(n.start>=start && n.len>0 && n.start+n.len<=end &&
        n.start+n.len<=change.at(change.position(n.start).bar+1));
  }
}
console.log("chord-rhythm OK");

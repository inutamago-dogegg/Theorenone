const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const read = f => fs.readFileSync(path.join(__dirname,"../src",f+".js"),"utf8");
const files = ["feel-model","language","pattern","functions","model","volume-move","volume-line","bar-names","repeat-notes","repeat-changes","repeat-model","range-model","restore-bars","song-changes","clip-edit","assistant","control"];
const studio=read("studio");
let expanded=0, parses=0;
const code = files.map(read).join("\n")
  .replace("yield adjusted;","count(); yield adjusted;")
  .replace("function parse(source) {","function parse(source) {parsed();")+
  "\n"+studio.slice(studio.indexOf("const placeDefaults"),studio.indexOf("function transformPanel"));
const {parse,blank,noteText,FeelModel:F,clipProposal,rangeEditor,repeatBars,restoreBars,
  songChanges,checkTrack,compileChanges,overrideText,placedNotes,timeline} =
  Function("count","parsed",code+"\nlet model; return {parse,blank,noteText,FeelModel,clipProposal,rangeEditor,repeatBars,restoreBars,songChanges,checkTrack,compileChanges,overrideText,placedNotes,timeline}")(
    ()=>expanded++,()=>parses++);
const old = "tempo_at 3840 1000000\n"+blank.replace("Piano","Keys").replace("bars 4","bars 2\n    at 0/1 C4:1/4\n    at 7/8 D4:1/4(vel=90,offset=280ms)")
  .replace("use part1","use part1\n  at bar 3 use part1 transpose=1 reverse=1 invert=60 scale=80 velocity=110 quantize=240 groove=0,20 blend=60 swing=61 timing=4 strength=3 duration=5 seed=8\n  at tail use part1 fill=trim")+
  "\narrangement {\n section intro 4bars\n section tail 1bars\n}";
const baseline = parse(old);
const snapshot = JSON.parse(JSON.stringify([baseline.plan,baseline.tracks[0].clips[0].notes.map(noteText)]));
assert.deepEqual(snapshot,require("./feel-012.json"));

const r={ti:0,pi:0}, other={ti:0,pi:1};
const first=song=>song.tracks[0].places[0];
const open=source=>F.open(source,[r]);
const simple=blank.replace("bars 4","bars 1\n    at 480/3840 C4:1/8(vel=90,played=-48)");
const set=(keys,src=simple)=>src.replace("use part1","use part1 "+keys);
const legacy=set("scale=100  swing=62 timing=3 strength=5 duration=10 seed=8  // hi");
assert.equal(F.write(open(legacy),{}),legacy);
assert.equal(F.write(open(legacy),{bounce:40,scatter:60}),set("scale=100 duration=10 seed=8 bounce=40 scatter=60  // hi"));
assert.deepEqual(F.preview(open(legacy),{scatter:45}).plan,parse(F.write(open(legacy),{scatter:45})).plan);
assert.equal(F.write(open(old),{}),old);
assert.deepEqual(parse(simple).plan,parse(simple.replace(",played=-48","")).plan);
assert.deepEqual(parse(simple).plan,parse(simple.replace("-48","0")).plan);
assert.equal(noteText(first(parse(simple)).clip.notes[0]),"at 480/3840 C4:480/3840(vel=90,played=-48)");
assert.equal(F.read(open(simple),r).hasPlayed,true);
assert.equal(F.capture(open(simple),0,0).feelMap[2],-48);
const pair=set("\n  at bar 2 use part1");
const shared=F.open(pair,[r,r,other]);
assert.equal(shared.refs.length,2);
assert.deepEqual(parse(F.write(open(pair),{tight:0})).plan.notes.map(n=>n.start),[432,4320]);
const take={borrow:"Kit/hat",feelMap:[0,-12,0,18]};
const borrowed=F.write(shared,{take});
assert.match(borrowed,/borrow=Kit%2Fhat feelMap=0,-12,0,18/);
assert.deepEqual(F.read(open(borrowed),r).values.take,take);
assert.equal(F.read(open(F.write(open(borrowed),{take:null})),r).values.take,null);
assert.deepEqual(F.boxes(parse(old.replace("7/8 D4","7/4 D4")),{ti:0,pi:2})[1],{start:6720,len:960,muted:true});
const timed=set("tight=0").replace("480/","0/").replace("played=","offset=30ms,played=");
assert.equal(parse(timed).plan.notes[0].start,10);
assert.deepEqual(F.preview(open(timed),{}).plan,parse(timed).plan);
const looped=simple.replace("at bar 1 use part1","at verse use part1 fill=loop tight=0")
  .replace("480/","0/")+"\narrangement {\n section verse 2bars\n}";
assert.deepEqual(parse(looped).plan.notes.map(n=>n.start),[7632,3792]);
assert.throws(()=>open(looped),e=>e.code==="LOCKED");
const quiet=simple.replace("80 0 0 0","80 0 1 0").replace("480/","3830/").replace("-48","200");
assert.deepEqual(F.preview(open(quiet),{tight:0}).plan,parse(set("tight=0",quiet)).plan);
const oldEffects=set("groove=-7 blend=65 swing=55 timing=20 strength=22 seed=7 duration=13 quantize=120");
const clear={clearLegacy:["jitter","swing","groove","quantize"]};
assert.deepEqual(F.read(open(F.write(open(oldEffects),clear)),r).legacy,{});
assert.deepEqual(F.preview(open(oldEffects),clear).plan,parse(simple).plan);
for (const source of [simple,oldEffects,timed,legacy,borrowed]) {
  const session=open(source);
  for (const patch of [{tight:25},{bounce:99},{scatter:100,roll:4294967295},{take},{take:null},clear]) {
    const next=parse(F.write(session,patch)), heard=F.preview(session,patch);
    assert.deepEqual(heard.plan,next.plan);
    assert.deepEqual(heard.boxes.get("0/0"),F.boxes(next,r));
  }
}
const p=first(parse(simple));
const ov=overrideText([],null,[p.clip.notes[0]],p);
assert.match(ov,/:90:0:0:-48/);
assert.equal(first(parse(simple.replace("at bar 1 use part1",ov))).clip.notes[1].played,-48);
for (const bad of ["bounce=101","roll=4294967296","division=12","scatter=1 scatter=1","foo=1","borrow=a","feelMap=1","borrow=a%2Fb feelMap=121","tight=0.5"])
  assert.throws(()=>parse(set(bad)),/行目/);
for (const bad of ["played=20000001","played=1,played=2","played=1.5"]) assert.throws(()=>parse(simple.replace("played=-48",bad)),/行目/);
for (const [code,fn] of [
  ["VALUE",()=>F.write(shared,{bounce:101})],["VALUE",()=>F.preview(shared,{take:{borrow:"x/y",feelMap:[]}})],
  ["STALE",()=>F.open(simple,[r],parse(blank))],["REF",()=>F.open(simple,[other])],
  ["LOCKED",()=>F.open(old,[{ti:0,pi:2}])],["EMPTY",()=>F.open(simple,[])],
  ["NO_NOTES",()=>F.capture(open(blank),0,0)]
]) assert.throws(fn,e=>e.code===code);
for (const [keys,start] of [["tight=0",432],["tight=50",456],["bounce=100",720],
  ["bounce=100 division=16",480],["tight=0 scale=50",216],["tight=0 reverse=1",2832],
  ["bounce=100 swing=60",720],["groove=20 blend=100 tight=0",452],
  ["groove=20 borrow=a%2Fb feelMap=-5",475]]) {
  const song=parse(set(keys));
  assert.equal(song.plan.notes[0].start,start,keys);
  assert.equal(F.boxes(song,r)[0].start,start/first(song).factor);
}
for (const bpm of [120,60]) {
  const plan=parse(set("tight=0").replace("120",bpm)).plan, tm=timeline(plan);
  assert.equal(Math.round((tm.seconds(480)-tm.seconds(plan.notes[0].start))*1000),3000/bpm);
}
assert.equal(parse(set("bounce=100").replace("480/","320/")).plan.notes[0].start,320);
assert.equal(parse(set("bounce=100").replace("meter 4/4","meter 7/8")).plan.notes[0].start,720);
assert.equal(parse(set("tight=0").replace("480/","0/")).plan.notes[0].start,0);
assert.equal(parse(set("tight=0").replace("480/","0/").replace("bar 1","bar 2")).plan.notes[0].start,3792);
assert.equal(parse(set("tight=0").replace("480/","3800/").replace("-48","100")).plan.end,4380);
const cut={...p,tight:0,stop:500,fill:"trim",clip:{...p.clip,notes:[{...p.clip.notes[0],played:100}]}};
const expand=q=>[...placedNotes(q,3840,ok=>assert(ok))];
assert.deepEqual(expand(cut).map(n=>[n.start,n.len]),[[499,1]]);
assert.equal(expand({...cut,stop:480}).length,0);
assert.equal(expand({...cut,fill:"loop",stop:3840,clip:{...cut.clip,notes:[{...cut.clip.notes[0],start:0,played:-20}]}})[0].start,3820);
for (const [division,g,expected] of [[8,480,720],[16,240,360],[8,320,320]]) {
  assert.equal(parse(set("bounce=100 division="+division).replace("480/",g+"/")).plan.notes[0].start,expected);
}
const doubled=simple.replace("  }\n","    at 480/3840 C4:1/4(vel=80,played=-80)\n  }\n");
assert.deepEqual(parse(set("tight=0",doubled)).plan.notes.map(n=>n.start),[432,400]);
let seed=87876;
const rand=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n);
for(let i=0;i<1000;i++) {
  const q={...cut,fill:["loop","trim","none"][rand(3)],reverse:rand(2),stop:1+rand(8000),
    factor:(1+rand(800))/100,scatter:rand(101),roll:rand(2**32),division:rand(2)?8:16,
    bounce:rand(101),duration:rand(100),swing:25+rand(51),timing:rand(501),strength:rand(127),
    clip:{...p.clip,notes:[{...p.clip.notes[0],start:rand(3840),played:rand(40000001)-20000000}]}};
  for(const n of expand(q)) {
    assert([n.start,n.len,n.vel].every(Number.isInteger));
    assert(n.start>=0 && n.len>=1 && n.vel>=1 && n.vel<=127);
    assert(n.start+n.len<=(q.fill==="none"?20000000:q.stop));
  }
}
const keys="tight=20 bounce=30 scatter=44 roll=9 division=16 borrow=Kit%2Fhat feelMap=5,-1";
const song=set(keys), expect=F.read(open(song),r).values;
function kept(source,count) {
  const session=open(source);
  const places=session.song.tracks[0].places;
  let hits=0;
  places.forEach((q,pi)=>{
    if (!q.clip.notes.length) return;
    assert.deepEqual(F.read(session,{ti:0,pi}).values,expect);
    for(const n of q.clip.notes) {assert.equal(n.played,-48);hits++;}
  });
  assert.equal(hits,count);
}
for(const action of ["duplicate","paste","split","rename"]) {
  const [change]=clipProposal(song,{track:"Track_01",placement:1,action,tick:960,name:"New"});
  const lines=song.split("\n");
  lines.splice(change.line-1,change.before.length,...change.after);
  kept(lines.join("\n"),action==="duplicate"||action==="paste"?2:1);
}
const scaled=set(keys+" scale=200 reverse=1 velocity=120 transpose=2");
const twice=parse(repeatBars(scaled,1,3)).plan.notes;
assert.equal(twice[1].start-twice[0].start,7680);
assert.equal(twice[1].vel,twice[0].vel);
const repeated=repeatBars(song,1,2);
kept(repeated,2);
const played=parse(repeated).plan.notes;
assert.equal(played[1].start-played[0].start,3840);
assert.equal(played[1].vel,played[0].vel);
const longer=song.replace("bars 1","bars 2").replace("  }\n","    at 4320/3840 D4:1/8(vel=90,played=-48)\n  }\n");
kept(rangeEditor()(longer,"move",1,2,3).source,2);
const range=rangeEditor();
range(longer,"copy",1,2,1);
kept(range(longer,"paste",1,2,2).source,3);
const fromOther=restoreBars(longer.replace("roll=9","roll=10"),longer,1,2).source;
assert.deepEqual(parse(fromOther).tracks[0].places.map(p=>[p.start,p.roll]).sort((a,b)=>a[0]-b[0]),[[0,9],[3840,10]]);
const restored=parse(restoreBars(longer.replaceAll("-48","-20"),longer,1,2).source);
assert.deepEqual(restored.tracks[0].places.flatMap(p=>p.clip.notes.map(n=>[p.start+n.start,n.played])).sort((a,b)=>a[0]-b[0]),[[480,-48],[4320,-20]]);
assert.notEqual(songChanges(simple,simple.replace("-48","-49")).text,"今と同じ");
assert.throws(()=>checkTrack(parse(simple),parse(simple.replace("-48","-49")),"Track_01",false));
assert.throws(()=>checkTrack(parse(simple),parse(set("bounce=50")),"Track_01",false));
const row=song.split("\n").findIndex(line=>line.includes("vel=")), before=song.split("\n")[row];
const change={line:row+1,before:[before],after:[before.replace("vel=90","vel=80")]};
const scope={track:"Track_01",clip:"part1",rows:[row+1],noteField:"velocity"};
kept(compileChanges(song,[change],scope,null).result,1);
assert.throws(()=>compileChanges(song,[{...change,after:[before.replace("-48","-30")]}],scope,null));

assert.equal(F.record(3820,0,240,3840),-20);
assert.equal(F.record(3820,3840,240,3840),-20);
assert.equal(F.record(-240,0,240,null),-120);
assert.equal(F.record(122,0,240,null),120);
assert.equal(F.record(NaN,0,240,null),0);
// Exercise the actual event handlers with a fixed clock and no DOM or audio device.
const listening=read("listening"), devices=read("devices");
const section=(source,a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const handlers=read("song-tools")+"\n"+section(read("selection"),"function gridShift(","function gridLabel(")+
  section(listening,"function snapped(","function resetInput(")+
  section(listening,"box.playIn=","const pads=")+section(listening,"function press(code","window.addEventListener")+
  section(listening,"const shown=","box.typePlay=")+section(listening,"box.typePlay=","function shift(")+section(listening,"pad.onpointerdown=","pads.append(pad)")+
  section(devices,"function midiMessage(","async function selectKeyboard(");
const fixed=Function("performance",read("feel-model")+"\nreturn FeelModel")({now:()=>1000});
function input(kind,stamp,latency,output,tick=480,now=1) {
  const ctx={currentTime:now,...latency,getOutputTimestamp:()=>output};
  const FeelModel=fixed,speed=timeline({bpm:120,tempos:[]});
  const box={toPlayhead(){}},status={},repeatSelection={clear(){}},canEnter=()=>true,playing=true,loop=true,
    anchor=0.5,p={start:0,stop:3840,factor:1},c={bars:1},model={bar:3840},
    step=()=>240,inputLength=()=>120,playbackBus={position:t=>Math.max(0,480+(t-1)*1920)},
    songIdentity=1,ti=0,pi=0,pitch=60,held=new Map(),liveKeys=new Map(),
    soundPicker={blocked:()=>false},chosenVoice=()=>0,preview=async()=>{},hardware=null,
    pad={dataset:{pitch:60},setPointerCapture(){},setAttribute(){}},pads={querySelector:()=>pad,getClientRects:()=>[1]},
    document={querySelector:()=>null},playable=()=>true,shortcutTarget=()=>false,primaryModifier=e=>!!e.ctrlKey,
    pitchRow=()=>0,pickups=[],followClip=()=>{},origin=0,drums=kind==="pad",drumRows=drums,releaseKey=()=>{},$=id=>id==="listening"?box:{contains:()=>false,querySelectorAll:()=>[]};
  let watching=true,note,firstIn=null;
  const pressedControl=null;
  const typedVel=96, PlayAlong={active:()=>false,clear(){}};
  const insert=n=>{note=n;return true};
  const midi=eval(handlers+"\nmidiMessage");
  const e={timeStamp:stamp,code:"KeyA",target:{},preventDefault(){},button:0,pointerId:1,data:[144,60,96]};
  if(kind==="midi") midi(e);
  else if(kind==="key") box.typePlay(e);
  else pad.onpointerdown(e);
  ctx.currentTime+=0.125;
  for(const v of liveKeys.values()) v.release?.();
  return [note,status.textContent];
}
for(const kind of ["keyboard","pad","key","midi"]) {
  const latency={baseLatency:0.01,outputLatency:0.015};
  const [note]=input(kind,1000,latency);
  assert.equal(note.start,480);
  assert.equal(note.played,-48);
  assert.equal(note.len,["midi","key"].includes(kind)?240:120);
  assert.equal(input(kind,1000,latency,{performanceTime:975,contextTime:1})[0].played,48);
  assert.equal(input(kind,975,{baseLatency:-1,outputLatency:NaN})[0].played,-48);
  assert.equal(input(kind,undefined,{})[0].played,undefined);
  assert.equal(input(kind,1e12,{})[0].played,undefined);
  // 半目盛りより早く聴こえていたら、手前の目盛りへ入る。
  assert.deepEqual([240,48],(({start,played})=>[start,played])(input(kind,900,{})[0]));
  // 頭より10ミリ秒早い音は最初の目盛りへ。0.2秒早い音は断る。
  assert.deepEqual([0,-19],(({start,played})=>[start,played])(input(kind,1000,{},null,0,0.49)[0]));
  assert.equal(input(kind,1000,{},null,0,0.3)[0],undefined);
}
const fixture=require("./long-song.js").toString();
const source=Function(fixture.slice(fixture.indexOf("const names"),fixture.indexOf("const out"))+"return s")();
const big=parse(source);
assert.equal(big.plan.notes.length,51200);
const original=JSON.stringify(big.plan);
for (const count of [1,20]) {
  const session=F.open(source,Array.from({length:count},(_,ti)=>({ti,pi:ti})),big);
  const times=[];
  let result;
  for (let i=0;i<41;i++) {
    expanded=parses=0;
    const start=performance.now();
    result=F.preview(session,{scatter:i+1,bounce:20});
    times.push(performance.now()-start);
    assert.equal(parses,0);
    assert.equal(expanded,32*count);
  }
  console.log(count,"clips",expanded,"notes, first",times[0].toFixed(3),"ms, median",times.slice(1).sort((a,b)=>a-b)[20].toFixed(3),"ms");
  assert.deepEqual(result.plan,parse(F.write(session,{scatter:41,bounce:20})).plan);
  assert.equal(JSON.stringify(big.plan),original);
}
console.log("feel-model OK");

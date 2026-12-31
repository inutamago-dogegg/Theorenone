const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const code = ["language","pattern","functions","model","volume-move","volume-line",
  "repeat-notes","repeat-changes","repeat-model","range-model"]
  .map(f=>fs.readFileSync(path.join(__dirname,"../src",f+".js"),"utf8")).join("\n");
const {parse,blank,trackText,rangeEditor,timeline,volumeBetween,repeatBars} =
  Function(code+"\nreturn {parse,blank,trackText,rangeEditor,timeline,volumeBetween,repeatBars}")();
const bar = 3840;
const melody = blank.replace("bars 4","bars 4\n    at 0/1 C4:5/4\n    at 1/1 D4:1/4\n    at 2/1 E4:1/4\n    at 3/1 F4:1/4");
const withTrack = text=>melody.replace("  mix","  "+text+"\n  mix");
const level = "level 0 40 0\n  level 14000 130 0";
const audio = "region "+"a".repeat(32)+" 4000 30 4410";
const tempo = "tempo_at 3000 600000\ntempo_at 8000 350000 linear\n";
const structure = "\narrangement {\n section intro 1bars\n section verse 2bars\n section tail 1bars\n marker cue at verse\n marker last at tail\n}";
const chords = "chords song { C | G | Am | F | }\n";
const full = tempo+chords+withTrack(audio+"\n  "+level)+structure;
const notes = s=>parse(s).plan.notes.map(n=>[n.start,n.pitch,n.len]).sort((a,b)=>a[0]-b[0]);
function change(s,op,a,b,at) { return rangeEditor()(s,op,a,b,at).source; }
// コピーした後に消したパートは除いて貼り、除いた名前を伝える。一つも残っていなければ貼らない。
{
  const part = name=>trackText(name).replace("bars 4","bars 4\n    at 0/1 C4:1/4"), head = "tempo 120\nmeter 4/4\n";
  const two = head+part("A")+"\n"+part("B"), run = rangeEditor();
  run(two,"copy",1,2,1,0);
  const done = run(head+part("B"),"paste",1,2,5,0);
  assert.deepEqual(notes(done.source).map(n=>n[0]),[0,4*bar]);
  assert.match(done.message,/A/);
  const both = rangeEditor();
  both(two,"copy",2,3,1,0);
  assert.equal(both(head+part("B"),"paste",2,3,5,0).message,undefined);
  const none = rangeEditor();
  none(two,"copy",1,2,1,0);
  assert.throws(()=>none(head+part("C").replace("Piano","Drums"),"paste",1,2,5,0),/がありません/);
}
// 小節を写した後に写した先を直しても、元の小節の音は変わらない。
for (const [first,last,at] of [[1,5,5],[1,5,1]]) {
  const run = rangeEditor();
  run(melody,"copy",first,last,1,0);
  const twice = run(melody,"paste",first,last,at,0).source;
  assert.equal(notes(twice).length,2*notes(melody).length);
  const edited = parse(twice.replace("C4:5/4","G4:5/4"));
  assert.equal(edited.plan.notes.filter(n=>n.pitch===67).length,1);
}
const removed = change(melody,"delete",2,3);
assert.deepEqual(notes(removed),[[0,60,bar],[bar,64,960],[2*bar,65,960]]);
assert.match(removed,/clip part2/);
assert.match(removed,/clip part3/);
const all = change(melody,"delete",1,5);
assert.equal(parse(all).plan.end,bar);
assert.deepEqual(notes(all),[]);
const space = change(melody,"space",1,5);
assert.equal(notes(space)[0][0],4*bar);
assert.equal(parse(change(melody,"space",5,7)).plan.end,6*bar);
const moved = change(full,"move",2,3,5);
assert.deepEqual(notes(moved).map(n=>n[1]),[60,64,65,62]);
const m=parse(moved);
assert.equal(m.plan.regions[0].start,3*bar+160);
assert.deepEqual(m.arrangement.markers.map(q=>q.tick),[3*bar,2*bar]);
assert.deepEqual(m.arrangement.sections.map(q=>q.bars),[1,1,1,1]);
assert.match(moved,/C \| Am \| F \| G/);
function read(s) {
  const t = timeline(s.plan), points = s.tracks[0].combined ?? s.tracks[0].automation;
  return tick=>{
    const a=points.findLast(p=>p.tick<=tick), b=points.find(p=>p.tick>tick);
    if (!a || !b) return (a??b).value;
    return volumeBetween(a,b,(t.seconds(tick)-t.seconds(a.tick))/(t.seconds(b.tick)-t.seconds(a.tick)));
  };
}
const orig=parse(full), old=read(orig), next=read(m);
for (let i=0;i<4;i++) {
  const j=[0,2,3,1][i];
  for(let k=0;k<bar;k+=31) {
    const a=i*bar+k,b=j*bar+k;
    assert.ok(Math.abs(next(a)-old(b))<.011);
    const duration=(s,x)=>timeline(s.plan).seconds(x+1)-timeline(s.plan).seconds(x);
    assert.ok(Math.abs(duration(m,a)-duration(orig,b))<1e-8);
  }
}
const meter = "meter_at 3840 3/4\nmeter_at 9600 5/8\n"+melody;
const shifted=parse(change(meter,"move",2,4,1));
assert.deepEqual([1,2,3,4].map(i=>shifted.grid.at(i+1)-shifted.grid.at(i)),[2880,2880,3840,2400]);
const fade=withTrack("level 0 0 0 // fade-in 0 15360 480\n  level 480 100 1 // fade-in 0 15360 480");
assert.match(change(fade,"move",1,2,5),/fade-in 11520 15360 480/);
const long=withTrack("region "+"b".repeat(32)+" 0 50 352800");
assert.deepEqual(parse(change(long,"delete",2,3)).plan.regions.map(r=>[r.start,r.offset,r.length]),
  [[0,50,88200],[bar,176450,176400]]);
for (const source of [full,meter,fade,long,melody+"\n"+trackText("Bass")]) {
  const edit=rangeEditor();
  for(let i=0;i<4;i++) {
    const move=edit(source,"move",2,3,5);
    assert.notEqual(move.source,source);
    assert.equal(edit(move.source,"move",4,5,2).source,source);
    const cut=edit(source,"cut",2,3);
    assert.equal(edit(cut.source,"paste",2,3,2).source,source);
  }
}
const edit=rangeEditor();
edit(full,"copy",2,3,undefined,1);
const pasted=edit(full,"paste",2,3,1,1).source;
assert.equal(notes(pasted)[0][1],62);
assert.equal(parse(pasted).plan.regions.length,2);
assert.throws(()=>edit(full,"paste",1,2,1,2),/別の曲/);
assert.throws(()=>change(melody.replace("  mix","  modulate volume using wobble\n  mix")+
  "\nmodulator wobble {\n waveform sine\n period 3/4\n}","delete",2,3),/周期変調/);

const cleared=parse(change(full,"delete",1,5));
assert.equal(cleared.plan.end,bar);
assert.equal(cleared.plan.notes.length+cleared.plan.regions.length,0);
const drums="pattern beat {\n steps 4\n kick x.xx\n}\n"+withTrack("apply beat");
assert.equal(notes(change(drums,"delete",2,3)).length,12);
const midi=melody+"\nmidi_original AA\nmidi_controls\nmidi_event 4100 1 0 64 127\nmidi_event 9000 1 0 64 0";
assert.deepEqual(parse(change(midi,"delete",2,3)).plan.controls.map(e=>[e[0],e[4]]),[[3840,127],[5160,0]]);
const manual=chords+withTrack("follow song\n  override bar 2 {\n    voicing [C3 E3 G3]\n  }");
assert.match(change(manual,"move",2,3,1),/override bar 1/);
const vst=withTrack("vst_point a b 0 500\n  vst_point a b 4100 2500\n  vst_point a b 13000 1000");
assert.deepEqual(parse(change(vst,"delete",2,3)).tracks[0].parameters.map(p=>p.tick),[0,3840,9160]);
const local=melody.replace("bars 4","bars 4\n    level 0 50 0\n    level 14000 120 0");
assert.equal(notes(change(local,"move",2,3,1)).length,4);
const spaced=change(full,"space",2,4);
assert.equal(parse(spaced).plan.end,6*bar);
assert.equal(parse(spaced).plan.regions[0].start,4000+2*bar);
assert.match(spaced,/C \| N.C. \| N.C. \| G/);
const edit2=rangeEditor();
const first=edit2(full,"move",2,3,1).source;
assert.equal(edit2(first,"move",1,2,3).source,full);
assert.equal(notes(change(drums,"delete",1,5)).length,0);
const held=change(withTrack("level 4900 45 1"),"delete",2,3);
assert.equal(parse(held).tracks[0].automation[0].value,.45);
const reverse=long.replace("50 352800","50 352800 0 0 1");
assert.deepEqual(parse(change(reverse,"delete",2,3)).plan.regions.map(r=>r.offset),[264650,50]);
const simple=blank.replace("bars 4","bars 1\n    C4:1/4");
assert.equal(repeatBars(simple,1,2),simple.replace("\n}",
  "\n  clip part2 {\n    bars 1\n    at 0/3840 C4:960/3840(vel="+
  parse(simple).plan.notes[0].vel+")\n  }\n  at bar 2 use part2\n}"));
const anchored=melody.replace("bar 1 use part1","intro + 1/8 use part1")+structure;
assert.equal(notes(change(anchored,"delete",2,3))[0][0],480);
// Clipboard data survives a new parse, including edits to the copied bars.
for (const op of ["copy","cut"]) {
  const editor=rangeEditor();
  const before=editor(full,op,2,3).source;
  const changed=before.replaceAll("F4:","A4:").replaceAll("D4:","B4:")
    .replaceAll("a".repeat(32),"b".repeat(32)).replaceAll(" G |"," Dm |")
    .replace(/level \d+ \d+ /g,s=>s.replace(/\d+ $/,"80 "))
    .replace(/tempo_at (\d+) \d+/g,"tempo_at $1 650000");
  const pasted=editor(changed,"paste",1,2,2).source;
  const after=parse(pasted), dest=parse(changed);
  const duration=(s,x)=>timeline(s.plan).seconds(x+1)-timeline(s.plan).seconds(x);
  assert.deepEqual(notes(pasted).map(n=>n[1]),op==="cut"?[60,62,64,69]:[60,62,71,64,69]);
  assert.ok(after.plan.regions.some(r=>r.id==="a".repeat(32) && r.start===4000));
  if(op==="copy") assert.ok(after.plan.regions.some(r=>r.id==="b".repeat(32) && r.start===7840));
  assert.match(pasted,op==="cut"?/C \| G \| Am/:/C \| G \| Dm/);
  assert.ok(after.arrangement.markers.some(m=>m.tick===bar && m.name.startsWith("cue")));
  assert.ok(after.arrangement.sections.some(s=>s.begin===bar && s.name.startsWith("verse")));
  for (let x=0;x<after.plan.end;x+=47) {
    const copied=bar<=x && x<2*bar, origin=copied?orig:dest, y=x>=2*bar?x-bar:x;
    assert.ok(Math.abs(read(after)(x)-read(origin)(y))<.011,"level "+x);
    assert.ok(Math.abs(duration(after,x)-duration(origin,y))<1e-8,"tempo "+x);
  }
  const again=editor(pasted,"paste",1,2,1).source;
  assert.equal(notes(again)[0][1],62);
}
function pasteAfter(source,changed,first=2,last=3,at=1) {
  const e=rangeEditor();
  e(source,"copy",first,last);
  return e(changed,"paste",1,2,at).source;
}
const restoredMeter=parse(pasteAfter(meter,melody,2,4));
assert.deepEqual([1,2,3].map(i=>restoredMeter.grid.at(i+1)-restoredMeter.grid.at(i)),[2880,2880,3840]);
const plain=parse(pasteAfter(melody,melody.replace("tempo 120","tempo 100")));
assert.equal(timeline(plain.plan).seconds(bar),2);
assert.ok(Math.abs(timeline(plain.plan).seconds(2*bar)-4.4)<1e-8);
const bass=trackText("Bass").replace("bars 4","bars 4\n    at 1/1 A2");
const duo=melody+"\n"+bass;
const swapped="tempo 120\nmeter 4/4\n"+bass+"\n"+trackText("New").replace("bars 4","bars 4\n    C5")+
  "\n"+melody.slice(melody.indexOf("track ")).replace("D4:","B4:");
const band=parse(pasteAfter(duo,swapped));
assert.deepEqual(band.tracks.map(t=>t.performance.find(n=>n.start===0)?.pitch),[45,undefined,62]);
assert.equal(band.tracks[1].performance[0].start,bar);
const retry=rangeEditor();
retry(duo,"copy",2,3);
assert.match(retry(melody,"paste",1,2,1).message,/Bass/);
// Another instrument renames the part, so an unmatched name falls back to its place.
const low=parse(retry(duo.replace("Bass","Low"),"paste",1,2,1).source);
assert.deepEqual(low.tracks.map(t=>t.performance.find(n=>n.start===0)?.pitch),[62,45]);
assert.throws(()=>retry(duo.replace("track Bass","track Kit").replace(/Piano(?![\s\S]*Piano)/,"Drums"),"paste",1,2,1),/Bass/);
assert.throws(()=>retry(swapped.replace("track Bass","track Low"),"paste",1,2,1),/Bass/);
assert.throws(()=>retry(blank.replace("Track_01","New"),"paste",1,2,1),/Track_01.*Bass/);
assert.equal(retry(swapped,"paste",1,2,1).source.includes("track Bass"),true);
const offset=blank.replace("bars 4","bars 1\n    D4").replace("bar 1 use part1","bar 2 use part1 offset=480");
assert.equal(notes(pasteAfter(offset,blank))[0][0],480);
const constant=parse(pasteAfter(withTrack("level 4200 30 1"),melody));
assert.equal(read(constant)(10),.3);
assert.equal(read(constant)(bar+10),1);
const movedFade=pasteAfter(fade,melody,1,2,2);
assert.match(movedFade,/fade-in 3840 7680 480/);
const localAfter=parse(pasteAfter(local,melody));
assert.ok(Math.abs(read(localAfter)(400)-read(parse(local))(bar+400))<.011);
const afterMidi=parse(pasteAfter(midi,midi.replace("4100","4200")));
assert.deepEqual(afterMidi.plan.controls.slice(0,2).map(e=>[e[0],e[4]]),[[260,127],[bar,0]]);
const afterVst=parse(pasteAfter(vst,vst.replace("2500","2000")));
assert.deepEqual(afterVst.tracks[0].parameters.slice(0,3).map(p=>[p.tick,p.value]),[[0,.05],[260,.25],[bar,.05]]);
const afterDrums=parse(pasteAfter(drums,drums.replace("x.xx","x...")));
assert.equal(afterDrums.plan.notes.filter(n=>n.start<bar).length,4);
assert.equal(afterDrums.plan.notes.filter(n=>n.start>=bar).length,8);
assert.match(pasteAfter(manual,manual.replace("C3 E3 G3","C3 G3")),/override bar 1 \{\s*voicing \[C3 E3 G3\]/);
const noMap=parse(pasteAfter(full,melody));
assert.ok(noMap.arrangement.markers.some(m=>m.tick===0 && m.name==="cue"));
assert.equal(noMap.progressions[0].text.trim().replace(/\s/g,""),"G|");
const emptyCopy=rangeEditor();
const removedAll=emptyCopy(melody,"cut",1,5).source;
assert.equal(emptyCopy(removedAll,"paste",1,2,1).source,melody);
const pasteRetry=rangeEditor();
const cutDuo=pasteRetry(duo,"cut",2,3).source;
assert.match(pasteRetry(cutDuo.slice(0,cutDuo.indexOf("track Bass")),"paste",1,2,1).message,/Bass/);
assert.equal(parse(pasteRetry(cutDuo.replace("F4:","A4:"),"paste",1,2,1).source)
  .tracks[1].performance[0].pitch,45);
console.log("range-model OK");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const code = ["language","pattern","functions","model","volume-move","volume-line","repeat-notes","repeat-changes","repeat-model"]
  .map(f=>fs.readFileSync(path.join(__dirname,"../src",f+".js"),"utf8")).join("\n");
const {parse,repeatBars,blank,volumeBetween,placementScore,timeline} =
  Function(code+"\nreturn {parse,repeatBars,blank,volumeBetween,placementScore,timeline}")();
const base = blank.replace("bars 4","bars 4\n    at 0/1 C4:1/4\n    at 1/1 D4:1/4\n    at 2/1 E4:1/4\n    at 3/1 F4:1/4");
const withTrack = text=>base.replace("  mix","  "+text+"\n  mix");
function compare(source,first,last) {
  const a=parse(source), result=repeatBars(source,first,last), b=parse(result);
  const x=a.grid.at(first), y=a.grid.at(last), w=y-x;
  const notes=s=>s.plan.notes.map(n=>[n.start,n.pitch,n.len,n.vel]).sort();
  assert.deepEqual(notes(b),notes(a).flatMap(n=>{
    const moved=[n[0]+w,...n.slice(1)];
    return n[0]<x?[n]:n[0]<y?[n,moved]:[moved];
  }).sort());
  function reader(s) {
    const t=s.tracks[0], points=(t.combined??t.automation??[]).filter(p=>!p.lane);
    const time=timeline(s.plan);
    return tick=>{
      const l=points.findLast(p=>p.tick<=tick), r=points.find(p=>p.tick>tick);
      if (!l || !r) return (l??r)?.value??1;
      return volumeBetween(l,r,(time.seconds(tick)-time.seconds(l.tick))/(time.seconds(r.tick)-time.seconds(l.tick)));
    };
  }
  const old=reader(a), next=reader(b);
  const before=timeline(a.plan), after=timeline(b.plan);
  let error=0;
  for(let tick=0;tick<b.plan.end;tick+=7) {
    const orig=tick<y?tick:tick-w;
    const seconds=before.seconds(orig)+(tick<y?0:before.seconds(y)-before.seconds(x));
    assert.ok(Math.abs(after.seconds(tick)-seconds)<1e-8);
    error=Math.max(error,Math.abs(old(orig)-next(tick)));
  }
  assert.ok(error<.011,String(error));
  worst=Math.max(worst,error);
  return result;
}
let worst=0;
for(let curve=0;curve<8;curve++){
  const s=withTrack("level 0 30 "+curve+"\n  level 14000 150 0\n  vst_point a b 5000 200");
  compare(compare(s,2,4),4,6);
  compare(s,1,2);
  compare(s,4,5);
}
compare(base.replace("bars 4","bars 4\n    level 0 50 0\n    level 14000 120 0"),2,4);
console.log("max level error",worst);
// Points added at a splice are marked, so they never pile up; hand-made ones stay.
let grown=withTrack("level 0 100 0\n  level 1000 100 0\n  level 5000 60 0\n  level 9000 100 0");
const sizes=[];
for(let i=0;i<4;i++) {
  grown=repeatBars(grown,2,3);
  const rows=grown.split("\n").filter(l=>/^\s*level /.test(l)), own=rows.filter(l=>!l.includes("move-edge"));
  assert.equal(own.filter(l=>/ 60 /.test(l)).length,i+2);
  assert.ok(own.some(l=>/level 1000 100 0$/.test(l)));
  sizes.push(rows.length);
}
assert.ok(sizes[3]-sizes[2]<=sizes[1]-sizes[0],"points pile up "+sizes);
const fade=withTrack("level 0 0 0 // fade-in 0 15360 480\n  level 480 100 1 // fade-in 0 15360 480");
const copied=repeatBars(fade,1,5), song=parse(copied);
assert.match(copied,/fade-in 15360 30720 480/);
const moved=placementScore(song.tracks[0],copied.replace("at bar 5","at bar 6").split("\n"));
assert.match(moved,/fade-in 19200 34560 480/);
assert.match(moved,/fade-in 0 15360 480/);
const tempo="tempo_at 2500 700000 linear\ntempo_at 13789 310000 curve\n";
const varying=tempo+withTrack("level 0 30 0\n  level 15000 125 1");
compare(compare(varying,2,4),4,6);
compare(varying,1,3);
compare(varying,3,5);
const audio="region "+"a".repeat(32)+" 4800 50 4410";
const shifted=parse(repeatBars(tempo+withTrack(audio).replace("D4:1/4","D4:1/4(vel=70,offset=20ms)"),2,3));
assert.deepEqual(shifted.plan.regions.map(r=>[r.start,r.length]),[[4800,4410],[8640,4410]]);
const offsets=shifted.plan.notes.filter(n=>n.pitch===62);
assert.equal(offsets[1].start-offsets[0].start,3840);
console.log("tempo OK");
for(const meter of ["meter_at 3840 3/4\nmeter_at 9600 5/8\n","meter_at 4850 7/8\n"]){
  const s=meter+varying;
  const result=compare(compare(s,2,4),4,6);
  const g=parse(s).grid, h=parse(result).grid;
  for(let i=1;i<=8;i++) {
    const j=i<4?i:i<8?2+(i-4)%2:i-4;
    assert.equal(h.at(i+1)-h.at(i),g.at(j+1)-g.at(j));
  }
  compare(s,1,3);
}
console.log("meter OK");
const section=base.replace("bar 1 use part1","verse + 1/8 use part1 fill=loop")+
  "\narrangement {\n section verse 8bars\n section tail 1bars\n marker hook at verse + 2bars\n marker finish at verse.end\n}";
const sectionCopy=compare(section,2,4);
assert.deepEqual(parse(sectionCopy).arrangement.markers.map(m=>m.tick),[7680,15360,38400]);
compare(sectionCopy,4,6);
compare(section,1,3);
compare(section,7,9);
compare(section.replace("verse + 1/8 use part1 fill=loop","tail - 1/8 use part1"),7,9);
console.log("sections OK");
const chords="chords verse { Cm | Ab | G F | C | }\n"+
  withTrack("follow verse\n  override bar 2 {\n    voicing [C3 E3 G3]\n  }\n  override bar 4 {\n    voicing [D3 F3]\n  }");
compare(compare(chords,2,4),4,6);
compare(chords,1,5);
compare(chords,4,5);
const midi=base+"\nmidi_original AA\nmidi_controls\nmidi_event 4100 1 0 64 127\nmidi_event 9000 1 0 64 0";
const events=parse(compare(midi,2,3)).plan;
assert.equal(events.original,"AA");
assert.deepEqual(events.controls.map(e=>[e[0],e[4]]),[[4100,127],[7680,0],[7940,127],[12840,0]]);
const drums="pattern beat {\n steps 4\n kick x.xx\n}\n"+section.replace("  mix","  apply beat\n  mix");
compare(compare(drums,2,4),4,6);
console.log("backing OK");
const out=withTrack("level 14880 100 0 // fade-out 0 15360 480\n  level 15359 0 1 // fade-out 0 15360 480\n  level 15360 100 1 // fade-out 0 15360 480");
const outCopy=compare(out,1,5);
assert.match(outCopy,/fade-out 15360 30720 480/);
const later=compare(outCopy,1,2);
assert.match(later,/fade-out 19200 34560 480/);
assert.match(later,/fade-out 7680 19200 480/);
const laterSong=parse(later);
assert.doesNotThrow(()=>placementScore(laterSong.tracks[0],later.split("\n")));
const mod="modulator wobble {\n waveform sine\n period 1/4\n}\n"+withTrack("modulate volume using wobble");
assert.deepEqual(parse(compare(mod,2,4)).plan.channels,parse(mod).plan.channels);
assert.throws(()=>repeatBars(mod.replace("period 1/4","period 3/4"),2,4),/周期変調/);
const vst=parse(repeatBars(withTrack("vst_point a b 0 500\n  vst_point a b 4500 2500\n  vst_point a b 13000 1000"),2,4));
assert.deepEqual(vst.tracks[0].parameters.map(p=>p.tick),[0,4500,11520,12180,19200,20680]);
console.log("fade and controls OK");
const macro="macro space {\n map reverb.mix 0%..80%\n}\n"+withTrack("macro space 0.5\n  level 0 50 0\n  level 12000 140 1");
assert.deepEqual(parse(compare(macro,2,4)).tracks[0].macroPoints,parse(macro).tracks[0].macroPoints);
const ramp=compare("tempo_at 4500 500000\ntempo_at 6000 750000 linear\n"+base,2,4);
assert.equal(parse(ramp).tempoPoints.filter(p=>p.shape==="linear").length,2);
const combined=fade.replace("  mix","  level 14880 100 0 // fade-out 0 15360 480\n  level 15359 0 1 // fade-out 0 15360 480\n  level 15360 100 1 // fade-out 0 15360 480\n  mix");
const pair=repeatBars(combined,1,5);
const independent=placementScore(parse(pair).tracks[0],pair.replace("at bar 5","at bar 7").split("\n"));
assert.match(independent,/fade-out 23040 38400 480/);
assert.match(independent,/fade-out 0 15360 480/);
console.log("macro, ramp and adjacent fades OK");

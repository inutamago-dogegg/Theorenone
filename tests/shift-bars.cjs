const assert = require("node:assert/strict"), fs = require("node:fs");
const code = ["feel-model","language","pattern","functions","model","volume-move","volume-line","clip-edit","shift-bars"]
  .map(f=>fs.readFileSync("src/"+f+".js","utf8")).join("\n");
const {parse,blank,shiftBars,strengthenBars,trackText,readCount,gridLabel,gridShift,ChordModel} = Function(code+
  "\n"+fs.readFileSync("src/selection.js","utf8")+"\n"+fs.readFileSync("src/chord-model.js","utf8")+
  "\nlet reads=0; const whole=parse; parse=t=>(reads++,whole(t));\nreturn {parse,blank,shiftBars,strengthenBars,trackText,gridLabel,gridShift,ChordModel,readCount:()=>reads}")();
const bar = 3840;
const score = blank.replace("bars 4","bars 4\n    at 0/1 C4:5/4\n    at 1/1 D4:5/4\n    at 2/1 E4:1/4");
const notes = s=>parse(s).plan.notes.map(n=>[n.start,n.pitch,n.len]).sort((a,b)=>a[0]-b[0]);
function check(s,a,b,d) {
  const next = shiftBars(s,a,b,d);
  assert.deepEqual(notes(next.source),notes(s).map(([t,n,l])=>[t,n+(t>=(a-1)*bar && t<(b-1)*bar ? d : 0),l]));
  return next;
}
const shared = score.replace("use part1","use part1  // memo\n  at bar 5 use part1");
const spaced = score.replace("use part1","use part1   transpose=-1 velocity=90  // memo");
const zero = check(spaced,1,5,1);
assert.doesNotMatch(zero.source,/transpose=/);
assert.equal(check(zero.source,1,5,-1).source,spaced);
const raised = check(shared,5,11,1);
assert.match(raised.source,/at bar 5 use part1 transpose=1/);
assert.equal(gridLabel(64,gridShift({transpose:2},false)),"F#4");
assert.equal(gridLabel(64,gridShift({transpose:2,invert:60},false)),"E4");
assert.equal(gridLabel(64,gridShift({transpose:2},true)),"E4");
for (const settings of ["invert=60","scale=80","override=0:60:0=0:61:960:96"])
  assert.match(check(score.replace("use part1","use part1 "+settings),1,5,1).source,/transpose=1/);
const spelled=blank.replace("bars 4","bars 4\n    at 0/1  [Db4  E4 G4]:1/4  // E4\n    at 960/3840 E4:1/4(vel=87,+7c,offset=-3ms,played=-5)")
  .replace("use part1","use part1 transpose=1  // D4");
const once=check(spelled,1,5,1);
assert.equal(once.source,spelled.replace("Db4  E4 G4","D#4  F#4 A4").replace(" E4:"," F#4:").replace(" transpose=1",""));
assert.match(once.message,/合わせて\+2/);
assert.doesNotThrow(()=>ChordModel.open(once.source,parse(once.source),{ti:0,pi:0,a:0,b:1920}));
const twice=check(once.source,1,5,1);
assert.match(twice.message,/合わせて\+3/);
assert.equal(check(check(twice.source,1,5,-1).source,1,5,-1).source,spelled);
assert.equal(check(raised.source,5,11,-1).source,shared);
assert.match(check(raised.source,5,11,1).message,/合わせて\+2/);
assert.match(check(score.replace("use part1","use part1 transpose=3"),2,3,1).message,/合わせて\+4/);
assert.doesNotMatch(check(mixedScore(),2,3,1).message,/合わせて/);
function mixedScore() {
  return score+"\n"+trackText("Bass").replace("bars 4","bars 4\n    at 1/1 A2:1/4").replace("use part1","use part1 transpose=2");
}
const split = check(score,2,3,1);
assert.equal(parse(split.source).tracks[0].places.length,3);
assert.deepEqual(notes(check(split.source,2,3,-1).source),notes(score));
const implicit = score.replace("  at bar 1 use part1\n","");
assert.equal(check(check(implicit,1,5,1).source,1,5,-1).source,implicit);
const other = score.slice(score.indexOf("track ")).replace("Track_01","Low");
for (const voice of ["Drums","Drum Kit","Brush Kit","Taiko"]) {
  const kit = other.replace("Piano",voice);
  assert(shiftBars(score+"\n"+kit,2,3,1).source.endsWith(kit));
  assert.throws(()=>shiftBars("tempo 120\nmeter 4/4\n"+kit,2,3,1),/打楽器/);
}
const mixed = score+"\n"+other.replace("use part1","use part1 transpose=3");
assert.doesNotMatch(check(mixed,1,7,1).message,/合わせて/);
for (const lock of [{manual:["Low"]},{keep:["Low"]},{name:"Low"}])
  assert.throws(()=>shiftBars(mixed,1,3,1,lock),/Low.*固定/);
const insert = line=>score+"\n"+other.replace("  mix","  "+line+"\n  mix");
const follow = "chords song { C | G | Am | F | }\n"+insert("follow song");
assert.throws(()=>shiftBars(follow,2,3,1),/Low.*進行/);
const key = "a".repeat(32), region = "region "+key+" 0 0 44100";
assert.match(check(insert(region),1,2,1).message,/音声の素材はそのままです/);
assert.throws(()=>shiftBars(insert(region+"\n  vst demo.vst3 "+"1".repeat(32)+" "+key),1,2,1),/Low.*フリーズ/);
assert.throws(()=>shiftBars(score.replace("D4","G9"),2,3,1),/127/);
assert.throws(()=>shiftBars(score,4,6,1),/ありません/);
assert.throws(()=>shiftBars(blank,1,5,1),/ありません/);
let seed = 5432;
const random = n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%n;
for (let i=0;i<1000;i++) {
  const size = 1+random(8);
  const lines = Array.from({length:size},(_,j)=>"    at "+(4*j+random(4))+"/4 "+"CDEFGAB"[random(7)]+(2+random(5))+":"+(1+random(7))+"/4");
  const s = blank.replace("bars 4","bars "+size+"\n"+lines.join("\n"))
    .replace("use part1","use part1 transpose="+(random(11)-5)+"\n  at bar "+(size+1)+" use part1");
  const a=1+random(2*size);
  check(s,a,a+1+random(2*size),random(2)?1:-1);
}
// Compare the complete performance against changing only the placement transpose.
for (let i=0;i<1000;i++) {
  const transpose=random(13)-6, delta=random(2)?1:-1;
  const body=Array.from({length:1+random(6)},(_,j)=>
    "    at "+j+"/8 "+(random(2)?"[C4 Eb4 G4]:1/8":"D4:1/8(vel="+(40+random(80))+",+9c,offset=-4ms,played=15)")+" // C4").join("\n");
  const fixture=blank.replace("bars 4","bars 4\n"+body).replace("use part1",
    "use part1 transpose="+transpose+" velocity="+(60+random(80))+" bounce="+random(90)+" tight=40"+
    (random(2)?"\n  at bar 5 use part1":""));
  const sound=s=>parse(s).plan.notes.map(n=>[n.start,n.len,n.pitch,n.vel,n.cents??0,n.offsetMs??0]);
  assert.deepEqual(sound(shiftBars(fixture,1,5,delta).source),
    sound(fixture.replace("transpose="+transpose,"transpose="+(transpose+delta))));
}
// 強さは、選んだ小節の全部のパートだけが、強弱の差を残して変わる。ドラムも含む。
{
  const vel = s=>parse(s).plan.notes.map(n=>[n.track,n.start,n.pitch,n.vel]).sort((x,y)=>x[0]-y[0]||x[1]-y[1]);
  const kit = other.replace("Piano","Drum Kit").replace("D4:5/4","D4:5/4(vel=50)");
  const two = score+"\n"+kit;
  const louder = strengthenBars(strengthenBars(two,2,4,10).source,2,4,10).source;
  assert.deepEqual(vel(louder),vel(two).map(([t,at,k,v])=>[t,at,k,at>=bar && at<3*bar ? Math.round(v*1.2) : v]));
  assert.deepEqual(vel(strengthenBars(strengthenBars(louder,2,4,-10).source,2,4,-10).source),vel(two));
  // 全体を選んで戻すと、書いた物も元どおり。
  assert.equal(strengthenBars(strengthenBars(two,1,5,10).source,1,5,-10).source,two);
  let top = two;
  assert.throws(()=>{ for (;;) top = strengthenBars(top,1,5,10).source; },/これ以上強く/);
  assert(vel(top).every(n=>n[3]===127));
  // 上限まで強くしてから戻しても、音どうし、パートどうしの差はつぶれない。
  let back = top;
  while (parse(back).tracks.some(t=>t.places.some(q=>q.velocity!=null))) back = strengthenBars(back,1,5,-10).source;
  assert.deepEqual(vel(back),vel(two));
  let soft = two;
  assert.throws(()=>{ for (;;) soft = strengthenBars(soft,1,5,-10).source; },/これ以上弱く/);
  while (parse(soft).tracks.some(t=>t.places.some(q=>q.velocity!=null))) soft = strengthenBars(soft,1,5,10).source;
  assert.deepEqual(vel(soft),vel(two));
  assert.throws(()=>strengthenBars(two,1,5,10,{manual:["Low"]}),/Low.*固定/);
  assert.throws(()=>strengthenBars(blank,1,5,10),/ありません/);
}
// 長い曲で待たせないよう、パートが増えても読み直しを増やさない。
{
  const many = "tempo 120\nmeter 4/4\n"+Array.from({length:20},(_,i)=>
    score.slice(score.indexOf("track ")).replace("Track_01","P"+i).replace("use part1","use part1\n  at bar 5 use part1")).join("\n");
  const before = readCount();
  const next = shiftBars(many,2,7,1);
  const reads = readCount()-before;
  const old = parse(many), now = parse(next.source);
  for (const [i,t] of old.tracks.entries()) {
    const line = x=>x.places.flatMap(q=>q.clip.notes.map(n=>q.start+n.start)).sort((a,b)=>a-b);
    assert.deepEqual(line(now.tracks[i]),line(t));
  }
  const sound = p=>p.plan.notes.map(n=>[n.start,n.track??n.lane??0,n.pitch,n.len].join()).sort();
  const wanted = old.plan.notes.map(n=>({...n,pitch:n.pitch+(n.start>=bar && n.start<6*bar ? 1 : 0)}));
  assert.deepEqual(sound(now),sound({plan:{notes:wanted}}));
  assert.ok(reads<=6,"read "+reads+" times");
}
console.log("shift-bars OK (1000 ranges + 1000 performances)");

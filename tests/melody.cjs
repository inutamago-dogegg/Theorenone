const assert = require("node:assert/strict"), fs = require("node:fs");
const read = name => fs.readFileSync("src/"+name+".js","utf8");
const app = read("app");
const {parse,blank,melodyScore,melodyEnd,melodyRange} = new Function(
  ["feel-model","language","pattern","functions","model","melody"].map(read).join("\n")+
  "\n"+app.slice(app.indexOf("function unique("),app.indexOf('for (let id of ["add"'))+
  "\nreturn {parse,blank,melodyScore,melodyEnd,melodyRange}")();
let result;
const worker = {postMessage(data) { result = data; }};
new Function("self",read("analysis"))(worker);
const rate = 44100;
function inspect(left,method="melody") {
  worker.onmessage({data:{left,right:left,method}});
  return result;
}
function sing(pitches,hold=.36,wobble=0) {
  let phase = 0;
  return Float32Array.from({length:rate*pitches.length/2},(_,i) => {
    const t = i/rate, pitch = pitches[Math.floor(t*2)];
    if (!pitch || t%0.5 >= hold) return 0;
    phase += 2*Math.PI*440*2**((pitch-69+wobble*Math.sin(32*t))/12)/rate;
    return .4*Math.sin(phase);
  });
}
const scale = Array.from({length:16},(_,i) => 60+i);
const audio = sing(scale), {notes,polyphonic} = inspect(audio);
assert.equal(polyphonic,false);
assert.deepEqual(notes.map(n=>n.pitch),scale);
notes.forEach((n,i) => {
  assert.ok(Math.abs(n.start/rate-i*.5)<.03);
  assert.ok(Math.abs((n.end-n.start)/rate-.36)<.05);
});
// 小さく録った旋律も、弾いて入れた音と同じくらいの強さで曲に入る。強弱の差は残る。
notes.forEach(n=>assert.ok(n.vel>=88 && n.vel<=96,n.vel));
const swell = audio.map((v,i)=>v*(i<rate*4 ? .5 : 1));
const near = inspect(swell).notes.map(n=>n.vel), far = inspect(swell.map(v=>v*.1)).notes.map(n=>n.vel);
near.forEach((v,i)=>{
  assert.ok(Math.abs(v-(i<8 ? 73 : 96))<=6,v);
  assert.ok(Math.abs(v-far[i])<=1);
});
const bpm = inspect(audio,"energy").bpm;
assert.ok(Math.abs(bpm-120)<1,bpm);
const original = blank.replace("120","90"), song = parse(original);
const score = melodyScore(song,song.tracks[0],4100,240,notes,bpm);
const added = parse(score.text);
assert.equal(added.tracks.length,1);
assert.equal(added.tracks[0].places.length,1);
assert.equal(added.plan.bpm,120);
assert.equal(added.plan.notes.length,16);
assert.equal(added.plan.notes[0].start,3840);
assert.ok(score.text.includes("played="));
const gap = inspect(sing([69,null,72],.32,.12)).notes;
assert.deepEqual(gap.map(n=>n.pitch),[69,72]);
assert.ok(Math.abs(gap[1].start/rate-1)<.03);
const uncertain = melodyScore(song,song.tracks[0],0,240,gap,null);
assert.equal(parse(uncertain.text).plan.bpm,90);
assert.match(uncertain.message,/そのまま/);
const changing = parse(blank.replace("meter","tempo_at 960 1000000\nmeter").replace("bars 4","bars 4\n    at 0/3840 C4:240/3840(vel=75)"));
const placed = melodyScore(changing,changing.tracks[0],0,240,
  [{start:0,end:rate,pitch:66,vel:88},{start:rate,end:2*rate,pitch:67,vel:90}],90);
const plan = parse(placed.text).plan;
assert.equal(plan.bpm,120);
assert.deepEqual(plan.notes.filter(n=>n.track===1).map(n=>[n.start,n.len]),[[0,1440],[1440,960]]);
// 鼻歌: 少し前後に揺れる出だし、下からのしゃくり上げ、歌い出す前の間。速さが決まり、歌い出しが小節の頭に来る。
{
  const tune=[[0,.5,64],[.5,.5,67],[1,1.5,69],[2.5,.5,67],[3,1,64],[4,.5,62],[4.5,.5,64],[5,2,65],[7,.5,64],[7.5,.5,62],[8,.5,64],[8.5,.5,67],[9,1.5,72],[10.5,.5,71],[11,1,67],[12,.5,69],[12.5,.5,67],[13,3,64]];
  const beat=60/96, pcm=new Float32Array(rate*12);
  let phase=0;
  tune.forEach(([at,len,pitch],k)=>{
    const from=Math.round((.3+at*beat+[.02,-.025,.01,-.015][k%4])*rate), to=from+Math.round(len*beat*.92*rate);
    for (let i=from;i<to;i++) {
      const t=(i-from)/rate, now=pitch+[.2,-.2,0][k%3]+.25*Math.sin(34*t)*Math.min(1,t*4)-1.2*Math.exp(-t*30);
      phase+=2*Math.PI*440*2**((now-69)/12)/rate;
      pcm[i]=.3*Math.min(1,t/.04,(to-i)/rate/.05)*(Math.sin(phase)+.4*Math.sin(2*phase));
    }
  });
  const heard=inspect(pcm), hummed=melodyScore(song,song.tracks[0],0,240,heard.notes,inspect(pcm,"energy").bpm);
  const made=parse(hummed.text).plan;
  assert.equal(made.bpm,96);
  assert.deepEqual(made.notes.map(n=>[n.start/960,n.pitch]),tune.map(([at,,pitch])=>[at,pitch]));
}
const drums = parse(blank.replace("Piano","Drums"));
assert.equal(melodyScore(drums,drums.tracks[0],0,240,gap,null).index,1);
let seed=42;
for (const pcm of [new Float32Array(rate),Float32Array.from({length:rate},()=> (seed=seed*16807%2147483647)/2147483647-.5),
  Float32Array.from({length:rate},(_,i)=>[330,440,554].reduce((a,f)=>a+.2*Math.sin(2*Math.PI*f*i/rate),0))]) {
  const data = inspect(pcm);
  assert.throws(()=>melodyScore(song,song.tracks[0],0,240,data.notes,null,data.polyphonic),/単音/);
}
const long = new Float32Array(rate*70);
long.set(audio);
long.set(audio,61*rate);
assert.equal(melodyEnd(long.length),60*rate);
assert.equal(inspect(long.subarray(0,melodyEnd(long.length))).notes.length,16);

// Exercise the app's history push and undo handler without drawing the editor.
const undo = new Function("src","next",`
  let past=[],future=[],joined=null,showA=false,lastDrumEdit=null,record=true;
  ${app.slice(app.indexOf("if (next !== src && record)"),app.indexOf("if (original === null && src !== next)"))}
  src=next;
  function update(text,record){if(record!==false) throw Error(); src=text}
  function click(id,fn){fn()}
  ${app.slice(app.indexOf('click("undo",'),app.indexOf('click("redo",'))}
  return src;`);
assert.equal(undo(original,score.text),original);
assert.equal(undo(changing.lines.join("\n"),placed.text),changing.lines.join("\n"));
for (const [reverse,stretch,shift] of [[0,100,0],[1,100,0],[0,150,5],[1,50,-3]]) {
  const text=original.replace("  mix","  region "+"a".repeat(32)+" 4173 22050 88200 0 0 "+reverse+" 100 "+stretch+" "+shift+"\n  mix");
  const source=parse(text), part=source.tracks[0], r=part.regions[0];
  const range=melodyRange({length:audio.length,numberOfChannels:1,getChannelData:()=>audio},r);
  const heard=inspect(range.getChannelData(0)).notes;
  const converted=melodyScore(source,part,r.start,240,heard,null,false,r);
  const output=parse(converted.text).plan;
  assert.equal(output.bpm,90);
  assert.equal(output.regions.length,1);
  assert.deepEqual(output.notes.map(n=>n.pitch),(reverse?[64,63,62,61]:[61,62,63,64]).map(p=>p+shift));
  output.notes.forEach((n,i)=>{
    assert.equal(n.track,1);
    assert.ok(Math.abs(n.start-(4173+(i*.5+(reverse ? .14 : 0))*1440*stretch/100))<.04*1440*stretch/100);
    assert.ok(Math.abs(n.len-.36*1440*stretch/100)<.05*1440*stretch/100);
  });
  assert.equal(undo(text,converted.text),text);
}
// 録音だけの曲は録音の速さに合わせ、ほかに音や録音があれば速さを変えない。
const strip="  region "+"a".repeat(32)+" 0 0 "+audio.length+" 0 0 0 100 100 0\n  mix";
const alone=parse(original.replace("  mix",strip)), only=alone.tracks[0];
const matched=melodyScore(alone,only,0,240,notes,120,false,only.regions[0]);
assert.equal(parse(matched.text).plan.bpm,120);
assert.deepEqual(parse(matched.text).plan.notes.map(n=>n.start),scale.map((_,i)=>i*480*2));
assert.equal(parse(matched.text).tracks[1].name,"Melody");
const slow=parse(original.replace("  mix",strip.replace("100 100 0","100 200 0")));
assert.equal(parse(melodyScore(slow,slow.tracks[0],0,240,notes,120,false,slow.tracks[0].regions[0]).text).plan.bpm,60);
const both=parse(original.replace("  mix",strip.replace("\n  mix","\n"+strip)));
assert.equal(parse(melodyScore(both,both.tracks[0],0,240,notes,120,false,both.tracks[0].regions[0]).text).plan.bpm,90);
console.log("melody OK");

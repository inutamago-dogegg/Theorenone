const fs=require("node:fs"), assert=require("node:assert/strict");
const {create,verifyMidi}=require("./own-songs.cjs");
const source=name=>fs.readFileSync(require("node:path").join(__dirname,"../src",name+".js"),"utf8");
const {timeline,parse,trackText,noteText}=new Function(
  ["language","pattern","functions","model"].map(source).join("\n")+
  "\nreturn {timeline,parse,trackText,noteText}")();
const {full,short,wave}=create();
for (const song of [full,short]) {
  const data=verifyMidi(song.file,song);
  const lines=["tempo 120","meter 4/4","midi_controls"];
  for(const [t,ch,kind,k,v] of data.controls) lines.push(["midi_event",t,ch+1,kind,k,v].join(" "));
  for(const {tick,us} of data.tempos) lines.push("tempo_at "+tick+" "+us);
  for(const ch of [0,1]) {
    const notes=data.notes.filter(n=>n.ch===ch).map(noteText);
    lines.push(trackText("Part_"+ch).replace("bars 4",["bars "+Math.ceil(data.end/3840),"span "+data.end,...notes].join("\n    ")));
  }
  const {plan}=parse(lines.join("\n"));
  assert.equal(plan.end,song.end);
  assert.deepEqual(plan.controls.slice().sort(),song.controls.slice().sort());
  assert.deepEqual(plan.notes.map(n=>[n.start,n.start+n.len,n.track,n.pitch,n.vel]).sort(),
    song.notes.map(n=>n.slice(0,5)).sort());
  const clock=timeline(plan);
  assert.equal(Math.round(clock.seconds(data.end)*1e6),song.us);
  for (const [start,end,,,,on,off] of song.notes) {
    assert.equal(Math.round(clock.seconds(start)*1e6),on);
    assert.equal(Math.round(clock.seconds(end)*1e6),off);
  }
}
const performanceRow=n=>n.slice(2);
assert.deepEqual(short.notes.map(performanceRow),full.notes.slice(0,short.notes.length).map(performanceRow));
const bytes=fs.readFileSync(wave.file);
assert.equal(bytes.toString("ascii",0,4),"RIFF");
assert.equal(bytes.toString("ascii",8,16),"WAVEfmt ");
assert.equal(bytes.toString("ascii",36,40),"data");
assert.equal(bytes.readUInt32LE(24),44100);
assert.equal(bytes.readUInt16LE(22),2);
assert.equal(bytes.readUInt16LE(34),16);
assert.equal(bytes.readUInt32LE(40),wave.frames*4);
assert.equal(bytes.length,44+wave.frames*4);
const channel=ch=>Float32Array.from({length:wave.frames},(_,i)=>bytes.readInt16LE(44+i*4+ch*2)/32768);
const left=channel(0),right=channel(1);
assert(left.some((x,i)=>x!==right[i]));
let result;
const self={postMessage(value){result=value}};
new Function("self",source("analysis"))(self);
self.onmessage({data:{left,right}});
const {bpm,offset,root,meter,downbeat}=result;
self.onmessage({data:{left,right,harmony:{bar:wave.rate*240/wave.bpm,offset:wave.rate*wave.offset}}});
const chords=result.map(g=>g.symbol);
console.log({bpm,offset,root,meter,downbeat,chords});
assert.deepEqual(chords,wave.chords);
assert.equal(bpm,wave.bpm);
assert(Math.abs(offset-wave.offset)<=.03);
assert.equal(meter,4);
assert.equal(downbeat,0);
assert.equal(root,wave.root);
console.log("own songs OK");

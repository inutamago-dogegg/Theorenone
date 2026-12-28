const assert=require("node:assert/strict"), fs=require("node:fs");
const BassLine=Function(fs.readFileSync("src/bass-line.js","utf8")+"\nreturn BassLine")();
const B=960, grid={at:b=>b*4*B,position:t=>({bar:Math.floor(t/4/B)}),number:t=>t/4/B};
const chord=(start,end,root,tones)=>({start:start*B,end:end*B,root,tones});
const chords=[chord(0,4,9,[9,0,4,7]),chord(4,8,5,[5,9,0]),chord(8,10,0,[0,4,7]),chord(10,12,7,[7,11,2]),chord(12,13,4,[4,7,11]),chord(13,16,11,[11,2,5])];
const kicks=[0,1.5,2.5,4,5.5,6,8,9.5,10.5,15].map(b=>({start:b*B,vel:100})), snares=[1,3,5,7,9,11,13,15].map(b=>({start:b*B}));
const made={};
for (const id of Object.keys(BassLine.patterns)) {
  const notes=made[id]=BassLine.notes({chords,kicks,snares,grid},id).sort((a,b)=>a.start-b.start);
  for (const [i,n] of notes.entries()) {
    const c=chords.find(c=>n.start>=c.start && n.start<c.end);
    assert(n.len>=60 && n.start+n.len<=c.end && n.pitch>=28 && n.pitch<=52 && n.vel>0 && n.vel<128,id+i);
    if (i) assert(notes[i-1].start+notes[i-1].len<=n.start,id+" は重ならない "+i);
    assert(Number.isInteger(n.start) && Number.isInteger(n.len),id);
  }
  // どの和音も、頭はその和音のルートから始まる。
  for (const c of chords) assert.equal(notes.find(n=>n.start===c.start).pitch%12,c.root,id);
  if (id!=="hold") assert(new Set(notes.map(n=>n.vel)).size>=3,id+" に強弱がある");
}
assert.equal(new Set(Object.values(made).map(n=>JSON.stringify(n))).size,5);
for (const k of kicks) assert(made.kick.some(n=>n.start===k.start));
for (const n of made.kick) assert(!snares.some(s=>s.start>n.start && s.start<n.start+n.len));
assert(!made.drive.some(n=>n.start===3*B) && made.drive.some(n=>n.start===3.5*B));
// ドラムがなくても作れる。
assert(BassLine.notes({chords,grid},"kick").length===chords.length);
console.log("bass-line OK");

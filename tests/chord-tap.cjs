const assert=require("node:assert/strict");
const read=f=>require("node:fs").readFileSync("src/"+f+".js","utf8");
const studio=read("studio"), input=read("listening");
const part=(a,b)=>input.slice(input.indexOf(a),input.indexOf(b,input.indexOf(a)));
const {blank,parse,meterGrid,run}=Function(["feel-model","language","pattern","functions","model",
  "volume-move","volume-line","bar-names","repeat-notes","repeat-changes","repeat-model","range-model",
  "restore-bars","song-changes","clip-edit","chord-rhythm","chord-model","chord-tap"].map(read).join("\n")+
  "\n"+studio.slice(studio.indexOf("const placeDefaults"),studio.indexOf("function transformPanel"))+`
  let model,src,p,c,playing,tick,anchor,writing,stepping;
  const ti=0,pi=0,showA=false,songIdentity=1,loop=true,box={tapMode(){},toPlayhead(){}},$=()=>box;
  const ctx={currentTime:0},speed={tick:t=>t*1000,seconds:t=>t/1000};
  const playbackBus={position:t=>speed.tick(t-anchor)},liveKeys=new Map();
  const past=[],entered=[],heard=[],repeatSelection=new Set();
  const step=()=>120,inputLength=()=>960,requestAnimationFrame=()=>1,cancelAnimationFrame=()=>{};
  function preview(pitches){heard.push(pitches)}
  function releaseKey(k){liveKeys.delete(k)}
  function msg(m){throw Error(m)}
  async function start(a,b,d,e,tap){box.tap=tap;playing=true;anchor=1;tick=0}
  function stop(){box.tap.finish();playing=false}
  function update(text,record){
    if(record) past.push(src);
    src=text;model=parse(src);p=model.tracks[0].places[0];c=p.clip;return true;
  }
  ${part("function snapped(","function resetInput(")}
  ${part("box.writeVoice=","function insert(")}
  ${part("box.playIn=(pitch","const pads=")}
  FeelModel.contextTime=(_,ms)=>ms/1000;
  function run(text,events,grid,rest){
    past.length=heard.length=0;
    update(text,false);
    if(grid) model.grid=grid;
    const s=ChordModel.open(src,model,{ti,pi,a:0,b:960});
    if(!ChordTap.state(s)) return {history:0,heard:[]};
    ChordTap.begin(s,()=>{});
    const keys=new Map();
    for(const [time,key,vel] of events){
      tick=Math.max(0,time);ctx.currentTime=1+time/1000;
      if(vel) keys.set(key,box.playIn(key,vel,true,false,time+1000));
      else keys.get(key)?.();
    }
    ChordTap.end();
    if(rest) {
      const fill=ChordTap.rest();
      if(fill) update(fill(),true);
    }
    const result={notes:c.notes,heard:heard.slice(),history:past.length};
    if(past.length){
      const redo=src,before=past.pop();
      result.undo=box.undoInput(before) && before===text;
      update(before,false);update(redo,false);
      result.redone=c.notes;
    }
    return result;
  }
  return {blank,parse,meterGrid,run};`)();
const chord=(start,len,pitches=[60,64,67])=>pitches.map(pitch=>
  "    at "+start+"/3840 "+({60:"C4",64:"E4",67:"G4"}[pitch])+":"+len+"/3840(vel=88)").join("\n");
const song=notes=>blank.replace("bars 4","bars 4\n"+notes);
const text=song(chord(0,11520));
const r=run(text,[[3860,40,90],[3861,41,80],[3900,41],[4180,40],[4320,43,104],[4800]]);
assert.equal(r.history,1);
assert(r.undo);
assert.deepEqual(r.redone,r.notes);
assert.deepEqual(r.heard,[[60,64,67],[60,64,67]]);
assert.deepEqual(r.notes.filter(n=>n.pitch===60).map(n=>[n.start,n.len,n.vel,n.played??0]).sort((a,b)=>a[0]-b[0]),
  [[0,3840,88,0],[3840,320,90,20],[4320,480,104,0],[7680,3840,88,0]]);
for(const grid of [meterGrid(3,4,[]),meterGrid(6,8,[]),meterGrid(4,4,[[3840,3,8]])]){
  const end=grid.at(3);
  const result=run(text,[[end-120,1,90],[end+120,1]],grid);
  assert.equal(result.notes.find(n=>n.vel===90).len,120);
}
assert.equal(run(text,[[12000,1,70]]).history,0);
assert.equal(run(text,[[-300,1,80],[-200,1]]).history,0);
const gap=run(song(chord(0,960)+"\n"+chord(1920,960)),[[480,1,90],[1500,1],[1600,2,80]]);
assert.equal(gap.heard.length,1);
assert(gap.notes.every(n=>n.len===480));
const skipped=run(text,[[0,1,90],[240,1],[7680,2,100],[8040,2]]);
assert.equal(skipped.notes.filter(n=>n.start===3840 && n.len===3840 && n.vel===88).length,3);
assert.deepEqual(run(song(chord(0,240,[60])+"\n"+chord(720,240,[64])),[[0,1,90]]).heard,[]);
assert.equal(run(text,[[0,1,90],[800,2,80],[960,2]]).notes.find(n=>n.start===0).len,800);
const same=run(text,[[0,1,90],[12,1],[40,2,100],[480,3,80],[600,3]]);
assert.equal(same.notes.filter(n=>n.start===0).length,3);
assert(same.notes.every(n=>n.len>0 && (n.start || n.len===440)));
const up=song([60,64,67,60].map((p,i)=>chord(i*480,480,[p])).join("\n"));
assert.deepEqual(run(up,[[-40,5,99],[2100,5]]).heard,[[60,64,67]]);
const shared=text.replace("use part1","use part1\n  at bar 5 use part1");
assert.equal(run(shared,[[0,2,85],[200,2]]).notes.filter(n=>n.vel===85).length,3);
// 1小節だけ叩くと、残りの和音にも、和音の高さのまま同じ刻みと強さが付く。
const chords=song(chord(0,3840)+"\n"+chord(3840,3840,[64,67])+"\n"+chord(7680,3840));
const rest=run(chords,[[0,1,100],[400,1],[1440,2,70],[1900,2]],undefined,true);
const lead=rest.notes.filter(n=>n.pitch===64).map(n=>[n.start,n.vel]).sort((a,b)=>a[0]-b[0]);
assert.deepEqual(lead,[0,1,2].flatMap(b=>[[b*3840,100],[b*3840+1440,70]]));
assert.deepEqual([...new Set(rest.notes.filter(n=>n.start>=3840 && n.start<7680).map(n=>n.pitch))].sort(),[64,67]);
assert.equal(rest.history,2);
// 自分で刻みを付けてある小節から先は、叩いた刻みで消さない。
const mine=song(chord(0,3840)+"\n"+chord(3840,3840)+"\n"+[0,960,2400].map(at=>chord(7680+at,400)).join("\n"));
const own=run(mine,[[0,1,100],[400,1]],undefined,true).notes;
assert(own.some(n=>n.start===3840 && n.vel===100));
assert.deepEqual([...new Set(own.filter(n=>n.start>=7680).map(n=>[n.start-7680,n.len,n.vel].join()))].sort(),["0,400,88","2400,400,88","960,400,88"]);
console.log("chord tap OK");

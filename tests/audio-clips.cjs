const assert=require("node:assert/strict"), fs=require("node:fs");
const read=n=>fs.readFileSync("src/"+n+".js","utf8");
const code=["language","pattern","functions","model","volume-move","volume-line",
  "repeat-notes","repeat-changes","repeat-model","range-model","fade-bars","audio-clips"].map(read).join("\n");
const studio=read("studio").match(/function regionText[\s\S]*?\n}/)[0];
const {parse,blank,trackText,timeline,AudioClips:A,repeatBars,rangeEditor,fadeBars,regionText}=
  Function(code+"\n"+studio+"\nreturn {parse,blank,trackText,timeline,AudioClips,repeatBars,rangeEditor,fadeBars,regionText}")();
const id="a".repeat(32);
const score=(params)=>blank.replace("  mix","  region "+id+" "+params+"\n  mix");
const source=score("0 50 352800"), song=parse(source), r=song.plan.regions[0], tm=timeline(song.plan);
const edit=(op,at,item=r)=>A.change(tm,item,op,at,400000)[0];
assert.equal(edit("move",37).start,37);
assert.equal(edit("left",960).offset,22100);
assert.equal(edit("left",0,edit("left",960)).length,r.length);
assert.equal(edit("right",960).length,22050);
assert.equal(edit("right",24000).length,399950);
assert.equal(A.change(tm,r,"duplicate")[1].start,15360);
assert.deepEqual(A.change(tm,r,"delete"),[]);
const variable="tempo_at 3840 600000\nmeter_at 3840 3/4\n"+score("0 50 352800 0 0 1 80 150 2");
const v=parse(variable), clock=timeline(v.plan);
for (const [s,time,at] of [[song,tm,997],[v,clock,v.grid.at(3)]]) {
  const item=s.plan.regions[0], [l,h]=A.change(time,item,"split",at);
  assert.equal(A.frames(l),Math.floor(time.seconds(at)*44100));
  assert.equal(A.frames(l)+A.frames(h),A.frames(item));
  assert.equal(l.length+h.length,item.length);
  const [a,b]=item.reverse?[h,l]:[l,h];
  assert.equal(a.offset,item.offset);
  assert.equal(a.offset+a.length,b.offset);
  assert.equal(b.shift,item.shift);
}
assert.throws(()=>A.change(clock,v.plan.regions[0],"split",1),/標本/);
const spans=s=>parse(s).plan.regions.map(x=>[x.start,x.offset,x.length]);
assert.deepEqual(spans(repeatBars(source,2,3)),[[0,50,176400],[7680,88250,88200],[11520,176450,176400]]);
assert.deepEqual(spans(rangeEditor()(source,"delete",2,3).source),[[0,50,88200],[3840,176450,176400]]);
assert.deepEqual(parse(fadeBars(score("0 0 264600 0 0 0 100 200 0"),5,6).source).tracks[0].automation.map(p=>p.tick),[15360,19199,19200]);
const app=read("app");
const undo=Function("parse","source",`
let model=parse(source),src=source,past=[],future=[],showA=false,ti=0,tr=model.tracks[0],
  original="A",tick=0,editReadCache={},lastDrumEdit,callback,codexJob=null;
const noop=()=>{},click=(id,fn)=>callback=fn,$=()=>({}),noteGroup={clear:noop},takeRail={changed:noop},
  markSong=noop,songVolumeOnly=()=>false,mapPosition=()=>0,AudioLanes={clear:noop},persist=noop,draw=noop,refresh=noop;
`+app.slice(app.indexOf("function update("),app.indexOf('click("redo"'))+`
return rows=>{edit(lines=>lines.splice(tr.regions[0].row,1,...rows));const changed=src;callback();return [changed!==source,src===source,past.length]}`)(parse,source);
for(const op of ["move","split","delete","duplicate","left","right"])
  assert.deepEqual(undo(A.change(tm,r,op,960).map(x=>"  "+regionText(x))),[true,true,0]);

// Hold only peak summaries during editing, just as the arrangement does.
const large=require("./large-song.cjs"), base=large.longSong({trackText});
const cache=new Map();
let withAudio=base;
for(let i=0;i<4;i++) {
  const key=String(i).repeat(32), length=300*44100;
  const channels=[new Float32Array(length),new Float32Array(length)];
  channels[1][length-1]=0.75;
  cache.set(key,A.peaks({numberOfChannels:2,getChannelData:j=>channels[j]}));
  assert.equal(cache.get(key).values.at(-1),0.75);
  withAudio+="\n"+trackText("Audio"+i).replace("  mix","  region "+key+" 0 0 "+length+"\n  mix");
}
const results={notes:[],audio:[]}, sessions={notes:{},audio:{}};
for(let i=0;i<11;i++) for(const key of i%2?["notes","audio"]:["audio","notes"]) {
  const s=key==="notes"?base:withAudio;
  const next=i%2?s:s.replace("at 0/3840","at 120/3840");
  const start=performance.now(), m=parse(next,sessions[key]);
  for(const x of m.plan.regions) assert.equal(cache.get(x.id).length,x.length);
  if(i>1) results[key].push(performance.now()-start);
  assert.deepEqual(m.plan.regions,parse(next).plan.regions);
}
large.report(results);

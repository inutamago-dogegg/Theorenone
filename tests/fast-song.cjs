const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = path => fs.readFileSync(path,"utf8");
for (const file of fs.readdirSync("src",{recursive:true})) {
  if (/\.(js|html|css)$/.test(file)) assert.ok(!read("src/"+file).includes(":has("),file);
}
const fixture = require("./long-song.js").toString();
const source = Function(fixture.slice(fixture.indexOf("const names"),fixture.indexOf("const out"))+"return s")();
const app = read("src/app.js");
const extract = name => app.split("function "+name+"(")[1].split(/\n}\r?\n/)[0];
const code = ["clip-shape","language","pattern","functions","model","volume-move","volume-line","song-lanes"]
  .map(name=>read("src/"+name+".js")).join("\n");
const {parse,build,full} = Function(code+`
let model, barWidth=90, trackWidth=275;
const drumTrack=t=>drumPart(model,t), trackPaint=i=>model.tracks[i].meta?.color ?? i;
function trackLabel(${extract("trackLabel")}
}
function trackIntent(${extract("trackIntent")}
}
function build(song,previous) {
  model=song;
  let count=0, headers=0;
  const rows=song.tracks.map((t,i)=>{
    const old=previous?.[i], next=songLanes.material(t,i,old);
    if (old?.key!==next.key) headers++;
    songLanes.reconcile(old?.clips ?? [],next.clips,item=>{
      count++;
      return '<div class="clip" style="left:'+item.left+'px;width:'+item.width+'px'+item.shape+'">'+item.place.name+'</div>';
    });
    return next;
  });
  return {rows,count,headers};
}
function full(song) {
  model=song;
  return song.tracks.map(t=>t.places.map(q=>
    '<div class="clip" style="left:'+(trackWidth+q.start/song.bar*barWidth)+'px;width:'+
    Math.max(2,(q.stop-q.start)/song.bar*barWidth-2)+'px'+
    clipShape.style(q,barWidth/song.bar,drumTrack(t))+'">'+q.name+'</div>').join("")).join("");
}
return {parse,build,full}
`)();
const longSong=parse(source);
const first=build(longSong);
assert.equal(first.count,1600);
const changed=source.replace("at 0/8 C3","at 0/8 E3");
const result=build(parse(changed),first.rows);
assert.equal(result.count,5);
assert.equal(result.headers,0);
const volume=build(parse(source.replace("mix 60","mix 61")),first.rows);
assert.equal(volume.count,0);
assert.equal(build(parse(source),result.rows).count,5);
const view=rows=>rows.map(r=>[r.key,r.color,r.clips.map(c=>[c.box,c.memo,c.overlap])]);
assert.deepEqual(view(result.rows),view(build(parse(changed)).rows));
const seed=127012;
function randomSteps(seed) {
  let state=seed;
  return Array.from({length:100},()=> (state=(Math.imul(state,1664525)+1013904223)>>>0));
}
function editSong(s,n) {
  const parts=s.trimEnd().split("\ntrack ");
  const i=1+(n>>>8)%(parts.length-1);
  let t=parts[i];
  const at="  at bar "+(1+4*((n>>>16)%6))+" use c"+(n%5);
  switch(n%8){
    case 0: t=t.replace(/at 0\/8 [A-G]/,"at 0/8 "+"ABCDEFG"[n%7]); break;
    case 1: t=t.replace(/mix \d+/,"mix "+(n%100)); break;
    case 2: t=t.replace(/\n}$/, "\n"+at+"\n}"); break;
    case 3: t=t.replace(/(  at bar .*\n)(  at bar .*\n)/,"$2$1"); break;
    case 4: if ((t.match(/at bar/g)||[]).length>1) t=t.replace(/  at bar .*\n/,""); break;
    case 5: t=t.replace(/^\w+/,"T"+n); break;
    case 6: if(parts.length>2) parts.splice(i,1); return parts.join("\ntrack ")+"\n";
    case 7: parts.push(t.replace(/^\w+/,"X"+n)); break;
  }
  parts[i]=t;
  return parts.join("\ntrack ")+"\n";
}
const small=source.split("\ntrack ").slice(0,4).join("\ntrack ").replace(/  at bar (?![15] ).*\n/g,"");
let s=small, prior;
const steps=randomSteps(seed);
for(const [k,n] of steps.entries()){
  try {
    s=editSong(s,n);
    prior=build(parse(s),prior).rows;
    assert.deepEqual(view(prior),view(build(parse(s)).rows));
  } catch(e){console.error(seed,steps.slice(0,k+1));throw e;}
}
for(const [name,old] of [["full",null],["reuse",first.rows]]){
  const times=[];
  for(let i=0;i<4;i++){
    const start=performance.now(), song=parse(changed), mid=performance.now();
    if(old) build(song,old);
    else full(song);
    if(i) times.push([mid-start,performance.now()-mid]);
  }
  console.log(name,"parse / material + comparison + clip HTML ms",times,
    "median",[0,1].map(i=>times.map(t=>t[i]).sort((a,b)=>a-b)[1]));
}
if(process.argv.includes("--model-only")) return;
if(require("./app.cjs").standalone(module)) return;
// In the existing browser harness pass a loaded page. For each revision use three
// fresh pages and await require("./long-song.js")(page). Compare medians of both
// columns. Repeat with 3 tracks x 2 placements, record a Performance trace with
// CSS selector stats (body:has), layout, paint and frame gaps during live input.
const compare=async page=>{
  await page.evaluate(({small,steps,seed,fn})=>{
    const change=Function("return ("+fn+")")();
    if(!setSong(small,"fast")) throw Error("fixture");
    for(const [k,n] of steps.entries()){
      try {
        if(!update(change(src,n))) throw Error("edit");
        const arr=$("arr"), head=$("songHead").style.left;
        const i=n%model.tracks.length,j=(n>>>8)%model.tracks[i].places.length;
        const box=arr.querySelectorAll(".lane")[i].querySelectorAll(".clip")[j];
        box.setPointerCapture=()=>{};
        box.onpointerdown({button:0,pointerId:1});
        box.onpointerup();
        if(ti!==i || pi!==j || p!==model.tracks[i].places[j]) throw Error("selection");
        const html=arr.innerHTML;
        arr.replaceChildren();
        Object.assign(songLanes,createSongLanes());
        draw();
        if(head) $("songHead").style.left=head;
        if(arr.innerHTML!==html) throw Error("HTML");
      } catch(e){throw Error([seed,...steps.slice(0,k+1),e.message].join(" "));}
    }
  },{small,steps,seed,fn:editSong.toString()});
};
(async()=>{
  const browser=await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    await compare(page);
    assert.deepEqual(errors,[]);
    console.log("fast-song OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

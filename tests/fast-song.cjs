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
// Exercise the actual selection path with counters in place of DOM writes.
// A missing stub is an error, including any unexpected full lane rebuild.
const choose=Function("model","rows",`
let ti,pi,tr,p,c,gridNotes,gridClip,drumRows,selected=-1,playing=false;
const showA=false, original=null, noteGroup=new Set(), alternate=false;
let onlyHere=false, partRows, partsFrame, partsRange, partsCenter;
const showParts=true,showSelectedNotes=()=>{},requestAnimationFrame=()=>1;
const AudioLanes={clear(){}};
const liveEffects={visible:()=>false}, barWidth=90, trackWidth=275, seek=at=>{if(at!==p.start)throw Error("seek")};
const zoom=80,rowHeight=20,step=()=>240,noteKey=n=>n.key??n.row;
const pitchRow=n=>127-n,label=String,gridShift=()=>0,gridLabel=String,trackPaint=String,drumTrack=()=>false;
const comparisonPlace=()=>null,externalKit=()=>false,hasSteps=()=>false;
const noop=()=>{},compareNotes=noop,click=noop,paintFader=noop;
const transformPanel=noop,metaPanel=noop,fxPanel=noop,renderPanel=noop;
const soundPicker={sync:noop,attach:noop},trackLabel=t=>t.name;
const document={createElement:()=>({})};
${read("src/finish-tools.js")}
let stats;
function node(kind) {
  return {classList:{add(){stats[kind]++},remove(){stats[kind]++},toggle:noop},
    dataset:{},parentElement:{querySelector:()=>null},style:{setProperty:noop},querySelectorAll:()=>[],querySelector:()=>null,
    closest:()=>({after:noop}),append:noop,replaceChildren:noop,setAttribute:noop,remove:noop};
}
const nodes={}, $=id=>nodes[id]??=node();
rows.forEach(row=>{
  row.el={firstChild:node("rows")};
  row.clips.forEach(item=>item.box=node("clips"));
});
const grid=$("grid");
grid.querySelector=()=>({set outerHTML(v){stats.ruler++}});
Object.defineProperty(grid,"innerHTML",{set(v){
  stats.keys+=(v.match(/class="key"/g)||[]).length;
  stats.ruler++;
  nodes.noteLayer={set innerHTML(html){stats.notes+=(html.match(/data-row=/g)||[]).length}};
}});
Object.defineProperty($("inspect"),"innerHTML",{set(){stats.inspector++}});
$("inspect").querySelector=s=>s===".trackFooter"?{insertAdjacentHTML(){stats.fields++}}:null;
${read("src/song-lanes.js").replace("let rows = [], prefix", "let prefix")}
const beatBar=()=>0;
${["trackIntent","quickIntent","piano","select","syncParts"].map(name=>"function "+name+"("+extract(name)+"\n}").join("\n")}
${app.slice(app.indexOf("function inspect("),app.indexOf("function unique("))}
function draw(explicit){
  tr=model.tracks[ti]; p=tr.places[pi];
  gridClip=c=p.clip; gridNotes=c.notes;
  songLanes.draw(null,null,null,true);
  inspect(true);
  piano(String,explicit);
}
return (i,j,live=false)=>{
  stats={rows:0,clips:0,ruler:0,keys:0,notes:0,inspector:0,fields:0};
  playing=live;
  select(i,j);
  const parts=[...partRows.values()].flat();
  if (!parts.length || parts.some(n=>n.track===i || n.start<p.start || n.end>p.stop)) throw Error("parts");
  return [Object.values(stats),$("bar").value,$("phraseIntent").value,$("clipName").textContent];
};
`)(longSong,first.rows.map(row=>({clips:row.clips.map(()=>({}))})));
longSong.tracks[0].designs=[{from:1,to:4,values:["","","memo"]}];
assert.deepEqual(choose(0,0),[[1,1,1,128,32,1,1],1,"memo","c0"]);
assert.deepEqual(choose(0,1),[[0,2,1,0,32,0,0],5,"","c1"]);
assert.deepEqual(choose(0,11),[[0,2,1,0,0,0,0],45,"","c1"]);
assert.deepEqual(choose(1,11,true),[[2,2,0,0,32,1,1],45,"","c1"]);
assert.deepEqual(choose(1,11,true)[0],[0,0,0,0,0,0,0]);
assert.deepEqual(choose(0,0,true),[[2,2,1,0,32,1,1],1,"memo","c0"]);
console.log("selection counts OK");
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

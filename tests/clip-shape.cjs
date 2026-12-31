const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const code = ["clip-shape","language","pattern","functions","model","volume-move","volume-line"]
  .map(f=>fs.readFileSync(path.join(__dirname,"../src",f+".js"),"utf8")).join("\n");
const {parse,blank,clipShape} = Function(code+"\nreturn {parse,blank,clipShape}")();
const bar = 3840, scale = 90/bar;
const source = blank.replace("bars 4","bars 4\n    at 0/1 C4:1/4\n    at 1/1 D4:1/4");
const first = text => parse(text).tracks[0].places[0];
const shape = (text, zoom=scale) => clipShape.style(first(text),zoom,false);
const coords = s => [...s.matchAll(/M(\d+) ([\d.]+)h(\d+)/g)].map(m=>m.slice(1).map(Number));
const ys = s => coords(s).map(n=>n[1]);
assert.equal(shape(blank),"");
assert.equal(shape(blank.replace("  mix","  region "+"a".repeat(32)+" 3500 0 44100\n  mix")),"");
assert.deepEqual(ys(shape(source)),[7,5]);
assert.deepEqual(ys(shape(source.replace("D4","C4"))),[6,6]);
assert.deepEqual(ys(shape(source.replace("D4","C6"))),[12,0]);
assert.equal(shape(source),shape(source.replace("use part1","use part1 transpose=5")));
assert.deepEqual(ys(shape(source.replace("use part1","use part1 override=0:60:0=0:76:480:87"))),[0,12]);
assert.deepEqual(coords(shape(source.replace("use part1","use part1 scale=200"))),coords(shape(source,scale*2)));
assert.deepEqual(ys(shape(source.replace("bar 1 use part1","verse use part1 fill=loop")+
  "\narrangement {\n section verse 8bars\n section tail 2bars\n}")),[7,5,7,5]);
function fixture(pitches) {
  const place = {start:0,stop:bar*100};
  pitches.forEach((pitch,i)=>clipShape.add(place,{start:i,len:1,pitch}));
  return place;
}
const pattern = first("pattern beat {\n steps 4\n kick x.x.\n}\n"+blank.replace("mix 80","apply beat\n  mix 80"));
assert.equal(coords(clipShape.style(pattern,scale,true)).length,8);
const overlap = parse(source.replace("at bar 1 use part1","at bar 1 use part1\n  at bar 1 use part1 invert=60"));
assert.deepEqual(overlap.tracks[0].places.map(q=>ys(clipShape.style(q,scale,false))),[[7,5],[5,7]]);
const single = fixture([60]);
assert.deepEqual(coords(clipShape.style(single,scale,false)),[[0,6,9]],"頭の一打だけでも、端のつまみに隠れない");
assert.deepEqual(coords(shape(source.replaceAll(":1/4",":1/3840"))).map(n=>n[2]),[2,2]);
const drums = fixture([36,38,81,38]);
assert.deepEqual(ys(clipShape.style(drums,scale,true)),[12,6,0,6]);
const dense = fixture(Array.from({length:10000},(_,i)=>i%128));
for (const zoom of [1/bar,500/bar]) {
  const data = coords(clipShape.style(dense,zoom,false));
  assert.equal(data.length,10000);
  assert(data.every(([x,y,w])=>x>=0 && y>=0 && y<=12 && w>=2));
}

const song = blank.replace("bars 4","bars 1\n"+Array.from({length:16},(_,i)=>
  "    at "+i+"/16 "+"CDEFGABC"[i%8]+"4:1/16").join("\n"))
  .replace("at bar 1 use part1",Array.from({length:500},(_,i)=>"at bar "+(i+1)+" use part1").join("\n  "));
function old(q,zoom) {
  return q.clip.notes.map(n=>'<i style="left:'+(n.start/bar)*zoom+"px;width:"+
    Math.max(2,(n.len/bar)*zoom)+"px;top:"+(39-n.pitch/6)+'px"></i>').join("");
}
function median(values) { return values.sort((a,b)=>a-b)[Math.floor(values.length/2)]; }
function benchmark() {
  const places = parse(song).tracks[0].places;
  assert.equal(places.length,500);
  const samples = {old:[],fresh:[],cached:[]};
  function measure(key,fn) {
    const start = performance.now();
    const result = places.map(fn).join("");
    samples[key].push(performance.now()-start);
    assert(result.length>0);
  }
  for (let i=0;i<35;i++) {
    const zoom = 90+i%2;
    const before = ()=>measure("old",q=>old(q,zoom));
    if (i%2) before();
    for (const key of ["fresh","cached"]) measure(key,q=>clipShape.style(q,zoom/bar,false));
    if (!(i%2)) before();
  }
  for (const [key,values] of Object.entries(samples))
    console.log(key,median(values.slice(5)).toFixed(3),"ms / 500 clips x 16 notes");
}
if (process.argv.includes("--model-only")) {
  benchmark();
  return;
}
if (require("./app.cjs").standalone(module)) return;
(async()=>{
  const browser = await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage();
    await page.goto(require("./app.cjs").url);
    await page.waitForSelector("#arr .clip");
    for (const width of [980,1366]) {
      await page.setViewportSize({width,height:800});
      for (const theme of ["","moon","indigo","fire"]) {
        const times = await page.evaluate(async ({song,theme})=>{
          const root = document.documentElement;
          if (theme) root.dataset.theme=theme; else delete root.dataset.theme;
          src=song; model=parse(src);
          const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
          const times=[];
          for (let i=0;i<6;i++) {
            await frame();
            const start=performance.now();
            draw();
            void document.querySelector("#arr .clip").offsetHeight;
            await frame();
            times.push(performance.now()-start);
          }
          const boxes=document.querySelectorAll("#arr .clip");
          if (boxes.length!==500) throw Error("clip count");
          for (const height of [35,52]) {
            boxes[0].style.height=height+"px";
            const css=getComputedStyle(boxes[0],"::before");
            if (css.maskImage==="none" || parseFloat(css.height)<10) throw Error("missing shape");
          }
          return times;
        },{song,theme});
        console.log(width,theme,median(times.slice(1)),"ms including frame wait");
      }
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});


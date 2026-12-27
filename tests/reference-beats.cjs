const assert = require("node:assert/strict");
const src = require("node:fs").readFileSync("src/reference.js","utf8");
const {referenceGrid:grid,referenceBounds:bounds,referenceBar:bar,referenceBeatState:state} =
  new Function(src.slice(src.indexOf("function referenceGrid("),src.indexOf("function referencePanel("))+
    "return {referenceGrid,referenceBounds,referenceBar,referenceBeatState}")();
const song = {bpm:120,offset:0.1,meter:3,downbeat:1}, beat = grid(song);
assert.equal(beat.step,22050);
assert.deepEqual(bounds(5000,47000,90000,beat),[4410,48510]);
assert.deepEqual(bounds(47000,5000,90000,beat),[4410,48510]);
assert.deepEqual(bounds(5000,47000,90000,beat,true),[5000,47000]);
assert.deepEqual(bounds(5000,6000,90000,beat),[4410,26460]);
assert.deepEqual(bounds(-50,100,90000,beat),[4410,26460]);
assert.deepEqual(bounds(47000,60000,48510,beat),[26460,48510]);
assert.deepEqual(bounds(100,500,90000,grid({offset:0})),[100,500]);
assert.deepEqual(bar(26460,beat),{offset:0,bar:66150});
assert.deepEqual(bar(30000,beat),{offset:62610,bar:66150});
let current = state(), old = {}, next = {};
current.begin(old);
assert.equal(grid(current.song),null);
assert(current.accept(old,song));
assert.deepEqual(grid(current.song,{bpm:"60",meter:"4",offset:"0",downbeat:"0"}),
  {step:44100,meter:4,origin:0,accent:0});
current = state();
current.begin(next);
assert(!current.accept(old,song));
assert.equal(current.song,undefined);
assert(current.accept(next,song));
console.log("reference beats OK");

if (process.argv.includes("--model-only")) return;
if (require("./app.cjs").standalone(module)) return;
(async()=>{
  const browser = await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const p = await browser.newPage();
    await p.goto(require("./app.cjs").url);
    await p.click("#library");
    await p.evaluate(async()=>{
      const bytes = new ArrayBuffer(44+44100*8*2), v = new DataView(bytes);
      for (const [at,s] of [[0,"RIFF"],[8,"WAVEfmt "],[36,"data"]])
        [...s].forEach((c,i)=>v.setUint8(at+i,c.charCodeAt(0)));
      for (const [at,n] of [[4,bytes.byteLength-8],[16,16],[24,44100],[28,88200],[40,bytes.byteLength-44]])
        v.setUint32(at,n,true);
      for (const [at,n] of [[20,1],[22,1],[32,2],[34,16]]) v.setUint16(at,n,true);
      await $("refFile").openAudio(new File([bytes],"beats.wav"));
      for (const [id,n] of [["refTempo",120],["beatOffset",0.1]]) {
        $(id).value=n;
        $(id).oninput();
      }
    });
    const {x,y,width} = await p.locator("#waveform").boundingBox();
    await p.mouse.move(x+width*0.52,y+10);
    await p.mouse.down();
    await p.mouse.move(x+width*0.14,y+10);
    assert(Math.abs(await p.locator("#refSelection").evaluate(el=>parseFloat(el.style.left))-width*1.1/8)<2);
    await p.mouse.up();
    await p.waitForFunction(()=>$("metrics").textContent.includes("RMS"));
    assert.deepEqual(await p.evaluate(()=>["refStart","refEnd","refTempo","beatOffset"].map(id=>+$(id).value)),[1.1,4.1,120,0.1]);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
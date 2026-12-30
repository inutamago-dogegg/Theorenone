const assert = require("node:assert/strict");
const src = require("node:fs").readFileSync("src/reference.js","utf8");
const {referenceGrid:grid,referenceBounds:bounds,referenceHead:head,referenceBar:bar,referenceBeatState:state,harmonyInside:inside,harmonySymbols:split} =
  new Function(src.slice(src.indexOf("function referenceGrid("),src.indexOf("function referencePanel("))+
    "return {referenceGrid,referenceBounds,referenceHead,referenceBar,referenceBeatState,harmonyInside,harmonySymbols}")();
const song = {bpm:120,offset:0.1,meter:3,downbeat:1}, beat = grid(song);
assert.equal(beat.step,22050);
// 曲を通して聴く時は小節の頭、選んだ範囲なら範囲の頭の拍へ、弾いた音をそろえる。0.6秒が初めの小節の頭。
const seconds = (...a) => Math.round(head(...a)/441)/100;
assert.equal(seconds(0,beat),.6);
assert.equal(seconds(0,beat,2*44100),2.1);
assert.equal(seconds(0,beat,2.9*44100),3.6);
assert.equal(seconds(1.11*44100,beat),1.1);
assert.equal(seconds(1.35*44100,beat),1.35);
assert.equal(seconds(0,grid({bpm:120,offset:0,meter:4,downbeat:0})),0);
assert.equal(seconds(500,null),.01);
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
const guess = {a:0,b:1000,from:20,bar:100,symbols:split("F | C | G | Am | F | C | G | Am")};
const pick = (a,b)=>inside(guess,a,b)?.symbols.join(" ");
assert.equal(pick(0,1000),"F C G Am F C G Am");
assert.equal(pick(120,420),"C G Am");
assert.equal(pick(123,417),"C G Am");
assert.equal(pick(150,420),"G Am");
assert.equal(inside(guess,150,420).offset,70);
assert.equal(pick(130,190),undefined);
assert.equal(pick(120,1100),undefined);
assert.equal(inside(undefined,0,100),null);
assert.deepEqual(split("F C  G"),["F","C","G"]);
console.log("reference beats OK");

if (process.argv.includes("--model-only")) return;
if (require("./app.cjs").standalone(module)) return;
(async()=>{
  const browser = await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const p = await browser.newPage();
    await p.goto(require("./app.cjs").url);
    await require("./menu.cjs").press(p,"library");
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

    // 曲全体でコードを推定してから一部を選ぶと、和音の欄に小節ごとの推定が出る。
    await p.evaluate(async()=>{
      const rate=44100, bars=[[65,69,72],[60,64,67],[67,71,74],[69,72,76]], length=rate*16;
      const bytes=new ArrayBuffer(44+length*2), v=new DataView(bytes);
      for (const [at,s] of [[0,"RIFF"],[8,"WAVEfmt "],[36,"data"]]) [...s].forEach((c,i)=>v.setUint8(at+i,c.charCodeAt(0)));
      for (const [at,n] of [[4,bytes.byteLength-8],[16,16],[24,rate],[28,rate*2],[40,length*2]]) v.setUint32(at,n,true);
      for (const [at,n] of [[20,1],[22,1],[32,2],[34,16]]) v.setUint16(at,n,true);
      for (let i=0;i<length;i++) {
        const t=i/rate, beat=t%.5;
        const sum=bars[Math.floor(t/2)%4].reduce((s,k)=>s+Math.sin(2*Math.PI*440*2**((k-69)/12)*t),0);
        v.setInt16(44+i*2,sum*6000*Math.exp(-beat*2),true);
      }
      await $("refFile").openAudio(new File([bytes],"chords.wav"));
    });
    await p.waitForFunction(()=>$("metrics").textContent.includes("RMS"));
    await p.evaluate(()=>{ for (const [id,n] of [["refTempo",120],["beatOffset",0],["refBeats",4],["refAccent",0]]) { $(id).value=n; $(id).oninput(); } });
    await p.click("#bringTempo");
    assert.equal(await p.inputValue("#tempo"),"120");
    assert(await p.locator("#refGuess").isVisible());
    await p.click("#refGuess");
    await p.waitForFunction(()=>$("refHarmony").value);
    assert.equal(await p.inputValue("#refHarmony"),"F | C | G | Am | F | C | G | Am");
    await p.fill("#refHarmony","F | C | G7 | Am | F | C | G | Am");
    const w = await p.locator("#waveform").boundingBox();
    await p.mouse.move(w.x+w.width*2/16,w.y+10); await p.mouse.down();
    await p.mouse.move(w.x+w.width*8/16,w.y+10,{steps:3}); await p.mouse.up();
    await p.waitForFunction(()=>$("refHarmony").value==="C | G7 | Am");
    await require("./menu.cjs").press(p,"library");
    await p.click("#chordButton");
    await p.locator("#chordStrip button").first().click();
    for (const [i,name] of ["C","G7","Am"].entries()) {
      if (i) await p.keyboard.press("ArrowRight");
      assert.equal(await p.textContent("#chordRef"),"参考曲から推定したコード　"+name);
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
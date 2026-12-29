const assert=require("node:assert/strict");
const {stretchReference,referencePosition,rangeTitle}=require("../src/slow-reference.js");
const hz=44100;
function modelOnly() {
  for (const rate of [0.5,0.75]) {
    const n=hz*(rate===0.5 ? 301 : 3);
    const x=Float32Array.from({length:n},(_,i)=>Math.sin(2*Math.PI*i/100));
    const y=new Float32Array(Math.round(n/rate));
    for (const _ of stretchReference([x],[y],rate)) {}
    const live={a:6,b:10,loop:true,rate};
    assert.equal(referencePosition(live,6,4/rate),6);
    assert.equal(referencePosition(live,8,1),8+rate);
    assert.equal(referencePosition({...live,loop:false},8,7),10);
    if (rate===0.5) {
      assert.equal(y.length,2*n);
      assert.equal(referencePosition(live,6,4),8);
      assert.equal(referencePosition(live,6,8),6);
    }
    // Count positive crossings through joins at the start, middle and tail.
    for (const at of [0,Math.floor(y.length/2),y.length-hz]) {
      let crossings=0,previous;
      for (let i=at+1;i<at+hz;i++) {
        assert(Number.isFinite(y[i]));
        if (y[i-1]<=0 && y[i]>0) {
          if (previous) assert(Math.abs(i-previous-100)<=1,"period "+(i-previous));
          previous=i;
          crossings++;
        }
      }
      assert(Math.abs(crossings-441)<=1);
    }
  }
  assert.equal(rangeTitle({a:6*hz,b:10*hz}),"0:06〜0:10");
  // Exercise the existing keyboard entry path with reference playback only.
  const source=require("node:fs").readFileSync(require.resolve("../src/listening.js"),"utf8");
  const box={}, notes=[];
  const body=source.slice(source.indexOf("box.playIn="),source.indexOf("const pads="));
  require("node:vm").runInNewContext(body,{box,repeatSelection:{clear(){}},playing:false,canEnter:()=>true,
    position:960,chord:null,p:{},tick:3600,inputLength:()=>480,
    insert:n=>notes.push(n),advance(at){this.position=at;}});
  box.playIn(64,96,false,true)();
  assert.equal(notes[0].start,960);
  assert.equal(notes[0].len,480);
  console.log("slow reference: duration, period, cursor and range name OK");
}
if (process.argv.includes("--model-only")) {modelOnly(); return;}
if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    for (const width of [1366,980]) {
      const page=await browser.newPage({viewport:{width,height:800}});
      const errors=[];
      page.on("pageerror",e=>errors.push(e.message));
      await page.goto(require("./app.cjs").url);
      const control=async id=>{
        const el=page.locator("#"+id);
        if (!await el.isVisible()) await page.click("[popovertarget=refOverflow]");
        const box=await el.boundingBox();
        assert(box && box.x>=0 && box.x+box.width<=width,id);
        return el;
      };
      await page.locator("#soundPads button").first().click();
      await page.evaluate(async()=>{
        const wav=await request("wav",model.plan);
        window.testFile=new File([wav],"test.wav");
        await $("refFile").openAudio(window.testFile);
      });
      assert(await page.isDisabled("#keepRange"));
      await page.click("#listen");
      await (await control("refSpeed")).selectOption("50");
      await page.waitForFunction(()=>$("cancelSpeed").hidden && audition?.buffer.duration>1.99*+$("refEnd").value);
      await page.click("#stopRef");
      const wave=await page.locator("#waveform").boundingBox();
      await page.mouse.move(wave.x+wave.width*.1,wave.y+wave.height*.7);
      await page.mouse.down();
      await page.mouse.move(wave.x+wave.width*.7,wave.y+wave.height*.7);
      await page.mouse.up();
      await (await control("keepRange")).click();
      const name=page.getByLabel("範囲の名前",{exact:true});
      await name.fill("戻る所");
      await name.press("Enter");
      await name.waitFor({state:"hidden"});
      await (await control("keepRange")).click();
      assert.equal(await name.inputValue(),"戻る所");
      await name.press("Enter");
      await name.waitFor({state:"hidden"});
      const uuid=await page.evaluate(()=>{
        if (Moments.all().length!==1) throw Error("duplicate");
        return Moments.all()[0].uuid;
      });
      await page.click(".refMark");
      assert(await page.evaluate(()=>audition.loop && $("refSpeed").value==="50" &&
        Math.abs(audition.loopEnd-2*+$("refEnd").value)<.002));
      const expected=await page.evaluate(()=>{
        $("listening").moveInput(960);
        return {count:c.notes.length,code:document.querySelector("#soundPads [data-code]").dataset.code};
      });
      await page.keyboard.press(expected.code);
      // 繰り返しを聴きながら探した音は、置くまで曲に入らない。置いても繰り返しは続く。
      assert(await page.evaluate(count=>c.notes.length===count && audition?.loop,expected.count));
      await page.click("#placePlayed");
      assert(await page.evaluate(count=>c.notes.length===count+1 && c.notes.at(-1).start>=960 && audition?.loop,expected.count));
      assert(await page.locator(".refReadout").evaluate(row=>row.scrollWidth<=row.clientWidth));
      await (await control("refTone")).selectOption("low");
      await page.evaluate(()=>$("refOverflow").hidePopover());
      await (await control("alternate")).click();
      await page.waitForFunction(()=>alternate?.reference && audition && !audition.loop);
      await page.waitForFunction(()=>playing && !alternate?.reference);
      await page.click("#stopRef");
      await page.reload();
      await require("./menu.cjs").reveal(page,"refSpeed");
      await require("./menu.cjs").reference(page,uuid);
      await page.locator(".refMark").click();
      assert.equal(await page.innerText(".refMark"),"戻る所");
      assert(await page.evaluate(()=>audition.loop && $("refSpeed").value==="100"));
      assert.deepEqual(errors,[]);
      await page.evaluate(()=>Moments.remove(Moments.all()[0]));
      await page.close();
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

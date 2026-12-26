if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio"]});
  try {
    const page=await browser.newPage();
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.goto(require("./app.cjs").url);
    const score=()=>page.evaluate(()=>src);
    const key=k=>page.keyboard.press(k);
    const ruler=page.locator("#arr .ruler");
    const band=page.locator("#barRange");
    const base=await page.evaluate(()=>{
      const track=name=>trackText(name).replace("bars 4","bars 8\n"+
        Array.from({length:8},(_,i)=>"    at "+i+"/1 C4:1/4(vel="+(60+i)+")").join("\n"));
      update(["tempo 120","meter 4/4",track("Lead"),track("Bass").replace("Keys","Bass"),
        track("Kit").replace("Keys","Drums")].join("\n"));
      select(0,0);
      return src;
    });
    async function point(bar,onClip=false) {
      const box=await ruler.boundingBox();
      const [x,w]=await page.evaluate(()=>[trackWidth,barWidth]);
      const clip=await page.locator("#arr .clip").first().boundingBox();
      return [box.x+x+(bar-1)*w,onClip?clip.y+clip.height/2:box.y+12];
    }
    async function drag(from,to,clip=false,cancel=false) {
      await page.mouse.move(...await point(from,clip));
      await page.mouse.down();
      await page.mouse.move(...await point(to,clip),{steps:8});
      if (cancel) {
        assert.equal(await page.locator("#rangeDrop").count(),1);
        await key("Escape");
      }
      await page.mouse.up();
    }
    const reset=async()=>{
      await page.evaluate(()=>{followUntil=0;$("timeline").scrollLeft=0;});
      await key("Escape");
    };
    const undo=async()=>{await key("Control+z");assert.equal(await score(),base);await reset();};
    const velocities=()=>page.evaluate(()=>model.tracks.map(t=>t.performance.map(n=>n.vel).sort((a,b)=>a-b)));
    for(const width of [1366,980]) for(const theme of ["urban","indigo","fire","moon"]) {
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      await page.setViewportSize({width,height:800});
      await reset();
      await drag(2.02,2.98);
      for(const id of ["repeatRange","deleteRange"]) {
        const box=await page.locator("#"+id).boundingBox();
        assert.ok(box.x>=0 && box.x+box.width<=width);
        await page.locator("#"+id).click({trial:true});
      }
      await page.click("#deleteRange");
      assert.deepEqual(await velocities(),Array(3).fill([60,62,63,64,65,66,67]));
      await undo();
    }
    await page.setViewportSize({width:1366,height:800});
    await drag(2.02,3.98);
    await drag(2.5,1.01,true,true);
    assert.equal(await score(),base);
    await drag(2.5,1.01,true);
    assert.deepEqual(await page.evaluate(()=>model.tracks.map(t=>t.performance.find(n=>n.start===0).vel)),[61,61,61]);
    await undo();
    await drag(2.02,2.98);
    await drag(2.5,1.01);
    assert.notEqual(await score(),base);
    await undo();
    await drag(2.02,2.98);
    await key("Control+c");
    await page.mouse.click(...await point(1.1));
    await key("Control+v");
    assert.equal(await page.evaluate(()=>model.plan.end),9*3840);
    await undo();
    await drag(2.02,2.98);
    await key("Control+x");
    await key("Control+v");
    assert.equal(await score(),base);
    await reset();
    await page.mouse.click(...await point(2.1),{button:"right"});
    const input=page.locator("#rangeMenu input");
    assert.equal(await input.inputValue(),"4");
    await input.fill("2");
    await key("Enter");
    assert.equal(await page.evaluate(()=>model.plan.end),10*3840);
    await undo();
    await drag(2.02,2.98);
    await page.focus("#title");
    await key("Delete");
    assert.equal(await score(),base);
    await page.evaluate(()=>document.activeElement.blur());
    await key("Delete");
    assert.equal(await band.count(),0);
    await undo();
    // Selecting notes with the range still visible must route keys to the roll.
    await drag(2.02,2.98);
    await key("Control+a");
    assert.equal(await band.count(),1);
    assert.equal(await page.evaluate(()=>selectedNotes().length),8);
    await key("Control+c");
    assert.equal(await page.evaluate(()=>localCopy.notes.length),8);
    await key("Delete");
    assert.deepEqual(await page.evaluate(()=>model.tracks.map(t=>t.performance?.length??0)),[0,8,8]);
    await undo();
    await drag(2.02,2.98);
    await page.locator("#grid .key").first().click();
    assert.equal(await band.count(),0);
    assert.equal(await score(),base);
    for (const op of ["Control+c","Control+x"]) {
      await drag(2.02,2.98);
      await key(op);
      const saved=await score();
      await page.evaluate(()=>{
        update(src.replaceAll("vel=67","vel=95"));
        seek(0);
      });
      const edited=await score();
      assert.notEqual(saved,edited);
      await reset();
      await drag(2.02,2.98);
      await key("Control+v");
      assert.deepEqual(await page.evaluate(()=>model.tracks.map(t=>
        [t.performance.find(n=>n.start===0).vel, t.performance.some(n=>n.vel===95)])),
        Array(3).fill([61,true]));
      await key("Control+z");
      assert.equal(await score(),edited);
      await key("Control+z");
      assert.equal(await score(),saved);
      if (op==="Control+x") await key("Control+z");
      assert.equal(await score(),base);
      await reset();
    }
    await page.click("#play");
    await page.waitForFunction(()=>playing && tick>0);
    await drag(2.02,2.98);
    await key("Delete");
    assert.deepEqual(await page.evaluate(()=>[playing,model.plan.end]),[true,7*3840]);
    assert.deepEqual(errors,[]);
    console.log("range-edit OK");
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
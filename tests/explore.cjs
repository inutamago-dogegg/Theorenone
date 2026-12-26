if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const p = await browser.newPage({viewport:{width:1280,height:720}});
    p.setDefaultTimeout(7000);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    await p.goto(require("./app.cjs").url);
    const source=()=>p.evaluate(()=>src);
    assert.equal(await p.locator("#aiRail #listening").count(),0);
    assert(await p.isVisible("#rollDesk #soundPads"));
    await p.fill("#prompt","編集中");
    await p.locator("#soundPads button").first().click();
    await p.click("#putFirst");
    const initial=await source();
    assert(!await p.isVisible("#listening"));
    await p.selectOption("#voice","Bass");
    await p.click("#testTone");
    const range=()=>p.evaluate(()=>[listeningRange.begin,listeningRange.end,listeningRange.plan.notes[0].voice]);
    const bass=await range();
    await p.click("#baseTone");
    const keys=await range();
    assert.deepEqual(bass.slice(0,2),keys.slice(0,2));
    assert.notEqual(bass[2],keys[2]);
    await p.click("#resetTone");
    assert.equal(await p.inputValue("#voice"),"Keys");
    assert.equal(await source(),initial);
    await p.click("#explore");
    assert.equal(await p.locator('[data-mode="spread"]').count(),0);
    await p.getByRole("button",{name:"短く切る"}).click();
    await p.waitForFunction(()=>listeningRange && document.querySelector(".sounding"));
    assert(await p.evaluate(()=>listeningRange.plan.notes[0].len===model.plan.notes[0].len/2));
    assert(await p.isVisible(".listenGhost"));
    await p.click("#closeTrial");
    assert(await p.evaluate(()=>!listeningRange && !document.querySelector(".listenGhost")));
    assert.equal(await source(),initial);
    assert.equal(await p.inputValue("#prompt"),"編集中");
    await p.evaluate(()=>update(blank.replace("bars 4","bars 4\n    at 1:2:0 [C4 E4 G4]")));
    await p.click("#explore");
    await p.setViewportSize({width:1440,height:900});
    await p.getByRole("button",{name:"低音から順に"}).click();
    assert(await p.evaluate(()=>{
      const r=$("roll").getBoundingClientRect();
      return [...$("noteLayer").children].every(el=>{
        const b=el.getBoundingClientRect();
        return b.top>=r.top+23 && b.bottom<=r.bottom+2;
      });
    }),"chord and comparison fit the piano roll");
    assert.deepEqual(await p.evaluate(()=>listeningRange.plan.notes.map(x=>x.start)),[960,1080,1200]);
    await p.click("#keepTrial");
    assert(!await p.isVisible("#listening"));
    await p.evaluate(()=>update(blank.replace('"Keys"','"Drums"')));
    await p.getByRole("button",{name:"キック",exact:true}).click();
    await p.click("#putFirst");
    await p.click("#explore");
    assert.equal(await p.locator('#listenKind option[value=pitch]').count(),0);
    await p.getByRole("button",{name:"強く打つ"}).click();
    assert(await p.evaluate(()=>listeningRange.plan.notes[0].vel>model.plan.notes[0].vel));
    for(const width of [980,1100,1280,1440]){
      await p.setViewportSize({width,height:760});
      assert(await p.evaluate(()=>$("listening").scrollWidth===$("listening").clientWidth && $("roll").clientHeight>0),String(width));
    }
    await p.press("#listenSlider","Escape");
    assert(!await p.isVisible("#listening"));
    assert.deepEqual(errors,[]);
    console.log("instrument A/B, single notes, chords, drums, closing and layout OK");
  } finally {await browser.close();}
})();

if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page=await browser.newPage({viewport:{width:980,height:800}});
    await page.goto(require("./app.cjs").url);
    await page.waitForFunction(()=>typeof model!=="undefined" && model);
    const base=await page.evaluate(()=>{
      update(blank.replace("bars 4","bars 4\n    at 0/1 C4:1/2\n    at 3/1 D4:1/2"));
      return src;
    });
    async function palette() {
      await page.keyboard.press("Control+k");
      await page.fill("#commandSearch","キーを上げる");
      await page.locator("#commandList button").filter({hasText:"半音上げる"}).first().click();
    }
    await palette();
    assert.match(await page.innerText("body"),/目盛りを横に引いて/);
    await page.locator("#arr .ruler").scrollIntoViewIfNeeded();
    const [x,y,w]=await page.evaluate(()=>{
      const r=$("arr").querySelector(".ruler").getBoundingClientRect();
      return [r.left+trackWidth,r.top+12,barWidth];
    });
    await page.mouse.move(x+3,y);
    await page.mouse.down();
    await page.mouse.move(x+4*w-3,y,{steps:8});
    await page.mouse.up();
    for (const id of ["repeatRange","deleteRange","nameBars","fadeBars","shiftDown","shiftUp","softer","louder"]) {
      await page.locator("#"+id).click({trial:true});
      assert(await page.locator("#"+id).evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.left>=0 && r.right<=innerWidth;
      }),id);
    }
    // ボタンが並んでも、範囲をつまんで動かす所が残り、目盛りの高さは変わらない。
    assert(await page.evaluate(()=>{
      const h=$("rangeHandle").getBoundingClientRect(), ruler=$("arr").querySelector(".ruler").getBoundingClientRect();
      const free=[...Array(Math.floor(h.width/4))].filter((_,i)=>document.elementFromPoint(h.left+i*4+2,h.top+12)?.id==="rangeHandle").length*4;
      return free>=60 && ruler.height===25;
    }));
    await page.keyboard.press("Space");
    await page.waitForFunction(()=>playing && tick>100);
    const before=await page.evaluate(()=>tick);
    for(const pitch of [61,62]) {
      await page.click("#shiftUp");
      assert.deepEqual(await page.evaluate(()=>[playing,document.activeElement.id,...repeatSelection.range(),model.plan.notes[0].pitch]),[true,"shiftUp",1,5,pitch]);
    }
    assert(await page.evaluate(t=>tick>=t,before));
    await palette();
    assert.equal(await page.evaluate(()=>model.plan.notes[0].pitch),63);
    for(const pitch of [62,61,60]) {
      await page.keyboard.press("Control+z");
      assert.equal(await page.evaluate(()=>model.plan.notes[0].pitch),pitch);
    }
    assert.equal(await page.evaluate(()=>src),base);
    // 強くした後は、マス目の下の棒と音符の強さも、鳴る強さで見せて直せる。
    const strong=()=>page.evaluate(()=>[playing,$("status").textContent.includes("強く"),...repeatSelection.range(),
      ...model.plan.notes.map(n=>n.vel)]);
    await page.evaluate(()=>repeatSelection.choose(1,5));
    await page.click("#louder");
    await page.click("#louder");
    assert.deepEqual(await strong(),[true,true,1,5,115,115]);
    await page.evaluate(()=>stop());
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll(".velocityBars i")].map(e=>Math.round(parseFloat(e.style.height)*1.27))),[115,115]);
    await page.locator("#noteLayer .note").first().click();
    assert.equal(await page.inputValue("#vel"),"115");
    await page.fill("#vel","80");
    await page.keyboard.press("Tab");
    assert(Math.abs((await page.evaluate(()=>model.plan.notes[0].vel))-80)<=1);
    for (let i=0;i<3;i++) {
      await page.evaluate(()=>document.activeElement.blur());
      await page.keyboard.press("Control+z");
    }
    assert.equal(await page.evaluate(()=>src),base);
    await page.evaluate(()=>{ if (playing) stop(); });
    for (const linked of [false,true]) {
      await page.evaluate(linked=>{
        const song=blank.replace("bars 4","bars 4\n    at 0/1 E4:1/4")
          .replace("use part1",linked?"use part1\n  at bar 5 use part1":"use part1");
        const first=linked?5:1;
        update(shiftBars(shiftBars(song,first,first+4,1).source,first,first+4,1).source);
        select(0,0);
        if (linked) select(0,1);
        $("playIn").checked=true;
        $("listening").moveInput(960);
      },linked);
      const row=page.locator("#grid .pitch").nth(127-(linked?64:66));
      assert.equal(await row.locator(".key").getAttribute("aria-label"),"F#4");
      assert.match(await row.getAttribute("class"),/black/);
      await page.locator('#soundPads [data-pitch="66"]').click();
      assert.deepEqual(await page.locator("#noteLayer .note").allTextContents(),["F#4","F#4"]);
      assert.deepEqual(await page.evaluate(()=>gridNotes.map(n=>n.pitch)),linked?[64,64]:[66,66]);
      if (!linked) {
        await page.click("#chordButton");
        await page.locator('#chordStrip button[data-at="0"]').click();
        await page.waitForSelector("#chordChoices button");
        await page.keyboard.press("Escape");
      }
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

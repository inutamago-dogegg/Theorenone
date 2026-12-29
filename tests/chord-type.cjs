const assert = require("node:assert/strict");
const app = require("./app.cjs");
const {press} = require("./menu.cjs");

async function screen() {
  if (app.standalone(module)) return;
  const browser = await require("playwright").chromium.launch({channel:"msedge"});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}});
    await page.goto(app.url);
    await page.evaluate(()=>{
      if (!update(blank)) throw Error("blank");
      select(0,0);
    });
    const state = ()=>page.evaluate(()=>[src,past.length]);
    const before = await state();
    await press(page,"chordButton");
    async function start() {
      await page.evaluate(()=>{ $("roll").scrollLeft=0; });
      await page.locator('#chordStrip button[data-at="0"]').click();
    }
    await start();
    const input = page.locator("#chordType");
    async function enter(text) {
      await input.fill(text);
      await input.press("Enter");
    }
    const names = (count,width=3840)=>page.evaluate(([count,width])=>
      ChordModel.names(model,Array.from({length:count},(_,i)=>({ti,a:i*width,b:(i+1)*width})))
        .map(name=>name.split("/")[0]),[count,width]);
    await enter("C C F C C G7 C C");
    assert.deepEqual(await names(8),["C","C","F","C","C","G7","C","C"]);
    assert.equal((await state())[1],before[1]+1);
    assert.equal(await input.inputValue(),"");
    assert(await input.evaluate(el=>el===document.activeElement));
    assert.equal(await page.locator('#chordStrip [aria-pressed="true"]').getAttribute("data-at"),"30720");
    // 4小節のクリップを越えても一つにつながり、選び直さずに頭から叩ける。
    assert.deepEqual(await page.evaluate(()=>tr.places.map(q=>[q.start,q.stop])),[[0,30720]]);
    await page.click("#chordTap");
    await page.waitForFunction(()=>playing);
    assert.equal(await page.locator('#chordStrip [aria-pressed="true"]').getAttribute("data-at"),"0");
    await page.click("#chordTap");
    await page.waitForFunction(()=>!playing);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await state(),before);

    await start();
    await enter("Ｃ　Ｆ、Hm｜Ｇ７");
    assert.deepEqual(await state(),before);
    assert.equal(await input.inputValue(),"Ｃ　Ｆ、Hm｜Ｇ７");
    assert.equal(await input.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),"Hm");
    await enter("C F | G7");
    assert.deepEqual(await names(4,1920),["C","F","G7","G7"]);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await state(),before);

    await start();
    await page.click("#chordMore summary");
    assert.deepEqual(await state(),before);
    assert.equal(await page.inputValue("#chordRoot"),"0");
    assert.equal(await page.inputValue("#chordKind"),"");
    await press(page,"chordAccept");
    assert.deepEqual(await names(1),["C"]);
  } finally { await browser.close(); }
}
screen().catch(e=>{console.error(e);process.exitCode=1;});

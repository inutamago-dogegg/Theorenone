if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,
    args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    page.setDefaultTimeout(4000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const key=page.keyboard;
    await page.evaluate(()=>{
      const part=name=>trackText(name).replace("bars 4","bars 4\n    C4:1/4");
      update("tempo 120\nmeter 4/4\n"+part("Lead")+"\n"+part("Other"));
      select(0,0);
      for(let i=0;i<5;i++) $("rowMinus").click();
    });
    assert.equal(await page.evaluate(()=>rowHeight),10);
    await page.hover("#roll");
    await key.down("ControlOrMeta");
    await page.mouse.wheel(0,100);
    await key.up("ControlOrMeta");
    await page.waitForFunction(()=>rowHeight===8);
    await page.evaluate(()=>{ $("roll").scrollTop=67*rowHeight-60; });
    await page.waitForFunction(()=>$("otherNotes").firstChild);
    assert.deepEqual(await page.evaluate(()=>[
      document.querySelector(".note").offsetTop,$("otherNotes").firstChild.offsetTop,
      document.querySelectorAll(".pitch .key:not(:empty)").length]),[561,562,11]);
    await page.locator(".note").first().scrollIntoViewIfNeeded();
    const box=await page.locator(".note").first().boundingBox();
    await page.mouse.move(box.x+8,box.y+3);
    await page.mouse.down();
    await page.mouse.move(box.x+8,box.y-13);
    await page.mouse.up();
    assert.equal(await page.evaluate(()=>c.notes[0].pitch),62);
    await page.click(".note");
    assert(await page.isVisible(".note.sel"));
    await page.click("#explore");
    await page.click('[data-mode="pitch"][data-amount="2"]');
    await page.waitForSelector(".listenGhost");
    assert.equal(await page.locator(".listenGhost").first().evaluate(n=>n.offsetTop),25+63*8);
    await page.click("#closeTrial");
    await page.evaluate(()=>$("roll").scrollTop=0);
    await page.focus("#rest");
    await key.press("a");
    assert(await page.evaluate(()=>{
      const r=$("roll"), y=25+67*rowHeight-r.scrollTop;
      return y>=25 && y+rowHeight<=r.clientHeight;
    }));
    await page.setViewportSize({width:980,height:800});
    await page.evaluate(()=>{ for(let i=0;i<8;i++) $("rowMinus").click(); });
    assert(await page.evaluate(()=>$("roll").clientHeight>=25+128*rowHeight));
    await page.locator(".note").filter({hasText:"D4"}).scrollIntoViewIfNeeded();
    const tiny=await page.locator(".note").filter({hasText:"D4"}).boundingBox();
    await page.mouse.move(tiny.x+10,tiny.y-2);
    await page.mouse.down();
    await page.mouse.move(tiny.x+10,tiny.y-6);
    await page.mouse.up();
    assert(await page.evaluate(()=>c.notes.some(n=>n.pitch===66)));
    await page.reload();
    assert.equal(await page.evaluate(()=>rowHeight),1);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

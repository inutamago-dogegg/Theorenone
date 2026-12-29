if (require("./app.cjs").standalone(module)) return;
// One maker's path: ask in words, listen, accept, fix one note by hand, keep asking, undo.
const {chromium} = require("playwright"), assert = require("node:assert/strict");
(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}}), errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const source = ()=>page.evaluate(()=>src);
    const bass = ()=>page.evaluate(()=>{
      const i = model.tracks.findIndex(t=>t.name==="Bass");
      return model.plan.notes.filter(n=>n.track===i).map(n=>[n.start/3840,n.pitch]);
    });
    const ask = async text=>{
      await page.click("#prompt");
      await page.keyboard.type(text);
      await page.keyboard.press("ControlOrMeta+Enter");
      await page.waitForFunction(()=>!codexJob && review?.codex);
    };
    const start = await source();
    await ask("ベースを入れて");
    assert.match(await page.locator(".ideas button").first().innerText(),/足すパート　Bass/);
    // 足したパートが開いていて、変更前を聴いて戻っても、採用しても、そのまま直せる。
    assert.equal(await page.evaluate(()=>tr.name),"Bass");
    await page.click("#play");
    await page.waitForFunction(()=>playing);
    for (const [id,a] of [["a",true],["b",false]]) {
      await page.click("#comparison #"+id);
      assert.deepEqual(await page.evaluate(()=>[playing,showA]),[true,a]);
    }
    await page.click("#accept");
    assert.equal(await page.evaluate(()=>playing),true);
    assert.deepEqual(await bass(),[[0,36],[1,36],[2,36],[3,36]]);
    const accepted = await source();

    assert.equal(await page.evaluate(()=>tr.name),"Bass");
    await page.locator(".note").first().scrollIntoViewIfNeeded();
    await page.locator(".note").first().click();
    await page.keyboard.press("ArrowUp");
    await page.waitForFunction(old=>src!==old,accepted);
    const fixed = await source();
    assert.deepEqual((await bass())[0],[0,37]);

    await ask("ベースの最後の小節だけ動かして");
    assert.match(await page.locator(".ideas button").first().innerText(),/変わるパート　Bass（音符）/);
    await page.click("#accept");
    assert.deepEqual(await bass(),[[0,37],[1,36],[2,36],[3,36],[3.25,43]]);
    for (const earlier of [fixed,accepted,start]) {
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForFunction(text=>src===text,earlier);
    }
    assert.deepEqual(errors,[]);
    console.log("ask flow OK");
  } finally { await browser.close(); }
})();

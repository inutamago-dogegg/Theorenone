if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright");
const assert = require("node:assert/strict");

(async () => {
  const browser = await chromium.launch({channel:"msedge", args:["--mute-audio"]});
  try {
    const p = await browser.newPage();
    await p.goto(require("./app.cjs").url);
    for (const width of [980,1120,1280,1440]) {
      await p.setViewportSize({width,height:760});
      assert.deepEqual(await p.evaluate(() =>
        [...document.querySelectorAll("header,nav,#aiRail,.tools,#inspect,#workspace,#refLane")]
          .filter(el => el.scrollWidth > el.clientWidth)
          .map(el => el.id || el.tagName)), [], String(width));
    }
    await p.click("#openSoundList");
    assert.equal(await p.isVisible("#soundAccept"),false);
    await p.click("#soundClose");
    assert.equal(await p.isVisible("#refLane .refTransport"),false);
    assert.equal(await p.isVisible("#listenActions"),false);
    assert.equal(await p.isVisible(".examples button"),false);
    await p.click(".examples summary");
    await p.locator(".examples button").first().click();
    assert.equal(await p.inputValue("#prompt"),"サビ前で跳ねる感じのベース");
    const before = await p.evaluate(()=>src);
    await p.uncheck("#playIn");
    await p.locator("#soundPads button").first().click();
    assert.equal(await p.evaluate(()=>src),before);
    await p.check("#playIn");
    await p.locator("#soundPads button").first().click();
    const placed = await p.evaluate(()=>src);
    assert.notEqual(placed,before);
    await p.click("#explore");
    await p.press("#listenSlider","ArrowRight");
    assert(await p.isVisible("#listenActions"));
    assert.equal(await p.textContent("#hearOriginal"),"変更前");
    assert.equal(await p.textContent("#hearTrial"),"変更案");
    assert.equal(await p.evaluate(()=>src),placed);
    await p.click("#discardTrial");
    assert.equal(await p.evaluate(()=>src),placed);
    assert.equal(await p.isVisible("#listenActions"),false);
    console.log("UI labels, widths, preview and cancellation OK");
  } finally {
    await browser.close();
  }
})();

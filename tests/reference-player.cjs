if (require("./app.cjs").standalone(module)) return;
const songs=require('./own-songs.cjs'), {wave:reference}=songs.create();
const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  path = require("node:path");
(async () => {
  const browser = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 760 } });
    p.setDefaultTimeout(12000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(require("./app.cjs").url);
    await require("./menu.cjs").press(p,"library");
    const file = reference.file;
    await p.setInputFiles("#refFile", file);
    await p.waitForFunction(() => $("metrics").textContent.includes("RMS"));
    const before = await p.evaluate(() => src);
    await p.locator("#waveform").scrollIntoViewIfNeeded();
    const wave = await p.locator("#waveform").boundingBox();
    const point = (x) => [wave.x + x * wave.width, wave.y + 20];
    await p.mouse.click(...point(0.3));
    await p.click("#listen");
    await p.waitForFunction(() => parseFloat($("refCursor").style.left) > 30);
    await p.click("#listen");
    assert.equal(await p.evaluate(() => audition), null);
    const pos = await p.innerText("#refClock");
    await p.waitForTimeout(200);
    assert.equal(await p.innerText("#refClock"), pos);
    await p.click("#refLoop");
    if (!(await p.isVisible("#monoRef"))) await p.click("[popovertarget=refOverflow]");
    await p.click("#monoRef");
    await p.click("#listen");
    assert(await p.evaluate(() => audition.loop));
    await p.press("#refVolume", "ArrowLeft");
    assert.equal(await p.innerText("#refLevel"), "79%");
    await p.click("#refMute");
    assert.equal(await p.innerText("#refLevel"), "0%");
    await p.click("#refMute");
    await p.click("#stopRef");
    assert.equal(
      await p.evaluate(() => parseFloat($("refCursor").style.left)),
      0,
    );
    if (await p.isVisible("[popovertarget=refOverflow]")) {
      await p.click("[popovertarget=refOverflow]");
      assert(await p.locator("#refOverflow :is(button,select,input):visible").count(),"「…」が空です");
      await p.keyboard.press("Escape");
    }
    // 聴きながら範囲を選ぶと、止まらずにそこを繰り返す。曲全体に戻すと、選ぶ前の繰り返し方に戻る。
    await p.click("#refLoop");
    await p.click("#listen");
    await p.mouse.move(...point(0.2));
    await p.mouse.down();
    await p.mouse.move(...point(0.65), { steps: 6 });
    await p.mouse.up();
    assert(await p.evaluate(() => audition?.loop && $("refLane").classList.contains("listening")));
    assert.equal(await p.getAttribute("#refLoop","aria-pressed"),"true");
    await p.waitForFunction(
      () =>
        +$("refStart").value > 0 && $("metrics").textContent.includes("RMS"),
    );
    await p.click("#refFull");
    assert(await p.evaluate(() => audition && !audition.loop));
    await p.click("#listen");
    await p.click("#refLoop");
    await p.waitForFunction(
      () =>
        +$("refStart").value === 0 && $("metrics").textContent.includes("RMS"),
    );
    await p.click("#listen");
    await require("./menu.cjs").press(p,"library");
    assert(await p.evaluate(() => audition?.loop));
    await p.setViewportSize({width:1440,height:900});
    // 自分の曲の上に並べると、クリップの長さにそろえられる。
    await require("./menu.cjs").press(p,"viewAbove");
    const originalBounds = await p.evaluate(() => [$("refStart").value,$("refEnd").value]);
    if (!(await p.isVisible("#refMoment"))) await p.click("[popovertarget=refOverflow]");
    await p.click("#refMoment");
    await p.waitForFunction(() => audition?.loop && +$("refEnd").value - +$("refStart").value <= 3.001);
    if (!(await p.isVisible("#refBack"))) await p.click("[popovertarget=refOverflow]");
    await p.click("#refBack");
    assert.deepEqual(await p.evaluate(() => [$("refStart").value,$("refEnd").value]),originalBounds);
    if (!(await p.isVisible("#pinReference"))) await p.click("[popovertarget=refOverflow]");
    await p.click("#pinReference");
    const aligned = await p.locator("#waveform").boundingBox();
    const clip = await p.locator(".clip.active").boundingBox();
    assert(Math.abs(aligned.x - clip.x) <= 1);
    assert(Math.abs(aligned.width - clip.width) <= 3);
    await p.click("#stopRef");
    assert(await p.evaluate(() => !audition));
    assert.equal(await p.evaluate(() => src), before);
    assert.deepEqual(errors, []);
    console.log("reference playback controls OK");
  } finally {
    await browser.close();
  }
})();

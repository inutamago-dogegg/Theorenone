const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    let page = await browser.newPage({
      viewport: { width: 1366, height: 850 },
    });
    page.setDefaultTimeout(20000);
    let errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("http://127.0.0.1:17846");
    let click = (id) => page.click("#" + id),
      state = () =>
        page.evaluate(() => model.plan.notes.map((n) => [n.start, n.len]));

    let r = await page.locator("#roll").boundingBox();
    await page.mouse.click(r.x + 62, r.y + r.height / 2);
    assert.equal((await state()).length, 1);
    await click("link");
    assert.deepEqual(await state(), [
      [0, 240],
      [15360, 240],
    ]);
    await click("compare");
    await click("unlink");
    let box = await page.locator(".note").boundingBox();
    await page.mouse.move(box.x + box.width - 3, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width + 37, box.y + 8);
    await page.mouse.up();
    assert.deepEqual(await state(), [
      [0, 240],
      [15360, 720],
    ]);
    await page.reload();
    assert.equal(await page.evaluate(()=>showA && !automatic && !connected),true);
    await click("a");
    assert.equal((await state())[1][1], 240);
    await click("b");
    assert.equal((await state())[1][1],720);
    await click("accept");
    assert.equal(await page.evaluate(()=>localStorage.pendingComparison),undefined);
    await click("undo");
    assert.equal((await state())[1][1], 240);
    await click("redo");
    await page.reload();
    assert.equal((await state())[1][1], 720);
    await click("code");
    await page.fill("#source", "?");
    await click("apply");
    assert.match(await page.textContent("#error"), /正常/);
    await click("revert");
    await click("close");
    await click("play");
    await page.waitForFunction(()=>tick>0);
    assert(await page.evaluate(() => tick > 0));
    await click("stop");
    for (let id of ["save", "wav", "midi"]) {
      let [dl] = await Promise.all([
        page.waitForEvent("download", { timeout: 10000 }),
        click(id),
      ]);
      let data = require("fs").readFileSync(await dl.path());
      console.log(id, data.length, data.toString("ascii", 0, 4));
      assert.equal(
        data.toString("ascii", 0, 4),
        { save: "temp", wav: "RIFF", midi: "MThd" }[id],
      );
      if (id === "midi") {
        await page.setInputFiles("#file", {
          name: "roundtrip.mid",
          mimeType: "audio/midi",
          buffer: data,
        });
        await page.waitForFunction(() => tr.name === "MIDI_1");
        assert.deepEqual(await state(), [
          [0, 240],
          [15360, 720],
        ]);
      }
      if (id === "wav") assert(data.subarray(44).some((x) => x));
    }
    await click("newtrack");
    assert.equal(await page.locator(".lane").count(), 2);
    assert.deepEqual(errors, []);
    console.log("OK");
  } finally {
    await browser.close();
  }
})();

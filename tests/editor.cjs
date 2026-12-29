if (require("./app.cjs").standalone(module)) return;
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
    await page.goto(require("./app.cjs").url);
    let click = (id) => require("./menu.cjs").press(page,id),
      state = () =>
        page.evaluate(() => model.plan.notes.map((n) => [n.start, n.len]));

    const label = "今の曲を残して比較を始める";
    const result = page.locator("#commandList").getByRole("button",{name:label,exact:true});
    async function startComparison(query = label) {
      assert.equal(await page.isVisible("#compare"),false);
      await page.keyboard.press("ControlOrMeta+k");
      await page.fill("#commandSearch",query);
      await result.click();
      assert.match(await page.textContent("#compareState"),/比較中.*B/);
    }

    assert.equal(await page.isVisible("#comparison"),false);
    const tools = page.locator('[data-view="All"]');
    const boardStart = page.locator("#boardTrack + #resetBoard + #boardCompare");
    const score = () => page.evaluate(() => model.lines.join("\n"));
    const before = await score();
    await page.click("#viewMenuButton");
    await tools.click();
    assert.equal(await boardStart.textContent(),label);
    await boardStart.click();
    assert.equal(await page.isVisible("#studio"),false);
    assert(await page.isVisible("#comparison"));
    assert.equal(await page.getAttribute("#b","aria-pressed"),"true");
    await page.fill("#tempo","96");
    await page.press("#tempo","Tab");
    assert.equal(await score(),before.replace("tempo 120","tempo 96"));
    await click("a");
    assert.equal(await score(),before);
    await click("b");
    assert.equal(await page.inputValue("#tempo"),"96");

    await page.click("#viewMenuButton");
    await tools.click();
    assert(await boardStart.isDisabled());
    await click("commands");
    await page.fill("#commandSearch","比較を開始");
    assert(await result.isDisabled());
    await page.keyboard.press("Escape");
    await click("cancel");
    assert.equal(await score(),before);
    assert(await boardStart.isVisible());
    assert(await boardStart.isEnabled());
    await startComparison("比較を開始");
    assert(await boardStart.isVisible());
    assert(await boardStart.isDisabled());
    await click("cancel");
    assert(await boardStart.isEnabled());
    await page.click("#viewMenuButton");
    await tools.click();
    assert.equal(await page.isVisible("#studio"),false);

    await startComparison();
    await page.evaluate(()=>update(src.replace("tempo 120","tempo 96").replace("bars 4","bars 24")));
    assert.match(await page.textContent("#b"),/96 BPM.*60秒/);
    await click("a");
    assert.equal(await page.getAttribute("#a","aria-pressed"),"true");
    assert.equal(await page.evaluate(()=>operate({method:"inspect"}).playback.side),"A");
    await click("play");
    assert.match(await page.textContent("#compareState"),/A を再生中/);
    await click("stop");await click("home");await click("cancel");
    assert.equal(await page.isVisible("#comparison"),false);
    let r = await page.locator("#roll").boundingBox();
    await page.mouse.click(r.x + 62, r.y + r.height / 2);
    assert.equal((await state()).length, 1);
    await require("./menu.cjs").press(page,"link");
    assert.deepEqual(await state(), [
      [0, 960],
      [15360, 960],
    ]);
    await startComparison();
    await require("./menu.cjs").press(page,"unlink");
    let box = await page.locator(".note").boundingBox();
    await page.mouse.move(box.x + box.width - 3, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width + 37, box.y + 8);
    await page.mouse.up();
    assert.deepEqual(await state(), [
      [0, 960],
      [15360, 1440],
    ]);
    await page.reload();
    assert.equal(await page.evaluate(()=>showA && !automatic && !connected),true);
    await click("a");
    assert.equal((await state())[1][1], 960);
    await click("b");
    assert.equal((await state())[1][1],1440);
    await click("accept");
    assert.equal(await page.evaluate(()=>localStorage.pendingComparison),undefined);
    await click("undo");
    assert.equal((await state())[1][1], 960);
    await click("redo");
    await page.reload();
    assert.equal((await state())[1][1], 1440);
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
    const saved = await require("./save-request.cjs")(page);
    assert.equal(saved.toString("ascii", 0, 4), "temp");
    for (let id of ["wav", "midi"]) {
      let [dl] = await Promise.all([
        page.waitForEvent("download", { timeout: 10000 }),
        click(id),
      ]);
      let data = require("fs").readFileSync(await dl.path());
      console.log(id, data.length, data.toString("ascii", 0, 4));
      assert.equal(
        data.toString("ascii", 0, 4),
        { wav: "RIFF", midi: "MThd" }[id],
      );
      if (id === "midi") {
        await page.setInputFiles("#file", {
          name: "roundtrip.mid",
          mimeType: "audio/midi",
          buffer: data,
        });
        await page.waitForFunction(() => model.plan.original && !/^MIDI_\d+$/.test(tr.name));
        assert.deepEqual(await state(), [
          [0, 960],
          [15360, 1440],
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

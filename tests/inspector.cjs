if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs");
(async () => {
  const b = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
    p.setDefaultTimeout(12000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(require("./app.cjs").url);
    assert(
      await p.evaluate(
        () => $("inspect").scrollWidth === $("inspect").clientWidth,
      ),
    );
    // 音量はdBで打ち、曲には%で残る。
    for (const [key, typed, v, next] of [
      ["gain", "-0.5", "94", "−0.4"],
      ["pan", "-21", "-21", "-20"],
    ]) {
      await p.fill("#" + key + "Value", typed);
      await p.press("#" + key + "Value", "Enter");
      assert.equal(await p.inputValue("#" + key), v);
      await p.press("#" + key, "ArrowRight");
      assert.equal(await p.inputValue("#" + key + "Value"), next);
    }
    await p.click("#newtrack");
    await require("./menu.cjs").press(p,"copy");
    await p.click("#viewMenuButton").then(()=>p.click("[data-view=All]"));
    assert.equal(await p.locator(".boardGrid>details").count(),10);
    await p.evaluate(()=>update(src+"\npattern beat {\n steps 4\n kick x...\n}"));
    await p.waitForSelector("#stepRows");
    const tiles = p.locator(".boardGrid>details");
    assert.equal(await tiles.count(), 11);
    for (const id of ["prompt"]) assert(await p.locator("#" + id).isVisible());
    for (const tile of await tiles.all()) {
      await tile.locator(".zoomTile").click();
      assert(await tile.locator(".tileBody").isVisible());
      await tile.locator(".zoomTile").click();
    }
    await p.click("#chooseSample");
    assert(await p.isVisible("#refLane.expanded .nrQuery"));
    const chooser = p.waitForEvent("filechooser");
    await p.click('.nrSearch [title="パソコンの曲を開く"]');
    await (await chooser).setFiles([]);
    await require("./menu.cjs").press(p,"library");
    const saved = await require("./save-request.cjs")(p);
    assert(saved.toString().includes("mix 95 -20"));
    for (const id of ["midi", "wav"]) {
      const [download] = await Promise.all([
        p.waitForEvent("download"),
        require("./menu.cjs").press(p,id),
      ]);
      const data = fs.readFileSync(await download.path());
      assert.equal(
        data.toString("ascii", 0, 4),
        id === "midi" ? "MThd" : "RIFF",
      );
    }
    assert.deepEqual(errors, []);
    console.log("inspector, 11 panels plus reference and AI and file exports OK");
  } finally {
    await b.close();
  }
})();

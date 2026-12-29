if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theo-index-"));
  fs.copyFileSync("src/tick.wav", path.join(dir, "tick.wav"));
  fs.writeFileSync(path.join(dir, "bad.wav"), "bad");
  const b = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(20000);
    p.on("pageerror", (e) => console.log(e.message));
    await p.goto(require("./app.cjs").url);
    for (let i = 0; i < 2; i++) {
      if (!i)
        await p.evaluate(() =>
          edit((lines) => lines.splice(tr.end, 0, "  processor gain -6 0")),
        );
      await p.evaluate(
        () =>
          (localStorage.references = JSON.stringify([
            {
              name: "ref",
              a: 0,
              impression: "sample",
              profile: [0.2, 0.3, 0.5, 0],
            },
          ])),
      );
      await p.evaluate(()=>Moments.refresh());
      await require("./menu.cjs").press(p,"sound");
await p.click('[data-sound="1"]')

      if (!i) {
        await p.fill("#chainName", "sample-chain");
        await p.click("#saveChain");
        await p.click("#indexUse");
        assert.equal(await p.evaluate(() => tr.inserts.length), 2);
      }
      await p.click('[data-sound="3"]')
await p.click("#soundIndex summary");
      await p.setInputFiles("#indexFiles", dir);
      await p.waitForFunction(() =>
        $("indexReport").textContent.includes("2 / 2"),
      );
      const status = await p.textContent("#indexReport");
      assert(status.includes("解析失敗 1"), status);
      await p.fill("#indexSearch", "tick.wav");
      assert.match(await p.textContent("#indexInfo"), /RMS/);
      await p.selectOption("#indexReference", "0");
      assert.match(await p.textContent("#indexInfo"), /参考との差/);
      if (i === 0) {
        await p.fill("#indexTags", "test-tag");
        await p.click("#indexSave");
        await p.waitForFunction(() =>
          $("indexInfo").textContent.includes("test-tag"),
        );
        await p.reload();
      } else {
        assert(status.includes("キャッシュ 1"), status);
        await p.fill("#indexSearch", "test-tag");
        assert.equal(await p.locator("#indexMatches option").count(), 1);
        await p.click("#indexClear");
        await p.waitForFunction(() => $("indexMatches").options.length === 0);
      }
    }
    console.log("indexed search, failures, tags and cached analysis OK");
  } finally {
    await b.close();
    for (const name of ["bad.wav", "tick.wav"])
      fs.unlinkSync(path.join(dir, name));
    fs.rmdirSync(dir);
  }
})();

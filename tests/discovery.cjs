if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(7000);
    await p.goto(require("./app.cjs").url);
    await p.keyboard.press("ControlOrMeta+k");
    await p.fill("#commandSearch", "音を左右に振る");
    await p.press("#commandSearch", "Enter");
    assert.equal(await p.evaluate(() => document.activeElement.id), "pan");
    const before = await p.evaluate(async () => {
      const file = new File(
        [await (await fetch("/tick.wav")).arrayBuffer()],
        "tick.wav",
      );
      await insertAudioFiles([file]);
      edit((lines) => lines.splice(tr.end, 0, "  level 0 0 0"));
      return src;
    });
    await p.evaluate(() => { seek(0); loop = true; });
    await require("./menu.cjs").press(p,"effectsTab");
    for (const [id, mode] of [
      ["beforeEffect", "dry"],
      ["afterEffect", "wet"],
    ]) {
      await p.click("#" + id);
      await p.waitForFunction(m => playing && $("effectAB").dataset.mode === m &&
        nodes.some(n => n.effect?.from === p.start && n.effect.sound === liveEffects.plan(n.effect.pass)), mode);
      assert.equal(
        await p.evaluate(() =>
          nodes.find(n => n.effect?.from === p.start && n.effect.sound === liveEffects.plan(n.effect.pass))
            .buffer.getChannelData(0).some((x) => x !== 0),
        ),
        mode === "dry",
      );
    }
    await p.click("#stop");
    assert.equal(await p.evaluate(() => playing), false);
    assert.equal(await p.evaluate(() => src), before);
    console.log("intent search and effect A/B OK");
  } finally {
    await b.close();
  }
})();

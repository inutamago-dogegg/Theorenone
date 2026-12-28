if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(6000);
    await p.goto(require("./app.cjs").url);
    await require("./menu.cjs").press(p,"effectsTab");
    await p.click("#modTools summary");
    await p.fill("#macroAmount", "100");
    await p.click("#writeMacro");
    assert.equal(
      await p.evaluate(
        () => model.plan.channels[0].automation.find((x) => x.lane === 4).value,
      ),
      1500,
    );
    await p.selectOption("#modWave", "steps");
    await p.fill("#modSteps", "100 0 75");
    await p.click("#writeMod");
    const m = await p.evaluate(() => parse(src).plan.channels[0].modulators[0]);
    assert.deepEqual(m.steps, [1, 0, 0.75]);
    assert.equal(m.period, 960);
    assert.equal(
      await p.evaluate(() => {
        try {
          parse(
            src.replace(
              "macro distance 1",
              "macro distance 1\n macro distance 0",
            ),
          );
          return false;
        } catch {
          return true;
        }
      }),
      true,
    );
    await p.click("#dropMod");
    assert.equal(await p.evaluate(() => tr.modulators), undefined);
    console.log("macro and modulation OK");
  } finally {
    await browser.close();
  }
})();

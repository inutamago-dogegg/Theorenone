if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
let stage = "Edge 起動";
const timeout = setTimeout(() => {
  console.error("150秒で時間切れ", stage);
  process.exit(1);
}, 150000);

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--mute-audio"] });
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", e => console.error(e));
  try {
    stage = "比較開始";
    await page.goto(require("./app.cjs").url);
    await page.evaluate(() => {
      update(blank.replace("bars 4", "bars 4\n    at 2:2:0 C4"));
      $("compare").click();
      update(src.replace("tempo 120", "tempo 60").replace("bars 4", "bars 8"));
      seek(5 * 3840);
    });
    stage = "短い A へ停止中に切り替え";
    await page.click("#comparison #a");
    assert.deepEqual(await page.evaluate(() => [tick, playing, showA]), [0, false, true]);
    await page.evaluate(() => seek(3840 + 240));
    await page.click("#comparison #b");
    assert.deepEqual(await page.evaluate(() => [tick, playing]), [4080, false]);
    stage = "区間ループで B を再生";
    await page.click("#loop");
    await page.click("#play");
    await page.waitForFunction(() => playing && anchor != null && tick > 4200);
    for (const side of ["a", "b"]) {
      stage = "再生中に " + side + " へ切り替え";
      await page.evaluate(() => {
        window.previous = { bus: playbackBus, volume: outputNode().gain.value };
      });
      await page.click("#comparison #" + side);
      await page.waitForFunction(() => playing && playbackBus !== previous.bus &&
        anchor != null && ctx.currentTime > anchor + 0.05);
      const state = await page.evaluate(() => ({
        side: playbackInfo().side, loop, tick, origin,
        expected: previous.bus.position(anchor),
        oldGain: previous.bus.gain.value, gain: playbackBus.gain.value,
        volume: outputNode().gain.value, before: previous.volume,
      }));
      assert.equal(state.side, side.toUpperCase());
      assert.ok(state.loop && state.tick > state.origin, JSON.stringify(state));
      assert.ok(Math.abs(state.origin - state.expected) < 2, JSON.stringify(state));
      assert.ok(state.oldGain < 0.01, JSON.stringify(state));
      assert.deepEqual([state.gain, state.volume], [1, state.before]);
    }
    await page.click("#stop");
  } catch (e) {
    console.error(stage, await page.evaluate(() => ({ ...playbackInfo(), tick, anchor, origin })).catch(() => null));
    throw e;
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(stage, e); process.exitCode = 1; }).finally(() => clearTimeout(timeout));

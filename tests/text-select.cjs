if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
// A drag that misses its target must not mark the labels of the screen.
(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--mute-audio"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 800 } });
    page.setDefaultTimeout(5000);
    await page.goto(require("./app.cjs").url);
    const selected = () => page.evaluate(() => String(getSelection()));
    const drag = async (selector, dx, dy) => {
      const box = await page.locator(selector).first().boundingBox();
      await page.mouse.move(box.x + 4, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 4 + dx, box.y + box.height / 2 + dy, { steps: 6 });
      await page.mouse.up();
    };
    await drag(".tools", 300, 60);
    assert.equal(await selected(), "");
    await drag("#inspect", 200, 200);
    assert.equal(await selected(), "");
    // Names stay editable by dragging over the text.
    await page.locator("#songName, header input").first().fill("abcdef");
    const field = await page.locator("#songName, header input").first();
    await field.selectText();
    assert.equal(await selected(), "abcdef");
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("#aiContent")).userSelect), "text");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error("text-select", error);
  process.exitCode = 1;
});

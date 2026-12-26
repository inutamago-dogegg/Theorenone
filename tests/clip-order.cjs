if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

let step = "ブラウザー起動";
const deadline = setTimeout(() => {
  console.error("clip-order 150秒経過", step);
  process.exit(1);
}, 150000);

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--mute-audio"], timeout: 30000 });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(20000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    step = "試験用アプリへ接続";
    await page.goto(require("./app.cjs").url);
    step = "共有クリップとセクション配置を準備";
    const original = await page.evaluate(() => {
      const song = blank.replace("bars 4", "bars 1\n    C4")
        .replace("at bar 1 use part1", [
          "room_send 3840 75 1", "at bar 1 use part1", "at B use part1 fill=loop",
          "at bar 3 use part1 transpose=2",
        ].join("\n  ")) + "\n" + trackText("Other") +
        "\narrangement {\n section A 1bars\n section B 1bars\n section C 1bars\n}";
      parse(song);
      if (!update(song)) throw Error("配置を作れません");
      return src;
    });
    const score = () => page.evaluate(() => src);
    const lane = page.locator("#arr .lane").first();
    const hint = lane.locator(".clipDrop");
    async function drag(index, beat, mode) {
      const box = await lane.locator(".clip").nth(index).boundingBox();
      assert(box, step);
      const x = await lane.evaluate((el, n) => el.getBoundingClientRect().left + trackWidth + n * barWidth, beat);
      const y = box.y + box.height / 2;
      // 短いクリップでは中央にメモのボタンが重なるので、名前の側をつかむ。
      await page.mouse.move(box.x + 10, y);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 5 });
      assert.match(await hint.innerText(), new RegExp(mode), step);
      assert.doesNotMatch(await hint.innerText(), /元の位置に残ります/, step);
      assert.equal(await hint.evaluate(el => parseFloat(getComputedStyle(el).borderLeftWidth) > 0), mode === "挿入", step);
      assert.equal(await score(), original, step);
    }
    step = "境目でEsc";
    await drag(2, 1, "挿入");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(await hint.count(), 0, step);
    assert.equal(await score(), original, step);
    for (const [index, target, mode, expected] of [
      [2, 1, "挿入", original.replace("at B use part1 fill=loop", "at C use part1 fill=loop")
        .replace("at bar 3", "at bar 2")],
      [0, 2, "挿入", original.replace("at B use", "at A use").replace("at bar 1", "at bar 2")],
      // ほかのクリップの上なら、線に合わせなくても近い側の端に入る。
      [2, 1.3, "挿入", original.replace("at B use part1 fill=loop", "at C use part1 fill=loop")
        .replace("at bar 3", "at bar 2")],
      [0, 1.7, "挿入", original.replace("at B use", "at A use").replace("at bar 1", "at bar 2")],
      [0, 5.5, "移動", original.replace("at bar 1", "at bar 6")],
    ]) {
      step = mode + " " + index;
      await drag(index, target, mode);
      await page.mouse.up();
      const actual = await score();
      const withoutRoom = s => s.replace(/  room_send .*\n/g, "");
      assert.equal(withoutRoom(actual), withoutRoom(expected), step);
      const tick = mode === "移動" ? 3840 : index === 2 ? 7680 : 0;
      assert.deepEqual(actual.match(/room_send .*/g), ["room_send " + tick + " 75 1"], step);
      await page.click("#undo");
      assert.equal(await score(), original, step + " Undo");
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error("clip-order", step, error);
  process.exitCode = 1;
}).finally(() => clearTimeout(deadline));

if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

(async () => {
  const browser = await chromium.launch({ channel: "msedge", args: ["--mute-audio"], timeout: 30000 });
  const deadline = setTimeout(() => { process.exitCode = 1; browser.close(); }, 44000);
  try {
    const page = await browser.newPage({ viewport: { width: 980, height: 768 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    // 組の最初の試験なので、ブラウザーが温まるまでの分を待つ。
    await page.goto(require("./app.cjs").url, { timeout: 30000 });
    const score = () => page.evaluate(() => src);
    assert.equal(await page.textContent("#emptyPlayback"), "音は鳴りません");
    const fits = () => page.evaluate(() => {
      const nav = $("transport"), bar = nav.getBoundingClientRect(), pos = $("pos").getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents($("emptyPlayback"));
      const note = text.getBoundingClientRect(), last = $("tempoMap").getBoundingClientRect();
      const box = r => [r.left, r.top, r.right, r.bottom].map(Math.round).join(" ");
      const ok = nav.scrollWidth <= nav.clientWidth && nav.scrollHeight <= nav.clientHeight && last.right <= innerWidth &&
        note.left >= pos.left - 1 && note.right <= pos.right + 1 && note.top >= pos.top + 17 && note.bottom <= bar.bottom;
      return ok ? "" : `幅${nav.scrollWidth}/${nav.clientWidth} 高さ${nav.scrollHeight}/${nav.clientHeight} 段[${box(bar)}] 位置[${box(pos)}] 文字[${box(note)}] 右端[${box(last)}]`;
    });
    assert.equal(await fits(), "", "上の段が収まらない " + await fits());
    await page.click("#metronome");
    assert.equal(await fits(), "", "上の段が収まらない " + await fits());
    assert.equal(await page.textContent("#emptyPlayback"), "拍だけ鳴る");
    await page.click("#metronome");
    for (const [term, title] of [["無音","再生"],["拍のみ","メトロノーム"],
      ["Mono","ライブラリ"],["Tap","ライブラリ"],["マーカー JSON","書き出し"],
      ["SECTIONS","構成と配置"],["tick","エフェクト"]]) {
      await page.keyboard.press("ControlOrMeta+k");
      await page.fill("#commandSearch", term);
      assert((await page.textContent("#commandList")).includes(title), term);
      await page.keyboard.press("Escape");
    }
    await page.keyboard.press("ControlOrMeta+k");
    await page.fill("#commandSearch", "ライブラリ");
    await page.keyboard.press("Enter");
    assert.equal(await page.textContent("#monoRef"), "モノラル");
    assert.equal(await page.textContent("#tapTempo"), "拍に合わせて押す");
    await page.keyboard.press("Escape");
    await page.click("#render");
    await page.click("#outputOptions summary");
    assert.equal(await page.textContent("#markers"), "マーカーを保存 ↓");
    assert.match(await page.getAttribute("#markers", "title"), /JSON/);
    await page.keyboard.press("Escape");
    await page.evaluate(() => update(blank.replace("bars 4", "bars 4\n    C4")));
    assert.equal(await page.textContent("#emptyPlayback"), "");
    const before = await score();
    await page.click("#openSoundList");
    await page.click("#soundDetails");
    assert.equal(await page.textContent('[data-sound="1"]'), "エフェクト");
    await page.click('[data-sound="3"]');
    if (!await page.isVisible("#testFactor")) await page.click("#voicePalette summary");
    await page.selectOption("#testFactor", "gain");
    await page.check("#barGain");
    assert.equal(await page.inputValue("#gainFirst"), "1");
    assert.equal(await page.inputValue("#gainLast"), "4");
    await page.fill("#gainFirst", "2");
    await page.fill("#gainLast", "1");
    await page.click("#chooseSound");
    assert.equal(await score(), before);
    await page.fill("#gainLast", "3");
    await page.fill("#testAmount", "12");
    await page.click("#chooseSound");
    assert.equal(await score(), before);
    await page.fill("#testAmount", "-6");
    assert.match(await page.textContent("#chooseSound"), /2〜3小節の音量を6 dB下げる/);
    await page.click("#chooseSound");
    assert.deepEqual(await page.evaluate(() => model.plan.channels[0].automation.map(
      ({tick,value,curve}) => [tick,value,curve])), [[0,1,1],[3840,.5,1],[11520,1,1]]);
    await page.keyboard.press("Escape");
    await page.click("#undo");
    assert.equal(await score(), before);
    assert.deepEqual(errors, []);
    console.log("ui-flow-2 OK");
  } finally {
    clearTimeout(deadline);
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

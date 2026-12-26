if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
let step = "Edge 起動";
const limit = setTimeout(() => {
  console.error(step, "150秒で打ち切り");
  process.exit(1);
}, 150000);

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--mute-audio"] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(20000);
    page.on("pageerror", e => console.error(e));
    step = "試験用アプリに接続";
    await page.goto(require("./app.cjs").url);
    const source = await page.evaluate(() => {
      update(blank.replace("bars 4", "bars 4\n    unit 1/8\n    C4 |"));
      window.events = [];
      const proto = AudioBufferSourceNode.prototype;
      for (const key of ["start", "stop"]) {
        const original = proto[key];
        proto[key] = function (...args) {
          if (key === "start") this.loop = true; // 混雑時に自然に鳴り終わり、停止の確認を逃すのを防ぐ
          const result = original.apply(this, args);
          events.push(key);
          return result;
        };
      }
      return src;
    });
    const toggle = page.locator("#inspect [data-voice-sample]");
    const started = count => page.waitForFunction(n =>
      events.filter(x => x === "start").length >= n, count);
    step = "楽器の初期値と上下キー";
    assert.ok(await toggle.isChecked());
    await page.press("#voice", "ArrowDown");
    await started(1);
    await page.press("#voice", "ArrowUp");
    await started(2);
    assert.deepEqual(await page.evaluate(() => events), ["start", "stop", "start"]);
    step = "遅れて届いた試奏を破棄";
    await page.evaluate(async () => {
      const original = request;
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      request = async (...args) => {
        request = original;
        await gate;
        return original(...args);
      };
      const playNote = preview;
      let old;
      preview = (...args) => (old = playNote(...args));
      $("voice").selectedIndex = 1;
      $("voice").dispatchEvent(new Event("change"));
      preview = playNote;
      if (!old) throw Error("Missing pending preview");
      document.querySelector("#inspect [data-voice-sample]").click();
      release();
      await old;
    });
    assert.equal(await page.evaluate(() => events.filter(x => x === "start").length), 2);
    step = "オフと音色管理への設定共有";
    await toggle.uncheck();
    await page.selectOption("#voice", "Bass");
    assert.equal(await page.evaluate(() => src), source);
    await page.click("#sound");
    await page.click('[data-sound="3"]');
    await page.click("#voicePalette summary");
    const saved = page.locator("#voicePalette [data-voice-sample]");
    assert.equal(await saved.isChecked(), false);
    await page.selectOption("#soundChoice", "1");
    assert.equal(await page.evaluate(() => voiceSample), null);
    await saved.check();
    step = "保存した音色の選択・適用";
    await page.selectOption("#soundChoice", "2");
    await started(3);
    assert.equal(await page.evaluate(() => src), source);
    await page.click("#chooseSound");
    assert.equal(await page.evaluate(() => tr.voice), 2);
    await page.keyboard.press("Escape");
    step = "曲の再生中は試奏しない";
    await page.click("#play");
    await page.waitForFunction(() => playing);
    await page.selectOption("#voice", "Bass");
    assert.ok(await page.evaluate(() => playing && !voiceSample && tr.voice === 2));
    await page.click("#stop");
    step = "再読み込み後の設定";
    await toggle.uncheck();
    await page.reload();
    assert.equal(await toggle.isChecked(), false);
    console.log("voice audition OK");
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(step, e);
  process.exitCode = 1;
}).finally(() => clearTimeout(limit));

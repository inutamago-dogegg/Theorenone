if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");

// 白紙は 120 BPM、4/4。時間は左右一組のフレームで数える。
const bar = 3840, end = 8 * bar, seconds = 16;

async function wav(page) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#wav")]);
  const bytes = await fs.readFile(await file.path());
  assert.equal(bytes.toString("ascii", 8, 16), "WAVEfmt ");
  assert.equal(bytes.readUInt16LE(20), 1);
  assert.equal(bytes.readUInt16LE(22), 2);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.toString("ascii", 36, 40), "data");
  assert.equal(bytes.readUInt32LE(40), bytes.length - 44);
  const rate = bytes.readUInt32LE(24), frames = (bytes.length - 44) / 4;
  assert(rate > 0 && Number.isInteger(frames));
  const duration = frames / rate;
  const status = await page.locator("#status").innerText();
  assert(status.includes(file.suggestedFilename()), status);
  assert.equal(status.match(/(\d+\.\d+) 秒/)?.[1], duration.toFixed(2), status);
  function peak(from = 0, to = duration) {
    let max = 0;
    const limit = 44 + Math.round(to * rate) * 4;
    for (let i = 44 + Math.round(from * rate) * 4; i < limit; i += 2)
      max = Math.max(max, Math.abs(bytes.readInt16LE(i)));
    return max;
  }
  return { duration, peak };
}

async function layout(page, view, panel) {
  for (const width of [1366, 980]) {
    await page.setViewportSize({width, height:800});
    await panel.scrollIntoViewIfNeeded();
    for (const area of view === "fade" ? [page.locator(".tools"), panel] : [panel]) {
      assert(await area.evaluate(el => {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height || (!el.matches(".volumeScale") && r.left < -1) || r.right > innerWidth + 1 ||
            r.top < -1 || r.bottom > innerHeight + 1 || el.scrollWidth > el.clientWidth + 1)
          return false;
        return [...el.querySelectorAll(".effectRow, button, input, meter, span, select")].every(child => {
          const b = child.getBoundingClientRect();
          return !b.width || (b.left >= Math.max(0, r.left) - 1 && b.right <= r.right + 1 &&
            (!child.matches(".effectRow") || child.scrollWidth <= child.clientWidth + 1) &&
            (el.id === "liveEffects" || (b.top >= r.top - 1 && b.bottom <= r.bottom + 1)));
        });
      }), view + " " + width + " " + area);
    }
    if (process.env.THEORENONE_SHOTS === "1")
      await page.screenshot({path:"docs/images/finish-song/" + view + "-" + width + ".png"});
  }
  await page.setViewportSize({width:1366, height:800});
}

(async () => {
  const browser = await chromium.launch({channel:"msedge", args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1366, height:800}});
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const score = () => page.evaluate(() => src);
    const history = [await score()];
    assert(await page.evaluate(() => src === blank && !past.length));
    async function edit(label, action) {
      await action();
      const next = await score();
      assert.notEqual(next, history.at(-1), label);
      history.push(next);
      assert.equal(await page.evaluate(() => past.length), history.length - 1, label);
    }
    async function drag(target, from, dx, dy = 0) {
      await target.scrollIntoViewIfNeeded();
      const b = await target.boundingBox();
      const x = b.x + b.width * from, y = b.y + b.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, {steps:8});
      await page.mouse.up();
    }

    const lane = voice => page.locator("#arr .lane").filter({
      has:page.locator(".voiceTag").filter({hasText:new RegExp("^" + voice + "$")})
    });
    const melody = lane("Keys"), drums = lane("Drums");
    async function add(voice) {
      await edit("追加 " + voice, () => page.click("#newtrack"));
      const select = page.getByRole("combobox", {name:"内蔵音色"});
      await edit(voice, () => select.press(voice[0].toLowerCase()));
      assert.equal(await select.inputValue(), voice);
    }
    async function play(keys) {
      for (const key of keys)
        await edit(key, () => page.locator("#rest").press(key));
    }

    await play("adgfsdhgafdgshga");
    assert.equal(await page.evaluate(() => model.plan.notes.length), 16);
    await add("Bass");
    await play("af");
    assert(await page.evaluate(() => model.plan.notes.filter(n => n.track === ti).length === 2));
    await add("Drums");
    for (let i = 0; i < 3; i++) await page.getByTitle("横に縮小", {exact:true}).click();
    async function hit(name, beat) {
      const grid = page.locator("#grid");
      const position = await grid.getByText(name, {exact:true}).evaluate((label, beat) => {
        const r = label.getBoundingClientRect();
        return {x:54 + (beat + .06) * zoom, y:r.y + r.height / 2 - $("grid").getBoundingClientRect().y};
      }, beat);
      await edit(name, () => grid.click({position}));
    }
    await hit("キック", 0);
    await hit("スネア", 1);
    const button = name => page.getByRole("button", {name, exact:true});
    await edit("刻み", () => page.getByRole("button", {name:/最後まで|刻みを広げる/}).click());
    const hits = () => page.evaluate(() => model.plan.notes.filter(n => n.track === ti)
      .map(n => [n.start, n.pitch]).sort((a,b) => a[0] - b[0]));
    const pattern = count => Array.from({length:count}, (_, i) =>
      [[bar*i,36], [bar*i+960,38]]).flat();
    assert.deepEqual(await hits(), pattern(4));
    await edit("繰り返し", () => button("この4小節をもう一回").click());
    assert.equal(await page.evaluate(() => model.plan.end), end);
    assert.deepEqual(await hits(), pattern(8));
    assert.equal(await page.evaluate(() => p.start), 4 * bar);
    const clipName = await page.evaluate(() => p.name);
    await hit("スネア", 15);
    assert.deepEqual(await hits(), [...pattern(8), [end-960,38]]);

    await melody.locator(".voiceTag").click();
    assert(await page.evaluate(() => model.plan.notes.some(n => n.track === ti && n.start + n.len === model.plan.end)));
    await page.click("#effectsTab");
    await layout(page, "effects", page.locator("#liveEffects"));
    await page.click("#home");
    await page.click("#play");
    await page.waitForFunction(() => playing && anchor !== null && tick > 0 && nodes.length);
    const [ticket, start, track] = await page.evaluate(() => [generation, tick, ti]);
    const send = page.locator("#send");
    await send.scrollIntoViewIfNeeded();
    await edit("残響", async () => drag(send, .2, (await send.boundingBox()).width * .6));
    const amount = +await send.inputValue();
    assert(amount > 60);
    await page.waitForFunction(({track, amount, start}) => playing && tick > start &&
      nodes.some(n => n.effect?.sound.channels.some(c => c.track === track && c.send === amount)),
      {track, amount, start});
    assert.equal(await page.evaluate(() => generation), ticket);
    assert.equal(await page.evaluate(() => tr.fx.send), amount);
    await page.click("#stop");
    await page.click('[data-view="Mix"]');
    const master = page.locator("#songVolume");
    await layout(page, "mix", master);
    async function measuredPeak() {
      const warning = master.getByRole("button");
      await warning.click();
      await page.click("#home");
      await page.click("#play");
      await page.waitForFunction(() => playing && tick > 0);
      await page.waitForFunction(() => !playing);
      const peak = (await wav(page)).peak(0, seconds);
      // 出口の tanh と 16 bit 化を通した 0 dB の境界。
      const red = peak >= Math.floor(Math.tanh(1) * 32767);
      assert(peak > 0);
      const db = Number((await warning.innerText()).match(/([+-]?[\d.]+) dB/)?.[1]);
      assert(Math.abs(db - 20 * Math.log10(Math.atanh(peak / 32767))) < .15, "全体の最大値 " + db);
      assert.equal((await warning.innerText()).includes("音が大きすぎます"), red);
      for (const el of [warning, page.locator("#songMeter")])
        assert.equal(await el.evaluate(e => getComputedStyle(e).backgroundColor === "rgb(167, 25, 36)"), red);
      return peak;
    }
    const before = await measuredPeak();
    const volume = master.locator("input");
    await edit("全体", async () => drag(volume, .65, -(await volume.boundingBox()).width * .3));
    const gain = await page.evaluate(() => model.plan.song_volume);
    assert(gain > 0 && gain < 100);
    const after = await measuredPeak();
    assert(after < before);

    await page.click('[data-view="Arrange"]');
    const solo = drums.getByRole("button", {name:"ソロ", exact:true});
    async function drumWav() {
      const original = await score();
      await edit("ドラムをソロ", () => solo.click());
      assert(await page.evaluate(() => model.plan.notes.length > 0 &&
        model.plan.notes.every(n => model.tracks[n.track].solo && voices[model.tracks[n.track].voice] === "Drums")));
      const audio = await wav(page);
      await edit("ソロ解除", () => solo.click());
      assert.equal(await score(), original);
      return audio;
    }
    const dry = await drumWav();
    const clip = drums.locator(".clip").filter({hasText:clipName});
    await clip.click();
    assert.equal(await page.evaluate(() => p.stop), end);
    const width = await page.evaluate(() => barWidth);
    await edit("フェードアウト", () => drag(clip.locator(".fadeOut"), .5, -width));
    const levels = () => page.evaluate(() => model.plan.channels.find(c => c.track === ti)
      .automation.map(({tick,value}) => [tick,value]));
    const faded = await levels();
    assert(faded.some(([t,v]) => t === end - 1 && v === 0));
    const dot = drums.locator('[data-point][aria-label="音量 100%"]:has(+ [aria-label="音量 0%"])');
    await edit("フェード開始点", () => drag(dot, .5, -width / 4));
    const moved = await levels();
    const startOfFade = list => list.find(([t,v]) => v === 1 && t < end)[0];
    assert(startOfFade(moved) < startOfFade(faded));
    assert.deepEqual(moved.filter(([t]) => t >= end-1), faded.filter(([t]) => t >= end-1));
    const scale = drums.locator(".volumeScale");
    assert.deepEqual(await scale.locator("span").allTextContents(), ["200%","100%","0%"]);
    await layout(page, "fade", scale);
    const wet = await drumWav();
    assert.equal(wet.peak(0, 12), dry.peak(0, 12));
    assert(wet.peak(14, 16) < dry.peak(14, 16));
    assert(wet.peak(15.5, 16) < dry.peak(15.5, 16) * .5);

    const final = await wav(page);
    assert(final.duration > seconds && final.duration <= seconds + 10);
    assert(final.peak(0, .03) > 32);
    const tail = final.peak(seconds);
    assert(tail > 32 && final.peak(final.duration - .01) < tail);
    // 末尾は最後に -60 dB を超えた 10 ms 窓。丸め前の無音は要求しない。
    assert(final.peak(final.duration - .01) <= 65, "末尾が -54 dB を超える");
    assert.equal(await score(), history.at(-1));
    for (const [id, states] of [["undo", history.slice(0,-1).reverse()], ["redo", history.slice(1)]]) {
      for (const expected of states) {
        await page.click("#" + id);
        assert.equal(await score(), expected, id);
      }
      assert(await page.isDisabled("#" + id));
    }
    assert.deepEqual(errors, []);
    console.log("finish-song OK");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

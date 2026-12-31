const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const context = vm.createContext({ assert });
for (const name of ["language", "pattern", "functions", "model", "export-loudness", "song-volume"])
  vm.runInContext(fs.readFileSync("src/" + name + ".js", "utf8"), context);
vm.runInContext(`
  for (const old of [blank, blank.replaceAll("\\n", "\\r\\n") + "\\r\\n"]) {
    const song = parse(old);
    assert.equal(songVolumeText(song, 100), old);
    assert(!Object.hasOwn(song.plan, "song_volume"));
    for (const volume of [0, 50, 150]) {
      const saved = songVolumeText(song, volume);
      const reopened = parse(saved);
      assert.equal(reopened.plan.song_volume, volume);
      assert(songVolumeOnly(song, reopened));
      assert.equal(songVolumeText(reopened, 100), old);
      assert.throws(() => parse("song_volume 50\\n" + saved));
    }
    for (const v of [-1, 151, 0.5]) assert.throws(() => parse(songVolumeText(song, v)));
  }
`, context);
// Peak hold must run without a mounted mixer and ignore skipped blocks.
vm.runInContext(`
  const mini = {classList:{toggle(_, on){ mini.red = on; }}, setAttribute(){}};
  const $ = id => id === "songMeter" ? mini : null;
  let songIdentity = 1;
  const data = {when:0, start:1, master:[
    [0, [], [10, 10]], [44100, [], [.5, .5]],
    [44200, [], [10 ** (14.9/20), 0]], [44300, [], [0, 0]]
  ]};
  drawSongPeak(data, 44100);
  assert.equal(mini.red, false);
  drawSongPeak(data, 44300);
  assert.equal(mini.red, true);
  assert(mini.title.includes("+14.9 dB"));
  drawSongPeak(null, 0);
  assert.equal(mini.red, true);
  songIdentity++;
  drawSongPeak(null, 0);
  assert.equal(mini.red, false);
`, context);
if (process.argv.includes("--model-only")) {
  console.log("song-volume model OK");
  return;
}
if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ channel: "msedge", args: ["--mute-audio"] });
  try {
    const p = await browser.newPage({ viewport: { width: 1366, height: 800 } });
    const errors = [];
    p.on("pageerror", e => errors.push(e.message));
    await p.goto(require("./app.cjs").url);
    const old = await p.evaluate(() => {
      const parts = Array.from({length:8}, (_, i) => trackText("Part_" + i)
        .replace("mix 80", "mix 150")
        .replace("bars 4", "bars 4\n    [C4 E4 G4 B4]:1/1"));
      update("tempo 60\nmeter 4/4\n" + parts.join("\n"));
      seek(0);
      return src;
    });
    await p.click('[data-view="Mix"]');
    for (const width of [1366, 980]) {
      await p.setViewportSize({ width, height:800 });
      assert(await p.evaluate(() => {
        const rack = $("rack"), panel = $("songVolume");
        const part = rack.firstElementChild;
        for (const selector of [".stripMeters", "input"]) {
          const a = panel.querySelector(selector).getBoundingClientRect();
          const b = part.querySelector(selector).getBoundingClientRect();
          if (Math.abs(a.top-b.top) > 1 || Math.abs(a.height-b.height) > 1 ||
              Math.abs((a.left-panel.getBoundingClientRect().left) -
                       (b.left-part.getBoundingClientRect().left)) > 1) return false;
        }
        rack.scrollLeft = 0;
        const right = panel.getBoundingClientRect().right;
        rack.scrollLeft = rack.scrollWidth;
        return Math.abs(panel.getBoundingClientRect().right - right) < 1 &&
          right <= innerWidth && panel.scrollWidth <= panel.clientWidth;
      }));
    }
    const warning = p.locator("#songVolume button");
    const normalHeight = (await warning.boundingBox()).height;
    const mini = p.locator("#songMeter");
    await p.click('[data-view="Arrange"]');
    await mini.press("Enter");
    assert(await warning.isVisible());
    await p.click('[data-view="Arrange"]');
    await p.click("#play");
    await p.waitForSelector("#songMeter.overload");
    assert(await warning.isHidden());
    await mini.click();
    assert(await warning.isVisible());
    assert.match(await warning.innerText(), /^音が大きすぎます\n\+\d+\.\d dB$/);
    assert.equal((await warning.boundingBox()).height, normalHeight);
    // 色は少しかけて変わるので、変わり終わるのを待つ。
    await p.waitForFunction(() => [document.querySelector("#songVolume button"), $("songMeter")]
      .every(el => getComputedStyle(el).backgroundColor === "rgb(167, 25, 36)"));
    await p.waitForFunction(() => $("songVolume").textContent.includes("音が大きすぎます"));
    const ticket = await p.evaluate(() => generation);
    const box = await p.locator("#songVolume input").boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height * 0.35);
    await p.mouse.down();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height, {steps:6});
    await p.waitForFunction(() => [...document.querySelectorAll("#songVolume meter")]
      .every(m => m.value === -60));
    assert.equal(await p.evaluate(() => src), old);
    await p.mouse.up();
    assert.equal(await p.evaluate(() => playing && generation), ticket);
    assert.match(await warning.innerText(), /音が大きすぎます/);
    assert(await mini.evaluate(el => el.classList.contains("overload")));
    await warning.click();
    await p.waitForTimeout(150);
    assert.doesNotMatch(await warning.innerText(), /音が大きすぎます/);
    assert.equal(await p.locator("#songMeter.overload, #songVolume .overload").count(), 0);
    assert.equal((await warning.boundingBox()).height, normalHeight);
    assert.equal(await p.evaluate(() => parse(src).plan.song_volume), 0);
    await p.click("#undo");
    assert.equal(await p.evaluate(() => src), old);
    assert.deepEqual(errors, []);
    console.log("song-volume OK");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

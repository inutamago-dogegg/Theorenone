if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
(async () => {
  const browser = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await browser.newPage({ viewport: { width: 1500, height: 960 } });
    p.on("pageerror", (e) => console.log("ERROR", e.message));
    p.setDefaultTimeout(20000);
    await p.goto(require("./app.cjs").url);
    await require("./menu.cjs").press(p,"library");
    await p.setInputFiles("#refFile", process.env.THEO_REFERENCE);
    await p.waitForFunction(() => $("metrics").textContent.includes("RMS"));
    await p.fill("#refEnd", "60");
    await p.click("#analyze");
    await p.waitForFunction(() => $("metrics").textContent.includes("RMS"));
    await p.click("#refFine summary");
    for (const [id, value] of Object.entries({
      refTempo: "80",
      beatOffset: "0",
      refAccent: "0",
      refBeats: "4",
    }))
      await p.fill("#" + id, value);
    await p.click("#refBand summary");
    console.log(
      await p.evaluate(() =>
        ["refBank", "refHigh", "refMid", "refLow"].map(
          (id) => $(id).selectedOptions[0]?.text,
        ),
      ),
    );
    await p.click("#bandPlay");
    await p.waitForFunction(
      () =>
        !!audition ||
        (!$("refBandStatus").textContent.includes("小節") &&
          !["", "コードを解析中…", "楽器を準備中…"].includes(
            $("refBandStatus").textContent,
          )),
      null,
      { timeout: 60000 },
    );
    console.log(await p.innerText("#refBandStatus"));
    assert(await p.evaluate(() => !!audition));
    await p.click("#bandStop");
    await p.click("#bandEdit");
    await p.waitForTimeout(600);
    console.log(
      await p.evaluate(() => [
        $("refBandStatus")?.textContent,
        model.plan.notes.length,
        model.tracks.length,
        playbackInfo(),
      ]),
    );
    assert(
      await p.evaluate(
        () =>
          original !== null &&
          !showA &&
          model.tracks.length === 3 &&
          model.plan.regions.length === 3,
      ),
    );
    const result = await p.evaluate(async () => {
      const wav = await request("wav", model.plan),
        pcm = new Int16Array(wav, 44);
      let peak = 0,
        sum = 0,
        clips = 0;
      for (let v of pcm) {
        peak = Math.max(peak, Math.abs(v));
        sum += v * v;
        if (Math.abs(v) >= 32767) clips++;
      }
      return {
        peak,
        db: 10 * Math.log10(sum / pcm.length / 32768 ** 2),
        clips,
        duration: pcm.length / 88200,
      };
    });
    console.log(result);
    assert.equal(result.clips, 0);
    assert(result.peak > 300 && Math.abs(result.duration - 60) < 0.002);
    if (process.env.THEO_OUTPUT) {
      const score = await p.evaluate(() => src);
      fs.writeFileSync(
        path.join(process.env.THEO_OUTPUT, "Title-Instruments.theo"),
        score,
      );
      const [dl] = await Promise.all([
        p.waitForEvent("download"),
        require("./menu.cjs").press(p,"wav"),
      ]);
      await dl.saveAs(
        path.join(process.env.THEO_OUTPUT, "Title-Instruments.wav"),
      );
    }
    await p.click("#cancel");
    assert(await p.evaluate(() => model.plan.notes.length === 0));
  } finally {
    await browser.close();
  }
})();

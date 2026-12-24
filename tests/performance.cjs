const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(15000);
    await p.goto("http://127.0.0.1:17846");
    await p.selectOption("#beatUnit", "1/4.");
    assert.equal(await p.inputValue("#tempo"), "80");
    assert.equal(await p.evaluate(() => model.plan.bpm), 120);
    await p.selectOption("#keepTempo", "number");
    await p.selectOption("#beatUnit", "1/8");
    assert.equal(await p.evaluate(() => model.plan.bpm), 40);
    const result = await p.evaluate(() => {
      const test = blank
        .replace("bars 4", "bars 4\n R C4(+15c)")
        .replace(
          "use part1",
          "use part1 swing=60 timing=12 strength=8 duration=5 seed=42",
        );
      const song = parse(test),
        n = song.plan.notes[0];
      return [
        JSON.stringify(song.plan.notes) ===
          JSON.stringify(parse(test).plan.notes),
        song.tracks[0].clips[0].notes[0].start,
        n.detune,
        Math.abs(n.start - 576) <= 24,
        n.vel >= 88 && n.vel <= 104,
      ];
    });
    assert.deepEqual(result, [true, 480, 15, true, true]);
    console.log("performance timing and tempo units OK");
  } finally {
    await b.close();
  }
})();

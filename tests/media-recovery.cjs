if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await b.newPage();
    await p.goto(require("./app.cjs").url);
    const out = await p.evaluate(async () => {
      const tick = await (await fetch("/tick.wav")).arrayBuffer();
      const file = new File([tick], "tick.wav");
      await insertAudioFiles([file]);
      const region = tr.regions[0];
      const missing = src.replaceAll(region.id, "0".repeat(32));
      const wrong = new File([wavBytes(5000)], "tick.wav");
      const a = await resolveMedia(parse(missing), [wrong]);
      const b = await resolveMedia(parse(missing), [
        wrong,
        new File([tick], "renamed.wav"),
      ]);
      const recovered = parse(b.text);
      const archive = await unpack(await pack(recovered));
      return [
        a.text === missing,
        a.report.includes("同名"),
        b.report.includes("再接続 1 件"),
        mediaHints(recovered.lines).has(recovered.tracks[0].regions[0].id),
        mediaHints(parse(archive).lines).has(
          parse(archive).tracks[0].regions[0].id,
        ),
      ];
    });
    assert.deepEqual(out, [true, true, true, true, true]);
    console.log("media matching OK");
  } finally {
    await b.close();
  }
})();

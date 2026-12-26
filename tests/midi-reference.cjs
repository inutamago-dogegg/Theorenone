if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright"),
  path = require("node:path"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(25000);
    await p.goto(require("./app.cjs").url);
    const original = await p.evaluate(() => src);
    await p.click("#library");
    await p.click("#midiSource summary");
    await p.setInputFiles(
      "#refMidi",
      path.join(
        process.env.THEORENONE_FIXTURES,
        "Op126-timing.mid",
      ),
    );
    await p.waitForFunction(() => $("refMidiTrack").options.length > 0);
    await p.fill("#refMidiEnd", "15360");
    await p.click("#listenMidi");
    await p.waitForFunction(() => !!audition);
    assert.equal(await p.evaluate(() => src), original);
    await p.click("#stopMidi");
    await p.check("#refMidiSeconds");
    await p.click("#copyMidi");
    assert(await p.evaluate(() => c.notes.length > 0 && c.notes.length < 2076));
    await p.click("#undo");
    assert.equal(await p.evaluate(() => src), original);
    console.log("MIDI range audition, transfer and undo OK");
  } finally {
    await b.close();
  }
})();

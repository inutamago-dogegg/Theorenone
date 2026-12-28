if (require("./app.cjs").standalone(module)) return;
const songs=require('./own-songs.cjs'), {short}=songs.create();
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
    await require("./menu.cjs").press(p,"library");
    await p.click("#midiSource summary");
    await p.setInputFiles(
      "#refMidi",
      short.file,
    );
    await p.waitForFunction(() => $("refMidiTrack").options.length > 0);
    assert.equal(await p.locator("#refMidiTrack option").count(),2);
    assert.equal(+await p.inputValue("#refMidiEnd"),short.end);
    await p.fill("#refMidiEnd", "15360");
    await p.click("#listenMidi");
    await p.waitForFunction(() => !!audition);
    assert.equal(await p.evaluate(() => src), original);
    await p.click("#stopMidi");
    await p.check("#refMidiSeconds");
    await p.click("#copyMidi");
    const expected=short.notes.filter(([start,,ch])=>ch===0 && start<15360);
    assert(expected.length>0 && expected.length<short.notes.length);
    assert.deepEqual(await p.evaluate(()=>c.notes.map(n=>[n.pitch,n.vel])),expected.map(n=>n.slice(3,5)));
    await p.click("#undo");
    assert.equal(await p.evaluate(() => src), original);
    console.log("MIDI range audition, transfer and undo OK");
  } finally {
    await b.close();
  }
})();

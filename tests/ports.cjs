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
    p.setDefaultTimeout(6000);
    await p.goto(require("./app.cjs").url);
    const result = await p.evaluate(async () => {
      const key = await storeAudio(
        new AudioBuffer({
          numberOfChannels: 2,
          length: 44100,
          sampleRate: 44100,
        }),
      );
      update(blank + "\n" + trackText("KeyTrack"));
      edit((lines) =>
        lines.splice(
          tr.end,
          0,
          "  region " + key + " 0 0 44100",
          "  insert a.vst3 " + "1".repeat(32) + " 0 KeyTrack post 60 1 1",
        ),
      );
      const calls = [];
      plugin = async (args) => {
        if (args.action === "list") return { result: [] };
        calls.push(args);
        return { id: args.source, result: { latency: 0, frames: 352800 } };
      };
      tr.inserts.forEach(enableInstrument);
      await prepareInstruments(model.plan);
      let blocked = false;
      try {
        parse(src.replace("KeyTrack post", "Unknown post"));
      } catch {
        blocked = true;
      }
      return [
        blocked,
        calls[0].level,
        calls[0].input,
        calls[0].output,
        calls[0].keyAudio.length,
      ];
    });
    assert.deepEqual(result, [true, 0.6, 1, 1, 32]);
    await require("./menu.cjs").press(p,"sound");
await p.click('[data-sound="1"]')

    await p.click(".busPorts summary");
    await p.locator(".busPorts select").first().selectOption("bus:3");
    await p.locator(".busPorts select").nth(1).selectOption("pre");
    await p
      .locator(".busPorts")
      .getByText("配線を反映", { exact: true })
      .click();
    assert.equal(await p.evaluate(() => tr.inserts[0].io.bus), 3);
    await p.getByText("バイパス", { exact: true }).first().click();
    assert.match(await p.evaluate(() => src), /1 bus:3 pre 60 1 1/);

    await p.click('[data-sound="4"]')
await p.click("#vstPorts summary");
    await p.check("#enablePorts");
    await p.selectOption("#midiPort", "1");
    await p.selectOption("#audioPort", "2");
    await p.click("#savePorts");
    assert.deepEqual(await p.evaluate(() => parse(src).tracks[0].ports), {
      eventBus: 1,
      output: 2,
    });
    await p.click("#vstPorts summary");
    await p.click("#receiveNotes");
    await p.click("#vstPorts summary");
    await p.click("#routeAudio");
    assert.deepEqual(await p.evaluate(async()=>{
      let sent;
      plugin=async args=>{sent=args;return {id:"a".repeat(32),result:{returns:{1:"b".repeat(32)}}}};
      const score=parse(src.replace("instrument", "vst demo.vst3 "+"1".repeat(32)+" -\n  instrument").replaceAll("bars 4","bars 4\n C4"));
      enableInstrument(score.tracks[0].vst);
      const out=await renderVoices(score.plan);
      return [sent.notes.find(n=>n.length===6)?.[5],sent.returns,out.regions.find(r=>r.id==="b".repeat(32))?.track,out.notes.map(n=>n.track)];
    }),[1,[1],1,[1]]);
    const mapped=await p.evaluate(async()=>{
      const id=model.tracks[0].regions[0].id;
      const text=src.replace("vst_return 1 KeyTrack","vst_return 1 KeyTrack "+id);
      const song=parse(text);
      const file=await pack(song);
      const restored=parse(await unpack(file));
      return restored.tracks[0].returns[0].frozen===restored.tracks[0].regions[0].id;
    });
    assert(mapped);
    console.log("FX and instrument port routing OK");
  } finally {
    await b.close();
  }
})();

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
    p.setDefaultTimeout(15000);
    await p.goto(require("./app.cjs").url);
    assert(
      await p.evaluate(() => {
        const song = parse(blank + "\n// preserved");
        const files = splitSelected(song, [
          { item: song.tracks[0], path: "tracks/demo.music" },
          { item: song.tracks[0].clips[0], path: "lib/sub/phrase.music" },
        ]);
        return (
          files.get("tracks/demo.music").includes("../lib/sub/phrase.music") &&
          mergeMusic(files) === song.lines.join("\n")
        );
      }),
    );

    assert.deepEqual(
      await p.evaluate(() => {
        const def =
          'plugin vital {\n format vst3\n name "Vital"\n}\ninstrument pad {\n plugin vital\n state "' +
          "a".repeat(32) +
          '"\n parameters {\n volume 0.72\n }\n}\n';
        const song = parse(
          def +
            (blank + "\n" + trackText("Second")).replaceAll(
              'instrument "Piano"',
              "instrument pad",
            ),
        );
        return song.plan.instruments.map((v) => [
          v.plugin,
          v.parameters[0].value,
        ]);
      }),
      [
        ["Vital.vst3", 0.72],
        ["Vital.vst3", 0.72],
      ],
    );
    await p.evaluate(() =>
      update(
        blank.replace(
          'instrument "Piano"',
          'instrument "Keys"\n  vst example.vst3 ' + "1".repeat(32) + " -",
        ),
      ),
    );
    await require("./menu.cjs").press(p,"sound");
await p.click('[data-sound="3"]')

    await p.click("#sharedVoice summary");
    await p.fill("#definitionName", "Shared");
    await p.click("#storeDefinition");
    assert.equal(await p.evaluate(() => tr.voiceRef), "Shared");
    assert.equal(
      await p.evaluate(() => parse(src).tracks[0].vst.plugin),
      "example.vst3",
    );
    assert.equal(
      await p.evaluate(async () => {
        const meta = {
          name: "example",
          version: "1",
          manufacturer: "test",
          classId: "1234".repeat(8),
        };
        const bytes = new TextEncoder().encode(
          JSON.stringify(meta) + "\nstate",
        );
        const res = await fetch("/voice-state", {
          method: "POST",
          body: bytes,
        });
        const state = await res.text();
        const file = await pack(
          parse(src.replace("1".repeat(32), state)),
          true,
        );
        const t = parse(await unpack(file)).tracks[0];
        const data = await request("voice-state/" + t.vst.state, {});
        const recovered = JSON.parse(
          new TextDecoder().decode(data).split("\n")[0],
        );
        return (
          t.vst.state !== state &&
          recovered.classId === meta.classId &&
          recovered.manufacturer === meta.manufacturer
        );
      }),
      true,
    );
    console.log("named definitions OK");
  } finally {
    await b.close();
  }
})();

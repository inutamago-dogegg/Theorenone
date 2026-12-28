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
    const beat = async (id, value) => {
      await p.click("#tempoMap");
      await p.selectOption("#" + id, value);
      await p.click("#map button:text-is('閉じる')");
    };
    await beat("beatUnit", "1/4.");
    assert.equal(await p.inputValue("#tempo"), "80");
    assert.equal(await p.evaluate(() => model.plan.bpm), 120);
    await beat("keepTempo", "number");
    await beat("beatUnit", "1/8");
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
    assert.deepEqual(
      await p.evaluate(() => {
        const source =
          "dynamics pp=22 mf=70\narticulation_map violin_map {\n pizzicato keyswitch D0\n}\n" +
          blank
            .replace(
              "instrument",
              "articulation_map violin_map\n articulation pizzicato\n dynamics mf=84\n instrument",
            )
            .replace("bars 4", "bars 4\n C4(mf) C4(pp)");
        const song = parse(source),
          events = [[0, 1, 60, 84]];
        sendArticulation(events, song.tracks[0]);
        return [events[0][2], ...song.plan.notes.map((n) => n.vel)];
      }),
      [14, 84, 22],
    );
    assert.equal(
      await p.evaluate(() => {
        const data = captureGroove(
          { bars: 1, notes: [{ start: 510 }, { start: 530 }] },
          3840,
        );
        const text = placeText({ name: "part1", groove: data }, 1);
        return parse(
          blank
            .replace("bars 4", "bars 4\n R C4")
            .replace("at bar 1 use part1", text),
        ).plan.notes[0].start;
      }),
      508,
    );
    assert.deepEqual(
      await p.evaluate(() => {
        const text = noteText({
          start: 120,
          pitch: 60,
          len: 480,
          vel: 90,
          cents: -7.5,
          offsetMs: 15,
        });
        const n = parse(blank.replace("bars 4", "bars 4\n " + text)).tracks[0]
          .clips[0].notes[0];
        return [n.cents, n.offsetMs, n.start];
      }),
      [-7.5, 15, 120],
    );
    await p.evaluate(() =>
      update(
        blank + "\ntempo_at 0 500003 linear // first\ntempo_at 3840 600000",
      ),
    );
    const original = await p.evaluate(() => model.plan.tempos);
    await beat("keepTempo", "speed");
    await beat("beatUnit", "1/4.");
    assert.deepEqual(
      await p.evaluate(() => model.plan.tempos.map((t) => [t.tick, t.us])),
      original.map((t) => [t.tick, t.us]),
    );
    assert.match(await p.evaluate(() => src), /500003 linear 1\/4\. .*first/);
    assert.deepEqual(
      await p.evaluate(() => {
        const text =
          blank.replace("bars 4", "bars 4\n  C4") + "\nmidi_event 0 1 4 0 40";
        return [
          parse(text).plan.notes[0].voice,
          parse(text.replace("mix 80", "follow_program\n  mix 80")).plan
            .notes[0].voice,
        ];
      }),
      [13, 53],
    );
    console.log("performance timing and tempo units OK");
  } finally {
    await b.close();
  }
})();

const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  path = require("node:path");
(async () => {
  const b = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(30000);
    p.on("pageerror", (err) => console.log(err.message));
    await p.goto("http://127.0.0.1:17846");
    await p.setInputFiles(
      "#file",
      path.join(
        process.env.LOCALAPPDATA,
        "Theorenone",
        "validation",
        "roundtrip.theo",
      ),
    );
    await p.waitForFunction(() => model.plan.notes.length === 2076);
    await p.evaluate(() => {
      selected = noteKey(c.notes[0]);
      draw();
    });
    await p.click("#library");
    await p.setInputFiles(
      "#refFile",
      path.join(
        process.env.LOCALAPPDATA,
        "Theorenone",
        "validation",
        "Chopin-Op55-2.ogg",
      ),
    );
    await p.waitForFunction(() => $("metrics").textContent.includes("RMS"));
    await p.fill("#refStart", "8");
    await p.fill("#refEnd", "10");
    await p.click("#partTools summary");
    await p.click("#extractParts");
    await p.waitForSelector("#partResults");
    assert((await p.locator("#partNote option").count()) > 0);
    const before = await p.evaluate(() => src);
    await p.selectOption("#partChoice", { index: 2 });
    await p.click("#soloPart");
    assert.equal(await p.evaluate(() => audition.buffer.length), 88200);
    await p.click("#silencePart");
    await p.locator("#partEdit input").last().fill("63");
    await p.click("#fixPart");
    await p.selectOption("#partMethod", "persistent");
    await p.click("#extractParts");
    await p.waitForSelector("#partResults");
    assert.match(await p.textContent("#partStatus"), /広帯域/);
    assert.equal(await p.locator("#partEdit input").last().inputValue(), "63");
    await p.click("#analyze");
    await p.waitForFunction(() => $("metrics").textContent.includes("RMS"));
    await p.click("#saveRef");
    await p.waitForFunction(() => $("refList").options.length === 2);
    await p.selectOption("#partMethod", "parts");
    await p.selectOption("#refList", { index: 1 });
    await p.waitForFunction(() => $("partMethod").value === "persistent");
    await p.click("#extractParts");
    await p.waitForSelector("#partResults");
    assert.equal(await p.locator("#partEdit input").last().inputValue(), "63");
    const [file] = await Promise.all([
      p.waitForEvent("download"),
      p.click("#partMidi"),
    ]);
    assert.equal(
      require("fs")
        .readFileSync(await file.path())
        .toString("ascii", 0, 4),
      "MThd",
    );
    assert.equal(await p.evaluate(() => src), before);

    await p.check("#reuseVelocity");
    await p.click("#reusePart");
    assert.equal(await p.evaluate(() => selectedNotes()[0].vel), 63);
    await p.click("#undo");
    assert.equal(await p.evaluate(() => src), before);
    console.log("separation, corrections, MIDI and scoped reuse OK");
  } finally {
    await b.close();
  }
})();

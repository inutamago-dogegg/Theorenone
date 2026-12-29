if (require("./app.cjs").standalone(module)) return;
const songs=require('./own-songs.cjs'), {short,wave}=songs.create();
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
    await p.goto(require("./app.cjs").url);
    await songs.open(p,short);
    await p.evaluate(() => {
      selected = noteKey(c.notes[0]);
      draw();
    });
    await require("./menu.cjs").press(p,"library");
    await p.setInputFiles(
      "#refFile",
      wave.file,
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
    assert.equal(await p.evaluate(() => audition.buffer.length), 2*wave.rate);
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
    await p.waitForFunction(() => $("partMethod").value === "persistent").catch(async error => {
      // 開けなかった理由は画面の知らせに出る。
      throw Error(error.message+" "+await p.evaluate(() => JSON.stringify([$("status").textContent,
        $("refList").value,$("metrics").textContent,logs.slice(0,5).map(x => x.message)])));
    });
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

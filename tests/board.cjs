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
    p.setDefaultTimeout(10000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message + " " + e.stack));

    await p.goto(require("./app.cjs").url);
    await p.click("#control");
    await p.click("#songMenuButton").then(()=>p.click("[data-view=All]"));
    await p.waitForTimeout(400);
    assert.deepEqual(errors, []);
    assert.equal(await p.locator(".boardGrid>details[open]").count(), 10);
    assert.deepEqual(
      await p.evaluate(() =>
        [...document.querySelectorAll("[id]")]
          .filter((x) => x.id && document.getElementById(x.id) !== x)
          .map((x) => x.id),
      ),
      [],
    );
    await p.click(".boardGrid>details:first-child>summary");

    await p.click(".boardGrid>details:nth-child(2) .zoomTile");
    assert.equal(await p.locator(".boardGrid>details:visible").count(), 1);
    await p.click(".maxTile .zoomTile");
    const [popup] = await Promise.all([
      p.waitForEvent("popup"),
      p.click(".boardGrid>details:nth-child(2) .popTile"),
    ]);
    assert(await popup.locator(".tileBody").isVisible());
    await p.click(".boardGrid>details:nth-child(2) .popTile");
    await p.dragAndDrop(
      ".boardGrid>details:nth-child(2)>summary",
      ".boardGrid>details:nth-child(3)>summary",
    );
    assert.equal(
      await p
        .locator(".boardGrid>details:nth-child(2)")
        .getAttribute("data-name"),
      "ミキサー",
    );
    await require("./menu.cjs").press(p,"dualCode");
    assert(await p.isVisible("#editor"));
    await require("./menu.cjs").home(p);
    await p.click("#songMenuButton").then(()=>p.click("[data-view=All]"));
    await p.reload();
    await p.waitForSelector(".boardGrid");
    assert.equal(await p.locator(".boardGrid>details[open]").count(), 9);
    assert.deepEqual(errors, []);

    assert.equal(
      await p
        .locator(".boardGrid>details:nth-child(2)")
        .getAttribute("data-name"),
      "ミキサー",
    );
    await p.evaluate(() => revealTile("和声"));
    assert.equal(await p.locator(".boardGrid>details[open]").count(), 10);
    await p.evaluate(() => update(blank + "\n" + trackText("Another")));
    await p.selectOption("#boardTrack", "1,0");
    await p.waitForFunction(() =>
      $("tile-和声").previousElementSibling.textContent.includes("Another"),
    );
    assert.equal(await p.evaluate(() => tr.name), "Another");
    console.log("panel grid OK");
  } finally {
    await b.close();
  }
})();

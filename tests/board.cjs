const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(3500);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message + " " + e.stack));

    await p.goto("http://127.0.0.1:17846");
    await p.selectOption("#workspace", "All");
    await p.waitForTimeout(400);
    assert.deepEqual(errors, []);
    assert.equal(await p.locator(".boardGrid>details[open]").count(), 13);
    assert.deepEqual(
      await p.evaluate(() =>
        [...document.querySelectorAll("[id]")]
          .filter((x) => x.id && document.getElementById(x.id) !== x)
          .map((x) => x.id),
      ),
      [],
    );
    await p.click(".boardGrid>details:first-child>summary");
    await p.click("#dualCode");
    assert(await p.isVisible("#editor"));
    await p.selectOption("#workspace", "Arrange");
    await p.selectOption("#workspace", "All");
    await p.reload();
    await p.waitForSelector(".boardGrid");
    assert.equal(await p.locator(".boardGrid>details[open]").count(), 12);
    assert.deepEqual(errors, []);
    console.log("panel grid OK");
  } finally {
    await b.close();
  }
})();

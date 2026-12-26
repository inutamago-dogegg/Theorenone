if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
    p.setDefaultTimeout(10000);
    await p.goto(require("./app.cjs").url);
    await p.locator(".row button[aria-label='ミュート']").first().click();
    await p.click("#play");
    await p.hover("#stop");
    for (const theme of ["", "fire", "indigo", "moon"]) {
      for (const grey of [false, true]) {
        const state = await p.evaluate(
          ({ theme, grey }) => {
            if (theme) document.documentElement.dataset.theme = theme;
            else delete document.documentElement.dataset.theme;
            document.documentElement.style.filter = grey
              ? "grayscale(1)"
              : "none";
            logStatus("試験", "Warning");
            const mute = document.querySelector(
              ".row button[aria-pressed=true]",
            );
            return [
              getComputedStyle(mute).textDecorationLine,
              getComputedStyle($("status"), "::before").content.includes(
                "注意",
              ),
              getComputedStyle($("stop")).textDecorationLine,
              $("play").textContent,
            ];
          },
          { theme, grey },
        );
        assert.deepEqual(state, ["underline", true, "underline", "Ⅱ"]);
        const data = await p.screenshot();
        assert(data.length > 2000);
        if (grey)
          assert(
            await p.evaluate(async (base64) => {
              const image = await createImageBitmap(
                await (await fetch("data:image/png;base64," + base64)).blob(),
              );
              const canvas = document.createElement("canvas");
              canvas.width = image.width;
              canvas.height = image.height;
              const g = canvas.getContext("2d");
              g.drawImage(image, 0, 0);
              const pixels = g.getImageData(
                0,
                0,
                image.width,
                image.height,
              ).data;
              for (let i = 0; i < pixels.length; i += 148)
                if (
                  Math.abs(pixels[i] - pixels[i + 1]) > 2 ||
                  Math.abs(pixels[i] - pixels[i + 2]) > 2
                )
                  return false;
              return true;
            }, data.toString("base64")),
          );
      }
    }
    await p.click("#stop");
    console.log("four themes, color and grayscale status cues OK");
  } finally {
    await b.close();
  }
})();

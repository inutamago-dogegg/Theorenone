if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({channel:"msedge", args:["--mute-audio"]});
  try {
    const p = await b.newPage();
    const errors = [];
    p.on("pageerror", e => errors.push(e.message));
    await p.context().cookies();
    await p.goto(require("./app.cjs").url);
    p.setDefaultTimeout(5000);
    await p.evaluate(() => update(blank + "\n" + trackText("Bass") + "\n" + trackText("Drums")));
    for (const [width,height] of [[1440,900],[1280,720]]) {
      await p.setViewportSize({width,height});
      for (const id of ["openSoundList","prompt","roll"]) {
        const el = p.locator("#" + id);
        const box = await el.boundingBox();
        assert(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, id);
      }
      assert(await p.evaluate(() => $("timeline").getBoundingClientRect().bottom >=
        document.querySelectorAll(".lane")[2].getBoundingClientRect().bottom));
    }
    await p.evaluate(()=>$("aiMore").open=true);
    await p.selectOption("#engine",{index:0});
    await p.fill("#prompt","音量を65");
    await p.locator(".row b").nth(1).click();
    assert.equal(await p.inputValue("#prompt"),"音量を65");
    await require("./menu.cjs").reveal(p,"phraseIntent");
    await p.fill("#phraseIntent","キックと同期");
    await require("./menu.cjs").press(p,"recordIntent");
    await require("./sound-steps.cjs").choose(p,"Bass");
    assert.equal(await p.evaluate(() => voices[tr.voice]),"Bass");
    await p.click("#execute");
    await p.locator(".row b").nth(2).click();
    assert.equal(await p.evaluate(() => tr.gain),80);
    await p.click("#proposalTarget");
    assert.deepEqual(await p.evaluate(() => [tr.name, tr.gain]),["Bass",65]);
    await p.click("#cancel");
    await p.evaluate(() => {
      const row = c.end;
      operate({method:"propose",base:revision,changes:[
        {line:row+1,before:[],after:["    at 1:1:0 C4"],purpose:"単音の表示テスト"}
      ]});
    });
    assert.equal(await p.locator(".note.difference").count(),1);
    await p.click("#a");
    assert.equal(await p.locator(".priorNote").count(),1);
    await p.click("#b");
    await require("./menu.cjs").reveal(p,"phraseIntent");
    await p.fill("#phraseIntent","裏拍");
    await require("./menu.cjs").press(p,"recordIntent");
    assert(await p.locator("#changes input").first().isDisabled());
    await p.click("#accept");
    assert.equal(await p.evaluate(() => tr.designs[0].values[2]),"裏拍");
    await require("./menu.cjs").press(p,"sound");
    assert(await p.evaluate(() => {
      const dock = $("studio").getBoundingClientRect();
      return dock.right <= $("aiRail").getBoundingClientRect().left + 1 &&
        dock.top >= $("refLane").getBoundingClientRect().bottom;
    }));
    assert.deepEqual(errors,[]);
    console.log("composition workflow OK");
  } finally { await b.close(); }
})();

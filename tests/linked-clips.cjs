// つながったクリップを直すと、一緒に変わった小節がその場で分かり、触った所だけの変更に直せる。
const assert = require("node:assert/strict");
(async()=>{
  const browser = await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}});
    await page.goto(require("./app.cjs").url);
    await page.evaluate(()=>{
      const own = blank.replace("bars 4","bars 2\n    at 0/1 E4:1/1");
      update(own.replace("at bar 1 use part1","at bar 1 use part1\n  at bar 5 use part1"));
      select(0,1);
    });
    const start = await page.evaluate(()=>src);
    const sounds = pitch=>page.evaluate(pitch=>model.plan.notes.filter(n=>n.pitch===pitch).map(n=>model.grid.number(n.start)),pitch);
    const cell = async()=>{
      const box = await page.locator("#grid .ruler").boundingBox();
      await page.mouse.click(box.x+420,box.y+190);
      if (process.env.SHOT) await page.screenshot({path:process.env.SHOT});
    };
    await cell();
    const added = await page.evaluate(()=>gridNotes.find(n=>n.pitch!==64)?.pitch);
    assert.ok(added,"マス目に音が入る");
    assert.equal((await sounds(added)).length,2);
    const note = page.locator("#callout");
    assert.match(await note.innerText(),/^1〜2小節も一緒に変わりました/);
    await note.getByRole("button",{name:"5〜6小節だけ変える"}).click();
    const at = await sounds(added);
    assert.equal(at.length,1);
    assert(at[0]>=5,"直した小節にだけ残る");
    assert.equal((await sounds(64)).length,2,"元からの音はどちらにも残る");
    // 分けた後は、どちらを直しても、もう片方は変わらない。
    await page.evaluate(()=>select(0,0));
    assert.equal(await page.evaluate(()=>new Set(tr.places.map(q=>q.name)).size),2);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal((await sounds(added)).length,2,"一度の取り消しで、分ける前に戻る");
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>src),start);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

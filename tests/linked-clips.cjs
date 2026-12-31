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
    // 一緒に変わった小節が画面の外にあっても、マウスに長く触れていなくても、直しているクリップの下に出る。
    for (const [far,seen] of [[60,"直したクリップ"],[5,"変わったクリップ"]]) {
      await page.evaluate(far=>{
        const own = blank.replace("bars 4","bars 2\n    at 0/1 E4:1/1");
        update(own.replace("clip part1","clip far"+far).replace("at bar 1 use part1","at bar 1 use far"+far+"\n  at bar "+far+" use far"+far));
        select(0,1);
        $("timeline").scrollLeft = far>9 ? 1e6 : 0;
      },far);
      await page.waitForTimeout(200);
      await page.evaluate(()=>{
        const now = performance.now.bind(performance);
        performance.now = ()=>now()+120000;
        edit(lines=>lines.splice(model.tracks[0].places[1].clip.end,0,"    at 1/1 G4:1/4"));
        performance.now = now;
      });
      const box = await page.locator("#callout").boundingBox();
      assert(box && box.x>=0 && box.y>=0 && box.x+box.width<=1366 && box.y+box.height<=800,seen+"の知らせが画面に入る");
      const clip = await page.locator("#arr .lane .clip").nth(far>9 ? 1 : 0).boundingBox();
      assert(Math.abs(box.x-clip.x)<230 && box.y>=clip.y+clip.height && box.y<clip.y+clip.height+20,seen+"の下に出る");
      if (far>9 && process.env.SHOT) await page.screenshot({path:process.env.SHOT+".far.png"});
    }
    await page.evaluate(()=>{
      const own = blank.replace("bars 4","bars 2\n    at 0/1 E4:1/1");
      update(own.replace("at bar 1 use part1","at bar 1 use part1\n  at bar 5 use part1"));
      select(0,1);
      $("timeline").scrollLeft = 0;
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
    // 続けて弾いても知らせは残り、後から足した音も一緒に分けられる。
    await page.evaluate(()=>document.activeElement?.blur());
    await page.keyboard.press("k");
    assert.ok(await note.isVisible());
    await page.waitForFunction(()=>model.plan.notes.filter(n=>n.pitch===72).length===2);
    await note.getByRole("button",{name:"5〜6小節だけ変える"}).click();
    assert.equal((await sounds(72)).length,1);
    const at = await sounds(added);
    assert.equal(at.length,1);
    assert(at[0]>=5,"直した小節にだけ残る");
    assert.equal((await sounds(64)).length,2,"元からの音はどちらにも残る");
    // 分けた後は、どちらを直しても、もう片方は変わらない。
    await page.evaluate(()=>select(0,0));
    assert.equal(await page.evaluate(()=>new Set(tr.places.map(q=>q.name)).size),2);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal((await sounds(added)).length,2,"一度の取り消しで、分ける前に戻る");
    while (await page.evaluate(()=>past.length && src!==blank) && await page.evaluate(()=>src)!==start) await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>src),start);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

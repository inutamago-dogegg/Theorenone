if (require("./app.cjs").standalone(module)) return;
const assert=require("node:assert/strict");
(async()=>{
  const browser=await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:840}});
    await page.goto(require("./app.cjs").url);
    const before=await page.evaluate(()=>{
      const notes=Array.from({length:4},(_,i)=>["C4","E4","G4"].map(p=>"    at "+i+"/1 "+p+":1/1").join("\n")).join("\n");
      if (!update(blank.replace("bars 4","bars 4\n"+notes))) throw Error("fixture");
      select(0,0);
      return src;
    });
    const score=()=>page.evaluate(()=>src);
    // キックが無いのに「キックに合わせる」は押せない。
    const press=id=>page.locator('[data-bass="'+id+'"]').click();
    // 選んでも一覧は開いたまま。聴き比べは一押しずつでできる。
    const open=()=>page.click("#bassButton");
    // 低い画面では候補が押した所へ来る。動かさずにもう一度押しても、和音は選ばれない。
    await page.click("#chordButton");
    await page.mouse.down();await page.mouse.up();
    assert.equal(await page.locator("#chordChoices [aria-pressed=true]").count(),0);
    if (await page.isHidden("#chordPanel")) await page.click("#chordButton");
    await open();
    await page.keyboard.press("Escape");
    assert.equal(await page.isVisible("#bassShortcut"),false);
    assert(await page.isVisible("#chordPanel"));
    await open();
    assert.match(await page.textContent("#bassBars"),/^1〜4小節.*新しいベース/);
    assert(await page.isDisabled('[data-bass="kick"]'));
    await press("hold");
    const first=await score();
    assert.match(await page.textContent("#bassBars"),/書き換える/);
    assert.match(first,/Finger Bass/);
    await press("drive");
    assert.notEqual(await score(),first);
    assert.deepEqual(await page.evaluate(()=>[ti,pi,$("chordPanel").hidden,model.tracks.length]),[0,0,false,2]);
    await page.keyboard.press("Control+z");
    assert.equal(await score(),first);
    await page.keyboard.press("Control+z");
    assert.equal(await score(),before);
    await page.keyboard.press("Escape");
    await page.click("#play");
    await page.waitForFunction(()=>playing && tick>0);
    const ruler=page.locator("#arr .ruler");
    await ruler.scrollIntoViewIfNeeded();
    const box=await ruler.boundingBox(), [left,width]=await page.evaluate(()=>[trackWidth,barWidth]);
    await page.mouse.move(box.x+left+1.1*width,box.y+12);
    await page.mouse.down();
    await page.mouse.move(box.x+left+1.9*width,box.y+12,{steps:6});
    await page.mouse.up();
    await open();
    assert.match(await page.textContent("#bassBars"),/^2小節/);
    for (const id of ["hold","octave"]) {
      await press(id);
      assert.match(await page.textContent("#bassBars"),/^2小節/);
      assert(await page.evaluate(()=>playing && model.tracks[1].performance.every(n=>n.start>=3840 && n.start<7680)));
    }
    await page.waitForFunction(()=>playing && anchor!=null);
    await page.keyboard.press("Escape");
    await page.click("#play");
    await page.evaluate(()=>{ $("rollDesk").style.width="300px"; });
    await page.waitForFunction(()=>$("chordPanel").classList.contains("narrow"));
    const row=page.locator("#bassShortcut");
    await open();
    assert(await row.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight;}));
    await press("walk");
    await page.evaluate(()=>update(blank));
    assert.equal(await row.locator("button:disabled").count(),5);
    assert.match(await row.locator("button").first().getAttribute("title"),/コード/);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

if (require("./app.cjs").standalone(module)) return;
// 捨てた案、選ばなかった案を、曲を直した後や開き直した後に使う。
const {chromium} = require("playwright"), assert = require("node:assert/strict");
(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}}), errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    const load = async()=>{
      await page.goto(require("./app.cjs").url);
      await page.waitForFunction(()=>globalThis.keptIdeas !== undefined || typeof keptIdeas !== "undefined");
    };
    await load();
    const source = ()=>page.evaluate(()=>src);
    const bass = (name = "Bass")=>page.evaluate(name=>{
      const i = model.tracks.findIndex(t=>t.name===name);
      return model.plan.notes.filter(n=>n.track===i).map(n=>[n.start/3840,n.pitch]);
    },name);
    const ask = async text=>{
      await page.fill("#prompt",text);
      await page.keyboard.press("ControlOrMeta+Enter");
      await page.waitForFunction(()=>!codexJob && review?.codex);
    };
    const raise = async()=>{
      const old = await source();
      await page.locator(".note").first().scrollIntoViewIfNeeded();
      await page.locator(".note").first().click();
      await page.keyboard.press("ArrowUp");
      await page.waitForFunction(text=>src!==text,old);
    };
    const reopen = async(n = 0)=>{
      if (!await page.evaluate(()=>$("askLog").open)) await page.click("#askLog > summary");
      await page.locator("#askLog button").nth(n).click();
    };
    const names = ()=>page.locator(".ideas strong").allInnerTexts();
    const arrived = [[0,36],[1,36],[2,36],[3,36]];

    await page.evaluate(()=>{ const lines=src.split("\n"); lines.splice(p.clip.end,0,"    at 0/1 C4:1/4"); update(lines.join("\n")); });
    // 捨てた案は、手でほかの所を直して開き直した後でも、比べて採用できる。
    await ask("ベースを入れて");
    await page.click("#cancel");
    await raise();
    const mine = await source();
    await load();
    assert.equal(await source(),mine);
    await reopen();
    assert.deepEqual(await page.evaluate(()=>[review.codex,original]),[true,mine]);
    assert.deepEqual(await bass(),arrived);
    await page.click("#accept");
    const accepted = await source();
    assert.equal(accepted.includes(mine.split("\n").find(s=>/^\s+at /.test(s))),true);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction(text=>src===text,mine);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await page.waitForFunction(text=>src===text,accepted);

    // 採用した案と同じ所を直した後に選ばなかった案を開くと、その小節だけが入れ替わる。
    await ask("ベースの最後の小節だけ動かして");
    await page.click("#cancel");
    await page.evaluate(()=>{ const i=model.tracks.findIndex(t=>t.name==="Bass"); select(i,0); });
    await raise();
    await page.evaluate(()=>{
      const n=c.notes.find(n=>n.start===3*3840);
      update(src.split("\n").map((s,i)=>i===n.row ? s.replace(/C2/,"D2") : s).join("\n"));
    });
    assert.deepEqual(await bass(),[[0,37],[1,36],[2,36],[3,38]]);
    const before = await source();
    await reopen();
    assert.deepEqual(await bass(),[[0,37],[1,36],[2,36],[3,36],[3.25,43]]);
    await page.click("#cancel");
    assert.equal(await source(),before);
    // 開いて閉じただけでは増えない。
    assert.equal(await page.locator("#askLog button").count(),2);

    // 手で直した形ごと捨てても、直した形と届いた形の両方が残る。
    await ask("ベースの最後の小節だけ動かして");
    await raise();
    const edited = await source(), notes = await bass();
    await page.click("#cancel");
    await reopen();
    assert.deepEqual(await names(),["✓ 直した案","最後だけ5度へ"]);
    assert.equal(await source(),edited);
    assert.deepEqual(await bass(),notes);
    await page.locator(".ideas button").nth(1).click();
    assert.equal((await bass()).at(0)[1],37);
    await page.click("#cancel");
    assert.equal(await source(),before);

    // 作る人が同じ名前で作ったパートは書き換えず、案は隣に足す。
    await page.evaluate(()=>{ const row=keptIdeas.list().at(-1); row.adopted=false;
      personalRecords.write("asks","list",[row],draftKey); controlPanel(); });
    await reopen();
    assert.deepEqual([await bass(),await bass("Bass2")],[[[0,37],[1,36],[2,36],[3,38]],arrived]);
    await page.click("#cancel");
    // 採用したことがある案の時は、二つに増やさず入れ替える。
    await page.evaluate(()=>{ const row=keptIdeas.list()[0]; row.adopted=true;
      personalRecords.write("asks","list",[row],draftKey); controlPanel(); });
    await reopen();
    assert.deepEqual([await bass(),await page.evaluate(()=>model.tracks.length)],[arrived,2]);
    await page.click("#cancel");
    assert.equal(await source(),before);

    // 置く小節が無くなった曲には重ねず、曲も記録もそのまま残す。
    await ask("ベースの最後の小節だけ動かして");
    await page.click("#cancel");
    await page.evaluate(()=>{ const t=model.tracks.find(t=>t.name==="Bass");
      update([...model.lines.slice(0,t.row),...model.lines.slice(t.end+1)].join("\n")); });
    const without = await source();
    await reopen();
    assert.equal(await page.evaluate(()=>original),null);
    assert.equal(await source(),without);
    assert.equal(await page.locator("#askLog button").count(),2);
    // 別の曲の案は混ざらない。
    await page.evaluate(()=>setSong(blank,"別の曲"));
    assert.equal(await page.evaluate(()=>keptIdeas.list().length),0);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });

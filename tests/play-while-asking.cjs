if (require("./app.cjs").standalone(module)) return;
// 頼んで待つ間に弾き続けても、弾いた音は自分のパートに全部残り、弾き終えてから案が開く。
const {chromium} = require("playwright"), assert = require("node:assert/strict");
(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}}), errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const count = ()=>page.evaluate(()=>model.plan.notes.filter(n=>model.tracks[n.track].name!=="Bass").length);
    // 鳴らして一音弾いてから頼み、弾き続ける。
    const ask = async (name,retake = false,press = true)=>{
      await page.evaluate(name=>{ setSong(blank,name); setAsk(""); },name);
      await page.evaluate(retake=>{ if (retake) Retake.begin(1,5,()=>{}); else start(); },retake);
      await page.waitForFunction(()=>playing && ctx.currentTime>anchor && tick>120);
      if (press) await page.keyboard.press("a",{delay:40});
      await page.fill("#prompt","ベースをゆっくり入れて");
      await page.keyboard.press("ControlOrMeta+Enter");
      await page.waitForFunction(()=>codexJob);
      await page.evaluate(()=>document.activeElement.blur());
    };
    const held = ()=>page.waitForFunction(()=>codexJob?.stage==="held");
    for (const mode of ["鳴らしながら弾く","弾き直す"]) {
      await ask(mode,mode==="弾き直す");
      await held();
      // 届いた後の音も、同じパートに入る。
      for (let i=0;i<3;i++) { await page.keyboard.press("s",{delay:40}); await page.waitForTimeout(140); }
      assert.deepEqual(await page.evaluate(()=>[!!review,playing,tr.name]),[false,true,"Track_01"],mode);
      const played = await count();
      assert(played>=3,mode+" "+played);
      await page.evaluate(()=>stop());
      await page.waitForFunction(()=>!codexJob && review?.codex);
      assert.deepEqual([await page.evaluate(()=>tr.name),await count()],["Bass",played]);
      // 待つ間に弾いた音は、案を開いても、採用しても、取り消しても、捨てても残る。
      const mine = ()=>page.evaluate(()=>JSON.stringify(model.plan.notes.filter(n=>model.tracks[n.track].name!=="Bass").map(n=>[n.start,n.pitch,n.len,n.vel])));
      const own = await mine();
      await page.click("#accept");
      assert.equal(await mine(),own);
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForFunction(()=>!model.tracks.some(t=>t.name==="Bass"));
      assert.equal(await mine(),own);
      assert.equal(await page.evaluate(()=>codexReply()),null);
    }
    // 待たずに開いても、押したままの音まで自分のパートに残る。
    for (const retake of [false,true]) {
      await ask("すぐ開く"+retake,retake);
      await held();
      await page.keyboard.down("d");
      await page.waitForTimeout(200);
      await page.click("#openCodex");
      await page.waitForFunction(()=>!codexJob && review?.codex);
      await page.keyboard.up("d");
      const pitches = ()=>page.evaluate(()=>model.plan.notes.filter(n=>model.tracks[n.track].name!=="Bass").map(n=>n.pitch));
      const all = await pitches();
      assert.deepEqual([all.length,all.at(-1)-all[0]],[2,4],String(retake));
      assert.equal(await page.evaluate(()=>model.plan.notes.filter(n=>model.tracks[n.track].name==="Bass").length),4);
      await page.click("#cancel");
      assert.deepEqual(await pitches(),all);
      await page.evaluate(()=>stop());
    }
    // 待たせたまま閉じても、開き直した後に弾いた音の上で開ける。続きの頼みも同じ。
    await ask("閉じる");
    await held();
    await page.keyboard.press("d",{delay:40});
    const before = await count();
    await page.reload();
    await page.click("#openCodex");
    await page.waitForFunction(()=>review?.codex);
    assert.deepEqual([await count(),await page.evaluate(()=>tr.name)],[before,"Bass"]);
    await page.evaluate(()=>{ select(0,0); start(); });
    await page.waitForFunction(()=>playing && ctx.currentTime>anchor && tick>120);
    await page.keyboard.press("a",{delay:40});
    await page.fill("#prompt","ベースの最後の小節だけゆっくり動かして");
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForFunction(()=>codexJob);
    await page.evaluate(()=>document.activeElement.blur());
    await page.waitForFunction(()=>playing && ctx.currentTime>anchor);
    await page.keyboard.press("s",{delay:40});
    await held();
    await page.keyboard.press("d",{delay:40});
    const more = await count();
    await page.reload();
    await page.click("#openCodex");
    await page.waitForFunction(()=>review?.codex && !codexReply());
    assert.deepEqual([await count(),await page.evaluate(()=>model.plan.notes.filter(n=>model.tracks[n.track].name==="Bass").length)],[more,5]);
    await page.click("#cancel");
    // 聴いているだけなら、すぐ開く。
    await ask("聴くだけ",false,false);
    await page.waitForFunction(()=>!codexJob && review?.codex);
    await page.waitForFunction(()=>playing,null,{timeout:4000});
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });

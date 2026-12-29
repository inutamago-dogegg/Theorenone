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
      await page.click("#cancel");
      assert.equal(await count(),played);
      assert.equal(await page.evaluate(()=>codexReply()),null);
    }
    // 待たずに開くこともできる。閉じて開き直しても、届いた案は残っている。
    await ask("すぐ開く");
    await held();
    assert.equal(await page.evaluate(()=>codexReply().ideas.length),1);
    await page.click("#openCodex");
    await page.waitForFunction(()=>!codexJob && review?.codex);
    await page.click("#cancel");
    await page.evaluate(()=>stop());
    // 聴いているだけなら、すぐ開く。
    await ask("聴くだけ",false,false);
    await page.waitForFunction(()=>!codexJob && review?.codex);
    await page.waitForFunction(()=>playing,null,{timeout:4000});
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });

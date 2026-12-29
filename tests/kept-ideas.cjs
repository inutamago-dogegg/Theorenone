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

    // もう入っている案は、比べる物が無いと分かる。
    await reopen();
    assert.deepEqual(await page.evaluate(()=>[original,$("status").innerText]),[null,"今の曲と同じ音です"]);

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

    // 頼んだ後に自分で弾き直した小節は「変更前」にそのまま残り、捨てても、採用して取り消しても戻れる。
    await ask("ベースの最後の小節だけ動かして");
    await page.click("#cancel");
    await page.evaluate(()=>{
      const n=c.notes.find(n=>n.start===3*3840), lines=src.split("\n");
      lines.splice(n.row,1,"    at 3/1 E2:1/8(vel=101)","    at 25/8 F2:1/8(vel=64)");
      update(lines.join("\n"));
    });
    const played = await source(), own = await bass();
    assert.deepEqual(own.slice(3),[[3,40],[3.125,41]]);
    await reopen();
    await page.click("#comparison #a");
    assert.deepEqual([await bass(),await page.evaluate(()=>showA)],[own,true]);
    await page.click("#comparison #b");
    assert.deepEqual((await bass()).slice(3),[[3,36],[3.25,43]]);
    await page.click("#cancel");
    assert.equal(await source(),played);
    await reopen();
    await page.click("#accept");
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction(text=>src===text,played);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction(text=>src===text,before);

    // 小節を足し引きした後も、案は元と同じ音の所に重なる。
    const lead = "tempo 120\nmeter 4/4\ntrack Lead {\n  instrument \"Piano\"\n  clip lead {\n    bars 4\n"+
      [60,62,64,65].map((_,i)=>"    at "+i+"/1 "+["C4","D4","E4","F4"][i]+":1/2").join("\n")+"\n  }\n  at bar 1 use lead\n}\n";
    await page.evaluate(text=>setSong(text,"小節を動かす曲"),lead);
    await ask("ベースを入れて");
    await page.click("#accept");
    await ask("ベースの最後の小節だけ動かして");
    await page.click("#cancel");
    const whole = await source();
    const edit = (op,first,last)=>page.evaluate(([op,a,b])=>update(rangeEditor()(src,op,a,b).source),[op,first,last]);
    const both = async()=>[await bass("Lead"),await bass()];
    for (const [ops,at,rest] of [
      [[["space",1,2]],4,[1,2,3]], [[["space",3,5]],5,[0,1,4]], [[["delete",2,3]],2,[0,1]],
      [[["space",1,3],["space",5,6]],6,[2,3,5]],
    ]) {
      await page.evaluate(text=>update(text),whole);
      for (const op of ops) await edit(...op);
      const [melody] = await both(), here = await source();
      await reopen();
      assert.deepEqual(await both(),[melody,[...rest.map(b=>[b,36]),[at,36],[at+.25,43]]],JSON.stringify(ops));
      await page.click("#cancel");
      assert.equal(await source(),here);
    }
    // 案の小節そのものを消した時は、残った小節に重ねない。
    await page.evaluate(text=>update(text),whole);
    await edit("delete",4,5);
    const shorter = await source();
    await reopen();
    assert.deepEqual([await page.evaluate(()=>original),await source()],[null,shorter]);
    // 足したパートの案も、頭に小節を足した曲では音の位置に合わせて入る。
    await page.evaluate(text=>setSong(text,"頭を足す曲"),lead);
    await ask("ベースを入れて");
    await page.click("#cancel");
    await edit("space",1,3);
    await reopen();
    assert.deepEqual(await bass(),[2,3,4,5].map(b=>[b,36]));
    await page.click("#cancel");
    // 履歴の札は、頼んだ言葉と案の名前だけ。前の版の記録も同じ形で読む。
    await page.evaluate(()=>{ addAsk("前の頼み　前の案　長い説明 / 次の案　別の説明"); controlPanel(); });
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll(".historyEntry span")].map(e=>
      [e.firstChild.textContent,e.querySelector("strong").textContent])),
      [["ベースを入れて","ルートを2拍ずつ"],["前の頼み","前の案 / 次の案"]]);
    // 案の後でパートを消しても、ほかのパートには重ねない。
    await page.evaluate(text=>{ setSong(text,"パートを消す曲"); },whole);
    await ask("ベースの最後の小節だけ動かして");
    await page.click("#cancel");
    await page.evaluate(()=>{ const t=model.tracks.find(t=>t.name==="Bass");
      update([...model.lines.slice(0,t.row),...model.lines.slice(t.end+1)].join("\n")); });
    const without = await source();
    await reopen();
    assert.equal(await page.evaluate(()=>original),null);
    assert.equal(await source(),without);
    assert.equal(await page.locator("#askLog button").count(),1);
    // 別の曲の案は混ざらない。
    await page.evaluate(()=>setSong(blank,"別の曲"));
    assert.equal(await page.evaluate(()=>keptIdeas.list().length),0);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });

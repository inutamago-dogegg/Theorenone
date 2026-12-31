if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    page.setDefaultTimeout(10000);
    page.on("pageerror",e=>{throw e;});
    await page.goto(require("./app.cjs").url);
    await page.waitForFunction(()=>typeof model!=="undefined" && model);
    const base=await page.evaluate(()=>{
      let text=src.trimEnd()+"\n"+trackText("Lead")+"\n"+trackText("Low");
      if (!update(text)) throw Error("setup");
      return src;
    });
    assert.equal(await page.evaluate(()=>model.tracks.length),3);
    const choose=async(first,last)=>{
      const at=bar=>page.evaluate(b=>{const r=$("arr").getBoundingClientRect();return [r.left+trackWidth+model.grid.at(b)/model.bar*barWidth,$("arr").querySelector(".ruler").getBoundingClientRect().top+12];},bar);
      await page.keyboard.press("Escape");
      await page.mouse.move(...await at(first+.1)); await page.mouse.down();
      await page.mouse.move(...await at(last-.1),{steps:6}); await page.mouse.up();
    };
    const button=page.locator("#fadeBars");
    const level=(track,bar)=>page.evaluate(([i,b])=>{
      const points=model.tracks[i].automation.filter(p=>p.lane===0), t=b*model.bar;
      const n=points.findIndex(p=>p.tick>t), a=points[n<0?points.length-1:Math.max(0,n-1)], z=points[n<0?points.length-1:n];
      return a===z || t<=a.tick ? a.value : volumeBetween(a,z,(t-a.tick)/(z.tick-a.tick));
    },[track,bar]);

    // 曲の途中を選んでいる間は出ない。
    await choose(1,4);
    assert(await page.locator("#repeatRange").isVisible());
    assert(await button.isHidden());
    await choose(3,5);
    assert(await button.isVisible());
    for (const id of ["repeatRange","deleteRange","nameBars","fadeBars"]) {
      const box=await page.locator("#"+id).boundingBox();
      assert(box.x>=0 && box.x+box.width<=1366,id);
    }
    await button.click();
    assert.match(await page.evaluate(()=>document.body.innerText),/3〜4小節で、全部のパートをだんだん消します/);
    for (let i=0;i<3;i++) {
      assert.equal(await level(i,1),1);
      assert(Math.abs(await level(i,3)-.5)<.01);
      assert(await level(i,3.99)<.02);
    }
    assert(await button.isVisible());
    await page.keyboard.press("Control+z");
    assert.equal(await page.evaluate(()=>src),base);

    // 作った点があるパートはそのまま。残りだけ消える。
    await page.evaluate(()=>edit(lines=>lines.splice(model.tracks[1].end,0,"  level "+model.bar*3+" 70 0")));
    const mine=await page.evaluate(()=>JSON.stringify(model.tracks[1].automation));
    await choose(3,5);
    await button.click();
    assert.equal(await page.evaluate(()=>JSON.stringify(model.tracks[1].automation.map(p=>[p.tick,p.value,p.curve]))),
      JSON.stringify(JSON.parse(mine).map(p=>[p.tick,p.value,p.curve])));
    assert(await level(0,3.99)<.02 && await level(2,3.99)<.02);
    assert.match(await page.evaluate(()=>document.body.innerText),/元からある音量の点を残しました/);

    // もう一度押しても、曲は変わらない。
    const once=await page.evaluate(()=>src);
    await choose(3,5);
    await button.click();
    assert.equal(await page.evaluate(()=>src),once);

    // 曲の終わりをだんだん遅くする。押すたびにもう少し遅くなり、一度ずつ戻せる。
    const slow=page.locator("#slowBars"), speed=bar=>page.evaluate(b=>60000000/tempoAt(model,Math.max(0,model.grid.at(b)-2)),bar);
    await choose(1,3);
    assert(await slow.isHidden());
    await choose(3,5);
    const usual=await speed(5), plain=await page.evaluate(()=>src);
    await slow.click();
    assert.match(await page.evaluate(()=>$("status").textContent),/3〜4小節で、.*だんだん遅くします/);
    assert(Math.abs(await speed(3)-usual)<.1,"前の小節の速さは変わらない");
    assert(Math.abs(await speed(5)/usual-.85)<.01);
    assert(await speed(4)<usual && await speed(4)>await speed(5));
    await slow.click();
    assert(Math.abs(await speed(5)/usual-.85*.85)<.01);
    assert(Math.abs(await speed(3)-usual)<.1);
    await page.click("#tempoMap");
    assert.deepEqual(await page.evaluate(()=>[$("atBar").value,$("tempoBars").value]),["3","2"]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+z");
    assert(Math.abs(await speed(5)/usual-.85)<.01);
    await page.keyboard.press("Control+z");
    assert.equal(await page.evaluate(()=>src),plain);

    // 終わりだけを直した後の書き出しは、曲の全部を渡す。選んだだけの小節は、そこだけを渡す。
    const exported=async()=>{
      await page.click("#render");
      const whole=await page.evaluate(()=>$("barRow").hidden);
      await page.keyboard.press("Escape");
      return whole;
    };
    await choose(3,5);
    assert.equal(await exported(),false);
    await slow.click();
    assert.equal(await exported(),true);
    await page.keyboard.press("Control+z");

    // 自分で決めた速さの変化は、黙って消さない。
    await page.evaluate(()=>edit(lines=>lines.splice(model.tracks[0].row,0,"tempo_at "+model.grid.at(4)+" 400000")));
    const own=await page.evaluate(()=>src);
    await choose(3,5);
    await slow.click();
    assert.equal(await page.evaluate(()=>src),own);
    assert.match(await page.evaluate(()=>$("status").textContent),/速さが変わっている/);
    console.log("fade-bars OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

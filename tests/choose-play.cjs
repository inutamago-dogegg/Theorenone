if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,
    args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const choose=(name,mode="try")=>require("./sound-steps.cjs").choose(page,name,mode);
    const key=k=>page.keyboard.press(k);
    const pad=()=>page.locator("#soundPads button").first().click();
    const state=()=>page.evaluate(()=>[tr.voice,c.notes.map(n=>[n.start,n.pitch]),
      Math.round((parseFloat($("stepHead").style.left)-54)*960/zoom)]);
    await page.selectOption("#noteLength","480");
    await page.click("#rest");
    // 選んですぐ閉じても、その音になる。
    await page.click("#openSoundList");
    await page.evaluate(()=>{
      [...document.querySelectorAll(".soundRow button:last-child")].find(b=>b.textContent.startsWith("シンセのパッド")).click();
      $("soundClose").click();
    });
    await page.waitForFunction(()=>voices[tr.voice]==="Pad");
    assert.deepEqual(await page.evaluate(()=>[c.notes.length,$("soundPicker").hidden]),[0,true]);
    await key("Control+z");
    assert.deepEqual(await state(),[13,[],480]);
    await choose("Bass","empty");
    assert.deepEqual(await state(),[3,[],480]);
    assert(await page.isHidden("#soundAccept"));
    await key("ControlOrMeta+z");
    assert.deepEqual(await state(),[13,[],480]);
    await key("Backspace");
    await pad();
    assert.deepEqual(await state(),[13,[[0,60]],480]);
    const before=await page.evaluate(()=>src);
    await choose("Bass");
    assert.equal(await page.evaluate(()=>src),before);
    assert(await page.isVisible("#soundAccept"));
    await page.click("#soundAccept");
    assert.deepEqual(await state(),[3,[[0,60]],480]);
    await key("ControlOrMeta+z");
    assert.deepEqual(await state(),[13,[[0,60]],480]);
    await choose("Bass");
    await pad();
    assert.deepEqual(await state(),[3,[[0,60],[480,36]],960]);
    await key("ControlOrMeta+z");
    assert.deepEqual(await state(),[3,[[0,60]],480]);
    await key("ControlOrMeta+z");
    assert.deepEqual(await state(),[13,[[0,60]],480]);
    await key("Backspace");
    assert.deepEqual(await state(),[13,[],0]);
    await pad();
    await choose("Bass");
    await page.evaluate(()=>{
      window.heard=[];
      preview=(pitch,vel,live,cents,voice)=>heard.push([pitch,voice]);
    });
    await page.uncheck("#playIn");
    await pad();
    await page.check("#playIn");
    assert.deepEqual(await page.evaluate(()=>{
      alternate={reference:true};
      $("soundPads").firstChild.click();
      alternate=null;
      listeningRange={};
      $("soundPads").firstChild.click();
      listeningRange=null;
      return heard;
    }),Array(3).fill([36,3]));
    assert.equal(await page.evaluate(()=>src),before);
    assert.deepEqual(await page.evaluate(()=>{
      const count=past.length;
      const a=$("listening").playIn(36,96), b=$("listening").playIn(40,96);
      a(); b();
      return [past.length-count,tr.voice,c.notes.map(n=>n.start)];
    }),[3,3,[0,480,480]]);
    await choose("Keys");
    await page.click("#play");
    await page.waitForFunction(()=>playing && anchor!==null && tick>0);
    assert.deepEqual(await page.evaluate(()=>{
      const pass=generation, count=past.length;
      $("soundPads").children[1].click();
      const result=[playing,generation===pass,past.length-count,tr.voice,heard.at(-1)];
      stop();
      return result;
    }),[true,true,2,0,[62,0]]);
    await page.click("#play");
    await page.waitForFunction(()=>playing && anchor!==null && tick>0);
    await choose("Bass");
    const pass=await page.evaluate(()=>generation);
    await page.click("#soundAccept");
    assert.deepEqual(await page.evaluate(pass=>{
      const applied=[playing,generation===pass,tr.voice], next=generation;
      $("undo").click();
      const result=[...applied,playing,generation>next,tr.voice];
      stop();
      return result;
    },pass),[true,true,3,true,true,0]);
    const cases=await page.evaluate(()=>{
      const scores=[
        blank.replace("mix 80","apply beat\n  mix 80")+"\npattern beat {\n steps 4\n kick x...\n}",
        blank.replace("mix 80","follow test\n  mix 80")+"\nchords test {\n  i\n}",
        blank.replace("mix 80","region "+"1".repeat(32)+" 0 0 441\n  mix 80"),
        blank.replace("bars 4","bars 4\n    C4:1/4").replace("80 0 0 0","80 0 1 0")
      ];
      return scores;
    });
    for(const score of cases) {
      assert(await page.evaluate(score=>update(score),score));
      await choose("Bass");
      assert.equal(await page.evaluate(()=>src),score);
      assert(await page.isEnabled("#soundAccept"));
      await page.click("#soundUndo");
    }
    assert.deepEqual(await page.evaluate(()=>{
      update(blank+"\n"+trackText("Track_2")+"\n"+trackText("Lead"));
      return [...document.querySelectorAll(".lane .row b")].map(x=>x.textContent);
    }),["ピアノ 1","ピアノ 2","Lead"]);
    assert.deepEqual(errors,[]);
    console.log("choose-play OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

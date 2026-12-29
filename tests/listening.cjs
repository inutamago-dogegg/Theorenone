if (require("./app.cjs").standalone(module)) return;
const songs=require('./own-songs.cjs'), {wave}=songs.create();
const {chromium} = require("playwright"), assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({channel:"msedge", args:["--mute-audio"]});
  try {
    const p = await browser.newPage({viewport:{width:1440,height:900}});
    const errors = [];
    p.on("pageerror", e => errors.push(e.message));
    p.setDefaultTimeout(8000);
    await p.goto(require("./app.cjs").url);
    const state = () => p.evaluate(() => src);
    const base = await state();
    assert(!await p.isVisible("#compare"));
    assert(!await p.isVisible("#comparison"));
    await p.fill("#prompt","入力中");
    const resized = {};
    async function drag(name,amount) {
      const el=p.locator('[data-size="'+name+'"]');
      await el.scrollIntoViewIfNeeded();
      const rect = await el.boundingBox();
      assert(rect, name);
      const before=Number(await el.getAttribute("aria-valuenow"));
      const x=rect.x+rect.width/2, y=rect.y+rect.height/2;
      await p.mouse.move(x,y);
      await p.mouse.down();
      await p.mouse.move(x+(rect.width<rect.height?amount:0), y+(rect.width>rect.height?amount:0),{steps:6});
      await p.mouse.up();
      const after = Number(await el.getAttribute("aria-valuenow"));
      assert(Math.abs(after-before)>=15,name+" "+before+" -> "+after);
      resized[name]=after;
      const actual = await p.evaluate(name=>{
        const [selector,axis] = {
          railAbove:["#aiRail","width"],railBottom:["#aiRail","height"],
          inspectorSize:["#inspect","width"],trackSize:[".lane .row","width"],
          songSize:["#songArea","height"],waveSize:["#waveform","height"]
        }[name];
        return document.querySelector(selector).getBoundingClientRect()[axis];
      },name);
      assert(Math.abs(after-actual)<2,name+" "+actual+" != "+after);
    }
    await require("./menu.cjs").reveal(p,"refManage");
    await p.evaluate(()=>{$("refLane").classList.remove("idle");referencePanel(false);document.body.classList.add("refAbove")});
    for(const name of ["waveSize","songSize","trackSize","inspectorSize","railAbove"])
      await drag(name,name==="railAbove"?-34:34);
    assert.equal(await state(),base);
    assert.equal(await p.inputValue("#prompt"),"入力中");
    await p.reload();
    // 並びの高さは参考曲の欄を開いた分も含むので、同じ状態にしてから比べる。
    await p.evaluate(()=>{$("refLane").classList.remove("idle");document.body.classList.add("refAbove")});
    await p.waitForFunction(v=>document.querySelector('[data-size="songSize"]').getAttribute("aria-valuenow")===String(v),resized.songSize);
    for(const [name,v] of Object.entries(resized))
      assert.equal(Number(await p.getAttribute('[data-size="'+name+'"]',"aria-valuenow")),v);
    await p.setViewportSize({width:980,height:720});
    await p.waitForSelector('[data-size="railBottom"]');
    await drag("railBottom",-26);
    await p.setViewportSize({width:1280,height:720});
    await p.uncheck("#playIn");
    await p.locator("#soundPads button").first().click();
    assert.equal(await state(),base);
    await p.check("#playIn");
    // 印は音が鳴る間だけ出る。画面の更新が遅れても見えるよう、長い音で確かめる。
    await p.selectOption("#noteLength","3840");
    await p.locator("#soundPads button").first().click();
    const one=await state();
    await p.selectOption("#noteLength","960");
    assert.equal(await p.evaluate(()=>c.notes.length),1);
    await p.click("#explore");
    await p.locator("#listenSlider").press("ArrowRight");
    await p.waitForFunction(()=>$("listenStatus").textContent.includes("試聴中") && document.querySelector(".sounding"));
    assert.equal(await state(),one);
    await p.click("#hearOriginal");
    await p.waitForFunction(()=>listeningRange?.name==="変更前");
    await p.click("#discardTrial");
    assert.equal(await state(),one);
    await p.click("#undo");
    assert.equal(await state(),base);
    await p.evaluate(()=>update(blank.replace("bars 4","bars 4\n    at 1:2:0 [C4 E4 G4]").replace("use part1","use part1\n  at bar 5 use part1")+"\n"+trackText("Other")));
    const shared=await state();
    for(const mode of ["pitch","shift","length","velocity","upper","lower","spread"]){
      await p.click("#explore");
      await p.selectOption("#listenKind",mode);
      await p.locator("#listenSlider").press("ArrowRight");
      await p.waitForFunction(()=>!!listeningRange);
      assert.equal(await state(),shared);
      await p.click("#keepTrial");
      const [first,second]=await p.evaluate(()=>tr.places.map(q=>q.clip.notes.map(n=>[n.pitch,n.start,n.len,n.vel])));
      assert.notDeepEqual(first,second,mode);
      assert.deepEqual(second.map(n=>n[0]),[60,64,67]);
      await p.click("#undo");
      assert.equal(await state(),shared);
    }
    await p.evaluate(()=>select(0,1));
    await p.click("#explore");
    await p.click("#listenHistory summary");
    await p.locator("#listenHistory button").first().click();
    assert.equal(await state(),shared);
    await p.click("#keepTrial");
    assert(await p.evaluate(()=>!tr.places[0].overrides && tr.places[1].overrides.length>0));
    await p.reload();
    assert(await p.evaluate(()=>tr.places[1].overrides.length>0));
    await p.click("#explore");
    assert(await p.isVisible("#listenHistory"));
    await p.evaluate(()=>{ protection={name:tr.name}; });
    const protectedScore=await state();
    await p.locator("#listenSlider").press("ArrowRight");
    assert(!await p.isVisible("#keepTrial"));
    assert.match(await p.innerText("#listenStatus"),/固定/);
    assert.equal(await state(),protectedScore);
    await p.evaluate(()=>{protection=null;});
    await p.selectOption("#listenKind","shift");
    await p.locator("#listenSlider").press("Home");
    await p.locator("#listenSlider").press("End");
    await p.click("#discardTrial");
    assert.equal(await state(),protectedScore);
    await p.selectOption("#listenMix","omit");
    assert.match(await p.innerText("#listenStatus"),/鳴る音がありません/);
    await p.evaluate(()=>{analyzeClip=async()=>{throw Error("解析失敗テスト")};});
    await p.setInputFiles("#refFile",wave.file);
    await p.waitForFunction(()=>$("metrics").textContent.includes("原音のみ"));
    await p.click("#listen");
    await p.waitForFunction(()=>!!audition);
    if (!(await p.isVisible("#refMoment"))) await p.click("[popovertarget=refOverflow]");
    await p.click("#refMoment");
    await p.waitForFunction(()=>audition?.loop);
    // 幅に合わせて「…」の中へ移るのを待ってから、開くかどうかを決める。
    await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    if (!(await p.isVisible("#refBack"))) await p.click("[popovertarget=refOverflow]");
    await p.click("#refBack");
    assert(!await p.evaluate(()=>!!audition));
    assert.equal(await state(),protectedScore);
    assert.deepEqual(errors,[]);
    console.log("resize, persistence, audition, placement isolation and reuse OK");
  } finally {await browser.close();}
})();

const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const read = name => fs.readFileSync(path.join(__dirname,"../src",name+".js"),"utf8");

async function modelOnly() {
  const app = read("app");
  const code = ["language","pattern","functions","model","earlier-takes"].map(read).join("\n");
  const {takeSession, takeDifferences, earlierTakes, blank, parse, comparisonTick} =
    Function("restoreBars",code+"\n"+
      app.slice(app.indexOf("function comparisonTick("),app.indexOf("function compare(a,"))+
      "return {takeSession,takeDifferences,earlierTakes,blank,parse,comparisonTick}")(
      (a,b,first,last) => {
        assert.deepEqual([a,b,first,last],[blank,old,2,4]);
        return {source:old,first,last};
      });
  assert.deepEqual(await earlierTakes.list(),[]);
  const old = blank.replace("tempo 120","tempo 85");
  assert.notEqual(old,blank);
  // Exercise the production comparison and draft paths without a browser.
  const exercise = Function("parse","blank","old","assert","takeSession",`
    return async () => {
      let src=blank, model=parse(src), original=null, showA=false, tick=3900,
        selected=-1, playing=false, starts=0, draft, rescueInPlace=false;
      const past=["first"], future=["next"], localStorage={}, noteGroup=new Set();
      const repeatSelection={keepRange(){}}, draw=()=>{}, start=()=>starts++;
      const saveDraft=(...args)=>draft=args;
      ${app.slice(app.indexOf("function persist()"),app.indexOf("function update("))}
      ${app.slice(app.indexOf("function comparisonTick("),app.indexOf('click("a",'))}
      const session=takeSession({read:async()=>old},()=>src,a=>compare(a,a),()=>assert.fail());
      const takeRail={get previous(){return session.selected?.text},get active(){return !!session.selected}};
      function unchanged() {
        persist();
        assert.deepEqual(draft,[blank,null]);
        assert.equal(src,blank);
        assert.deepEqual([past,future],[["first"],["next"]]);
        assert.equal(tick,3900);
      }
      await session.select(1);
      unchanged();
      assert.equal(model.displayBpm,85);
      assert.equal(starts,0);
      playing=true;
      compare(false);
      unchanged();
      compare(true);
      unchanged();
      session.end();
      unchanged();
      assert.equal(starts,3);
      assert.equal(model.displayBpm,120);
    }`)(parse,blank,old,assert,takeSession);
  await exercise();
  let current = blank, side = false, release, writes = [];
  const diff = takeDifferences();
  assert.equal(diff.known(old,blank),undefined);
  assert.equal(diff.keep(old,blank,"テンポ"),"テンポ");
  assert.equal(diff.known(old,blank),"テンポ");
  assert.equal(diff.known(blank,old),undefined);
  // Run exactly the files that the app puts into the worker.
  const files = [.../const TAKE_WORKER[^;]*;/s.exec(fs.readFileSync(path.join(__dirname,"../src/main.rs"),"utf8"))[0]
    .matchAll(/include_str!\("(.+?)\.js"\)/g)].map(m=>m[1]);
  const worker = {sent:[],postMessage(text) { this.sent.push(text); }};
  Function("self","importScripts",files.map(read).join("\n"))(worker,()=>{});
  const named = 'bars_name 1 2 "サビ"\n'+blank;
  for (const pair of [[old,blank],[blank,blank],[named,blank],["?",blank],[blank,named]]) worker.onmessage({data:pair});
  assert.deepEqual(worker.sent,["テンポ","今と同じ","小節の名前","前の形を読み取れません","小節の名前"]);
  assert.equal(comparisonTick(parse(blank),parse(old),3900),3900);
  const pending = () => new Promise(resolve => { release = resolve; });
  const store = {
    async read(id) { return id === 2 ? pending() : old; },
    async restore() { throw Error("残せません"); }
  };
  const session = takeSession(store,()=>current,a=>side=a,next=>{
    writes.push(current);
    current = next;
  });
  const late = session.select(2);
  await session.select(1);
  release(blank);
  await late;
  assert.equal(session.selected.text,old);
  assert.equal(side,true);
  await session.select(1);
  assert.equal(side,false);
  assert.deepEqual(writes,[]);
  await session.select(1);
  await assert.rejects(session.restore(),/残せません/);
  assert.equal(current,blank);
  store.restore = pending;
  const stale = session.restore();
  session.end();
  release(old);
  await stale;
  assert.deepEqual(writes,[]);
  await session.select(1);
  const racing = session.restore();
  current = old;
  release(blank);
  await assert.rejects(racing,/曲が変わりました/);
  current = blank;
  await session.restore([2,4]);
  assert.deepEqual(writes,[blank]);
  current = blank;
  store.restore = async (id,text) => {
    assert.deepEqual([id,text],[1,blank]);
    return old;
  };
  await session.select(1);
  await session.restore();
  assert.equal(current,old);
  assert.deepEqual(writes,[blank,blank]);
  console.log("earlier-takes model OK");
}

if (process.argv.includes("--model-only")) {
  modelOnly().catch(e=>{ console.error(e); process.exitCode=1; });
  return;
}
if (require("./app.cjs").standalone(module)) return;
(async () => {
  const browser = await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage();
    await page.goto(require("./app.cjs").url);
    await page.waitForSelector("#earlierTakes",{state:"attached"});
    const beforeAi = await page.evaluate(() => {
      update(blank.replace("tempo 120","tempo 103"));
      const before = src;
      $("compare").click();
      update(src.replace("tempo 103","tempo 119"));
      $("accept").click();
      return before;
    });
    await require("./menu.cjs").press(page,"earlierTakes");
    await page.locator("#takeRows>div>button:first-child").first().click();
    await page.waitForFunction(s=>takeRail.previous===s,beforeAi);
    await page.click("#takeRestore");
    await page.waitForFunction(s=>src===s,beforeAi);
    await page.evaluate(() => {
      takeRail.close();
      update(blank.replace("tempo 120","tempo 110"));
      update(blank.replace("tempo 120","tempo 100"));
      $("undo").click();
      window.savedNow = src;
      window.oldTake = blank.replace("tempo 120","tempo 75");
      window.restoreBars = (now,before,first,last) => ({source:before,first,last});
      Object.assign(earlierTakes,{
        async list() { return [1,2,3].map(id=>({id,time:Date.now()+id,label:"形"+id,broken:id===2})); },
        async read(id) { return id===1 ? oldTake : blank; },
        async name(id,label) { window.named = [id,label]; },
        async restore(id,now) {
          if (now!==savedNow) throw Error("別の曲");
          if (!window.allowRestore) throw Error("空き容量が足りません");
          return oldTake;
        }
      });
      seek(3900);
    });
    const state = () => page.evaluate(()=> {
      persist();
      return [src,localStorage.score,past.slice(),future.slice(),$("title").value,activeFile,tick,playing];
    });
    const initial = await state();
    const row = page.locator("#takeRows>div>button:first-child");
    await require("./menu.cjs").press(page,"earlierTakes");
    await row.first().waitFor();
    await page.waitForFunction(()=>$("takeRows").textContent.includes("テンポ"));
    for (const width of [980,1366]) {
      await page.setViewportSize({width,height:800});
      for (const theme of ["","indigo","fire","moon"]) {
        assert.ok(await page.evaluate(theme=>{
          if (theme) document.documentElement.dataset.theme=theme;
          else delete document.documentElement.dataset.theme;
          const box = id => $(id).getBoundingClientRect();
          return box("timeline").right <= box("takeRail").left+1 &&
            box("play").bottom <= box("takeRail").top+1 &&
            ["takeRail","takeRows"].every(id=>$(id).scrollWidth <= $(id).clientWidth+1);
        },theme),width+" "+theme);
      }
    }
    assert.match(await row.nth(1).innerText(),/この時点の曲を読み取れません/);
    await row.first().click();
    assert.deepEqual(await state(),initial);
    await page.click("#takeNow");
    assert.deepEqual(await state(),initial);
    await row.last().click();
    assert.equal(await page.evaluate(()=>model.displayBpm),120);
    await row.last().click();
    assert.deepEqual(await state(),initial);
    await row.first().click();
    await page.keyboard.press("Escape");
    assert.deepEqual(await state(),initial);
    await require("./menu.cjs").press(page,"earlierTakes");
    await page.locator("#takeRows button:last-child").first().click();
    const field = page.locator("#takeRows input");
    await field.fill("サビ");
    await field.dispatchEvent("keydown",{key:"Enter",isComposing:true});
    assert.ok(await field.isVisible());
    await field.press("Enter");
    assert.deepEqual(await page.evaluate(()=>named),[1,"サビ"]);
    await row.first().click();
    await page.click("#takeRestore");
    assert.match(await page.innerText("#takeStatus"),/空き容量/);
    assert.deepEqual(await state(),initial);
    await page.evaluate(()=>window.allowRestore=true);
    await page.click("#takeRestore");
    const previous = await page.evaluate(()=>oldTake);
    assert.equal((await state())[0],previous);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal((await state())[0],initial[0]);
    await page.click("#redo");
    assert.equal((await state())[0],previous);
    await page.click("#undo");
    await row.first().click();
    assert.ok(await page.isHidden("#takeBars"));
    const box = await page.locator("#arr .ruler").boundingBox();
    const [left,w] = await page.evaluate(()=>[trackWidth,barWidth]);
    await page.mouse.move(box.x+left+2,box.y+12);
    await page.mouse.down();
    await page.mouse.move(box.x+left+2*w-2,box.y+12,{steps:8});
    await page.mouse.up();
    await page.click("#takeBars");
    assert.equal((await state())[0],previous);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal((await state())[0],initial[0]);
    await page.evaluate(()=>{
      earlierTakes.list=()=>new Promise(resolve=>window.resolveOld=resolve);
      takeRail.reset();
      earlierTakes.list=async()=>[];
      setSong(blank,"別の曲");
      resolveOld([{id:99,label:"遅い返事",time:Date.now()}]);
    });
    assert.equal(await page.innerText("#takeRows"),"なし");
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });

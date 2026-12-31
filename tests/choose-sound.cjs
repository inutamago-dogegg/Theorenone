const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

async function modelOnly() {
  const data = new Map(), heard = [], history = [];
  let rejectList;
  const env = vm.createContext({
    navigator:{platform:"Win32"}, structuredClone, setTimeout, clearTimeout,
    setInterval, clearInterval, localStorage:{
      getItem:key=>data.get(key), setItem:(key,value)=>data.set(key,value)
    },
    getList:()=>[], soundBanks:async()=>[], zoneText(){throw Error("unexpected sample")},
    fetch:()=>new Promise((_,reject)=>{rejectList=reject}),
    generation:0, playing:false, hardware:null, original:null, showA:false,
    listeningRange:null, alternate:null, audition:null, safeMode:"normal", ti:0,
    liveEffects:{plan:x=>x}, safeAudioPlan:x=>x, unlock(){}, outputNode(){},
    request:async (path,plan)=>{heard.push([path,plan.notes[0].voice]);return plan},
    ctx:{decodeAudioData:async x=>x,createBufferSource:()=>({connect(){},start(){},stop(){}})}
  });
  const run = code=>vm.runInContext(code,env);
  for (const name of ["language","pattern","functions","model","sound-catalog","sound-preview","sound-panel"])
    run(fs.readFileSync("src/"+name+".js","utf8"));
  const {catalog,preview,picker}=run("({catalog:soundCatalog,preview:soundPreview,picker:soundPicker})");
  const lib=picker.library({read:k=>data.get(k) ?? [], save:(k,v)=>data.set(k,v)},true);
  const listing=catalog.list(batch=>lib.add(batch));
  const bass=lib.items.get("built-in:3"), sine=lib.items.get("built-in:1");
  assert.equal(bass.name,"Bass");
  function load(text) {
    env.src=text;
    run("this.model=parse(src);this.tr=model.tracks[0];this.p=tr.places[0]");
  }
  load(run("blank"));
  const target=picker.selectionTarget((text,grouped)=>{
    if (!grouped) history.push(env.src);
    load(text);
    return true;
  });
  const player=picker.audition(preview,target,()=>{},key=>{
    lib.remember(key);
    target.track=env.tr;
    target.clip=env.p;
  });
  await player.choose(bass);
  assert.equal(env.tr.voice,3);
  assert.deepEqual(heard,[["audio/0/720",3]]);
  assert.equal(history[0],run("blank"));
  await player.choose(sine);
  assert.equal(env.tr.voice,1);
  assert.equal(history.length,1);
  assert.equal(lib.matches("")[2].name,"エレクトリックグランドピアノ");
  rejectList(Error("offline"));
  await listing;
  load(run('blank.replace("at bar 1 use part1","clip later {\\n    bars 1\\n    C4:1/4\\n  }\\n  at bar 1 use part1\\n  at bar 5 use later")'));
  target.track=env.tr;
  target.clip=env.p;
  assert.equal(target.immediate,false);
  await player.choose(bass);
  assert.equal(env.tr.voice,13);
  assert.equal(player.ready,true);
  assert.deepEqual(heard.at(-1),["audio/0/720",3]);
  player.cancel();
  const score=run('blank.replace("bars 4","bars 4\\n    C4:1/4")');
  load(score);
  target.track=env.tr;
  target.clip=env.p;
  await player.choose(bass);
  assert.equal(player.ready,true);
  assert.equal(env.src,score);
  assert.equal(heard.at(-1)[1],3);
  const recent=data.get("soundRecent");
  env.generation++;
  await player.accept();
  assert.match(player.errors.get(bass.key),/変更できません/);
  assert.equal(data.get("soundRecent"),recent);
  assert.equal(env.src,score);
  assert.equal(history.length,1);
  await player.choose(bass);
  await player.accept();
  assert.equal(catalog.current(env.tr),bass.key);
  assert.equal(history.at(-1),score);
  assert.equal(data.get("soundRecent")[0],bass.key);
  console.log("choose-sound model OK");
}

if (process.argv.includes("--model-only")) {
  modelOnly().catch(error=>{console.error(error);process.exitCode=1});
  return;
}
if (require("./app.cjs").standalone(module)) return;
const {choose,open}=require("./sound-steps.cjs");
(async()=>{
  const browser=await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.route("**/plugin",route=>route.fulfill({json:{result:{}}}));
    await page.route("**/sf2",route=>route.fulfill({json:[]}));
    await page.goto(require("./app.cjs").url);
    const press=key=>page.keyboard.press(key);
    const row=name=>page.locator(".soundRow").filter({has:page.locator("span").filter({hasText:new RegExp("^"+name+"(\\s|$)")})});
    async function play(keys) {
      await page.focus("#rest");
      for (const key of keys) await press(key);
    }
    async function score() {
      await require("./menu.cjs").press(page,"code");
      const text=await page.inputValue("#source");
      await page.click("#close");
      return text;
    }
    async function wav() {
      const [file]=await Promise.all([page.waitForEvent("download"),require("./menu.cjs").press(page,"wav")]);
      const bytes=fs.readFileSync(await file.path());
      assert.equal(bytes.toString("ascii",0,4),"RIFF");
      assert(bytes.length>44);
      return bytes;
    }
    await open(page);
    await page.press("#soundQuery","ArrowDown");
    await row("ブライトピアノ").locator("xpath=self::*[@aria-current='true']").waitFor();
    await page.press("#soundQuery","ArrowDown");
    await row("エレクトリックグランドピアノ").locator("xpath=self::*[@aria-current='true']").waitFor();
    await page.click("#undo");
    assert.equal(await page.textContent("#soundNow"),"今の音　ピアノ");
    await choose(page,"Flute");
    await play("adgs");
    await page.click("#newtrack");
    await choose(page,"Bass");
    await play("af");
    await page.locator("#arr .row b").filter({hasText:"シンセのフルート"}).first().click();
    const before=await score();
    assert.match(before,/instrument "Flute"/);
    assert.match(before,/instrument "Bass"/);
    const original=await wav();
    await page.click("#play");
    for (const name of ["Sine","Pad","Strings"]) {
      await choose(page,name,"try");
      assert(await page.isVisible("#play.on"));
      assert.equal(await page.textContent("#soundNow"),"今の音　シンセのフルート");
    }
    await press("Escape");
    assert.equal(await page.locator(".soundRow.trying").count(),0);
    assert(await page.isVisible("#play.on"));
    await page.click("#stop");
    await page.click("#soundClose");
    assert.equal(await score(),before);
    assert.deepEqual(await wav(),original);
    for (const exit of ["#soundClose","Escape","#soundUndo"]) {
      await choose(page,"Strings","try");
      if (exit === "Escape") await press(exit);
      else await page.click(exit);
      if (exit === "#soundClose") {
        await page.waitForFunction(()=>voices[tr.voice]==="Strings");
        await press("ControlOrMeta+z");
      } else if (await page.isVisible("#soundClose")) await page.click("#soundClose");
      assert.equal(await score(),before);
    }
    // 行を押した後のSpaceは、その音のまま曲を鳴らす。止めても選んだ音は残り、聴き終えてから決められる。
    if (!await page.isVisible("#soundQuery")) await open(page);
    await page.fill("#soundQuery","Strings");
    await row("シンセのストリングス").locator("button").last().click();
    const ready=()=>page.waitForFunction(()=>!$("soundAccept").disabled);
    await ready();
    await press("Space");
    await page.waitForFunction(()=>playing);
    await ready();
    await press("Space");
    await page.waitForFunction(()=>!playing);
    await page.waitForTimeout(200);
    assert.equal(await page.isDisabled("#soundAccept"),false);
    assert.equal(await page.evaluate(()=>src),before);
    await page.click("#soundAccept");
    await page.waitForFunction(()=>voices[tr.voice]==="Strings");
    await press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>src),before);
    if (await page.isVisible("#soundClose")) await page.click("#soundClose");
    await choose(page,"Strings","commit");
    const changed=await wav();
    assert(!changed.equals(original));
    await press("ControlOrMeta+z");
    assert.equal(await score(),before);
    await choose(page,"Strings","commit");
    await choose(page,"Pad","try");
    assert.deepEqual(await wav(),changed);
    await page.click("#soundUndo");
    await row("シンセのベル").locator("button").first().click();
    await page.fill("#soundQuery","bell");
    await page.waitForFunction(()=>document.querySelector(".soundRow")?.dataset.key==="built-in:8" && !document.querySelector('[data-key="built-in:13"]'));
    assert(await row("シンセのベル").isVisible());
    await page.click("#soundClose");
    await open(page);
    assert.equal(await page.locator(".soundRow").first().locator("button").first().textContent(),"★");
    assert.match(await page.locator(".soundRow").nth(1).textContent(),/シンセのストリングス/);
    for (const width of [1366,980]) {
      await page.setViewportSize({width,height:800});
      for (const theme of ["urban","indigo","fire","moon"]) {
        await require("./menu.cjs").press(page,"appearance");
        await page.selectOption("#themeChoice",theme);
        await page.click("#closeSettings");
        await open(page);
        assert(await page.locator("#soundPicker").evaluate(panel=>{
          const r=panel.getBoundingClientRect();
          return r.right<=innerWidth && r.bottom<=innerHeight && r.top>=0 &&
            panel.scrollHeight<=panel.clientHeight && document.documentElement.scrollWidth<=innerWidth &&
            [...panel.querySelectorAll("button,input,#soundResults")].every(el=>el.scrollWidth<=el.clientWidth+1);
        }),width+" "+theme);
      }
    }
    // 一覧の下の方にある種類も、種類の名前を押せばすぐ見える。
    await page.locator("#soundQuery").fill("");
    await page.waitForFunction(()=>document.querySelectorAll("#soundKinds button").length>5);
    await page.locator("#soundKinds button").last().click();
    assert(await page.evaluate(()=>{
      const list=document.getElementById("soundResults").getBoundingClientRect();
      const head=[...document.querySelectorAll("#soundResults > strong")].at(-1).getBoundingClientRect();
      return head.top>=list.top-1 && head.bottom<=list.bottom;
    }));
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});

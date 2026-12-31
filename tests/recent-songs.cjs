const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const old = fs.readFileSync("tests/old-song.theo","utf8");
const scope = vm.createContext({assert,old,setTimeout});
for (const name of ["language","pattern","functions","model","recent-songs"])
  vm.runInContext(fs.readFileSync("src/"+name+".js","utf8"),scope);
const app = fs.readFileSync("src/app.js","utf8");
vm.runInContext(app.slice(app.indexOf("function trackLabel("),app.indexOf("function trackLabelFor(")),scope);
vm.runInContext(`
let model = {tracks:[]};
const today = new Date(2026,2,9,0,5);
assert.equal(recentActions({}).map(a=>a[0]).join(), "duplicate,remove");
assert.equal(recentActions({canTrash:true}).map(a=>a[0]).join(), "duplicate,trash,remove");
assert.equal(recentActions({missing:true,canTrash:true}).map(a=>a[0]).join(), "relocate,remove");
assert.equal(recentTime(today,today),"00:05");
assert.equal(recentTime(new Date(2026,2,8,1,2),today),"昨日 01:02");
assert.equal(recentTime(new Date(2026,1,28,22,36),today),"2月28日 22:36");
assert.equal(recentTime(new Date(2025,11,24,22,36),today),"2025年12月24日 22:36");
assert.match(recentTime(new Date(2025,11,31),new Date(2026,0,1)),/昨日.*2025年/);
assert.equal(recentSummary(parse(blank)).hasSound,false);
assert.throws(()=>parse("bad score"));
assert.equal(recentSummary(parse(old)).hasSound,true);
const melody = oldBlank.replace("bars 4","bars 4\\n    C4:1/4");
assert.equal(recentSummary(parse(melody)).detail,"シンセの鍵盤　4小節");
const trio = [melody,trackText("Track_02").replace("Piano","Bass"),trackText("Track_03").replace("Piano","Drums")]
  .join("\\n").replaceAll("bars 4","bars 16");
assert.equal(recentSummary(parse(trio)).detail,"シンセの鍵盤、シンセのベース、ドラム　16小節");
assert.equal(recentSummary(parse(trio.replace("Bass","Keys"))).detail,"シンセの鍵盤×2、ドラム　16小節");
const external = parse(melody);
const lead = external.tracks[0];
model = external;
assert.equal(trackLabel(lead),"シンセの鍵盤");
model = parse([melody,trackText("Track_02").replace("Piano","Keys")].join("\\n"));
assert.deepEqual(model.tracks.map(t=>trackLabel(t)),["シンセの鍵盤 1","シンセの鍵盤 2"]);
model = external;
lead.vst = {plugin:"Piano 2"};
assert.equal(recentSummary(external).detail,"Piano 2　4小節");
lead.name = "Lead";
assert.equal(recentSummary(external).detail,"Lead　4小節");
lead.meta = {display_name:"主旋律"};
assert.equal(recentSummary(external).detail,"主旋律　4小節");
const late = parse(melody.replace("bar 1 use","bar 10 use"));
assert.equal(recentRange(late).bar,10);
assert.equal(recentRange(late).to,late.plan.end);
assert.equal(recentRange(parse(melody.replace("bars 4","bars 16"))).to,8*3840);
const audio = parse(blank.replace("  mix","  region "+"a".repeat(32)+" 0 0 44100\\n  mix"));
assert.equal(recentSummary(audio).hasSound,true);
const drums = parse(old);
drums.tracks=[];
assert.equal(recentSummary(drums).hasSound,true);
const many = parse(melody);
many.tracks = ["Keys","Keys","Bass","Drums","Lead"].map(name=>({...many.tracks[0],meta:{display_name:name}}));
assert.equal(recentSummary(many).detail,"Keys×2、Bass、Drums　ほか1トラック　4小節");
`,scope);

if (process.argv.includes("--model-only")) {
  vm.runInContext(`
    (async()=>{
      const box = {open:true,addEventListener(){}}, play = recentPlayer(box);
      const $=()=>null, stop=()=>box.stopPreview(), unlock=()=>{}, dependencies=()=>[];
      const safeAudioPlan=x=>x, prepareInstruments=async x=>x, outputNode=()=>null;
      let starts=0, stops=0, release;
      const ctx={currentTime:0,createBufferSource:()=>({connect(){},start(){starts++},stop(){stops++}})};
      const renderEffectChunk=()=>new Promise(resolve=>release=()=>resolve({buffer:{duration:2}}));
      const btn=()=>({isConnected:true,setAttribute(){}});
      Object.assign(globalThis,{$,stop,unlock,dependencies,safeAudioPlan,prepareInstruments,outputNode,ctx,renderEffectChunk});
      const a=btn(), b=btn(), status={};
      for (const action of ["toggle","switch","close","open"]) {
        box.open=true;
        const pending=play(a,status,()=>melody);
        await new Promise(resolve=>setTimeout(resolve,0));
        if(action==="toggle") await play(a,status,()=>melody);
        if(action==="switch") await play(b,status,()=>"invalid");
        if(action==="close") box.open=false;
        if(action==="open") box.stopPreview();
        release();
        await pending;
        box.stopPreview();
        assert.equal(starts,0);
      }
      await play(a,status,()=>blank);
      assert.match(status.textContent,/再生できる音/);
      globalThis.dependencies=()=>["missing"];
      globalThis.request=async()=>{throw Error()};
      await play(a,status,()=>melody);
      assert.match(status.textContent,/音声ファイル/);
      globalThis.dependencies=dependencies;
      const savedParse=parse;
      globalThis.parse=()=>({plan:{instruments:[{plugin:"external"}]}});
      await play(a,status,()=>melody);
      assert.match(status.textContent,/外部音源/);
      globalThis.parse=savedParse;
      const ready=play(a,status,()=>melody.replace("bars 4","bars 1"));
      await new Promise(resolve=>setTimeout(resolve,0));
      release();
      await ready;
      assert.equal(starts,1);
      await play(a,status,()=>melody);
      assert.equal(stops,1);
    })()
  `,scope).then(()=>console.log("recent-songs model OK")).catch(e=>{console.error(e);process.exitCode=1});
  return;
}
if (require("./app.cjs").standalone(module)) return;
(async()=>{
  const browser=await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const p=await browser.newPage();
    await p.goto(require("./app.cjs").url);
    await p.evaluate(old=>{
      localStorage.songDrafts=JSON.stringify([old,"bad score",blank].map(text=>({name:"Untitled",text,time:Date.now()})));
    },old);
    // 先に流れた試験が保存した曲を数えない。
    await p.route("**/songs/list",route=>route.fulfill({json:[]}));
    await require("./menu.cjs").press(p,"recent");
    const rows=p.locator(".recentSong");
    await rows.nth(1).waitFor();
    assert.equal(await rows.count(),2);
    assert.match(await rows.last().innerText(),/読み込めません/);
    for(const width of [980,1366]) for(const theme of ["","moon","fire","indigo"]) {
      await p.setViewportSize({width,height:768});
      assert(await p.evaluate(theme=>{
        if(theme) document.documentElement.dataset.theme=theme;
        else delete document.documentElement.dataset.theme;
        return $("recentList").scrollWidth <= $("recentList").clientWidth;
      },theme));
    }
    const state=()=>p.evaluate(()=>[src,tick,selected,past.length,future.length]);
    const before=await state();
    const listen=rows.first().locator(".recentListen");
    await listen.press("Enter");
    await p.waitForFunction(()=>$("recentRows").textContent.includes("試聴中"));
    await listen.press("Space");
    assert.deepEqual(await state(),before);
    await rows.first().locator(".recentOpen").press("Enter");
    assert.equal(await p.evaluate(()=>src),old);
    await require("./menu.cjs").press(p,"recent");
    assert.match(await rows.first().innerText(),/開いている曲/);
    await listen.click();
    await p.keyboard.press("Escape");
    await p.waitForFunction(()=>!$("recentList").open);
    assert.equal(await p.evaluate(()=>songDrafts().length),3);
    await p.setViewportSize({width:980,height:768});
    const songs = Array.from({length:1000},(_,i)=>({id:String(i),name:"曲".repeat(70)+i+".theo",missing:i===1}));
    await p.route("**/songs/*",route=>{
      const action=route.request().url().split("/").pop();
      const {id}=JSON.parse(route.request().postData());
      const at=songs.findIndex(f=>f.id===id);
      if(action==="list") return route.fulfill({json:songs});
      if(action==="duplicate") songs.unshift({id:"copy",name:"曲 2.theo"});
      if(action==="remove") songs[at].undo=true;
      if(action==="restore") songs[at].undo=false;
      if(action==="relocate") songs[at].missing=false;
      return route.fulfill({json:{focus:action==="duplicate"?"copy":id}});
    });
    await require("./menu.cjs").press(p,"recent");
    const more=p.locator(".recentMore"), options=p.getByRole("menuitem");
    await more.nth(999).waitFor({state:"attached"});
    assert.equal(await rows.first().locator(".recentMore").count(),0);
    await more.nth(1).press("Enter");
    assert.deepEqual(await options.allTextContents(),["場所を選び直す","一覧から外す"]);
    await p.keyboard.press("ArrowDown");
    assert(await options.last().evaluate(el=>el===document.activeElement));
    await p.keyboard.press("Escape");
    assert(await more.nth(1).evaluate(el=>el===document.activeElement));
    await more.first().press("ArrowDown");
    assert(await p.evaluate(()=>$("recentList").scrollWidth <= $("recentList").clientWidth));
    await p.keyboard.press("Enter");
    await p.waitForFunction(()=>document.activeElement.textContent.includes("曲 2.theo"));
    await more.first().click();
    await p.getByRole("menuitem",{name:"一覧から外す"}).click();
    await p.locator(".recentUndo button").click();
    await p.waitForFunction(()=>document.activeElement.textContent.includes("曲 2.theo"));
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});

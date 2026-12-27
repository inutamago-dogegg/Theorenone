const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
async function modelOnly() {
  const calls = [], timers = [], notices = [], mirrored = [];
  let auto, fail = false, busy = false;
  const ctx = {
    src:"draft",original:null,activeFile:null,draftKey:"one",songIdentity:0,
    diskVersion:4,draftVersion:4,rescueInPlace:false,
    msg:t=>notices.push(t),mirrorDraft:(...args)=>mirrored.push(args),
    setInterval(fn,ms){assert.equal(ms,600000);auto=fn;}, clearInterval(){},
    setTimeout(fn,ms){if(ms===250)fn();else timers.push(fn);},
    async send(action,meta,text,target) {
      calls.push({action,meta,text,target});
      if (busy) {busy=false; throw Error("Busy");}
      if (fail && action!=="list") throw Error("full");
      if (action==="restore") return {version:meta.version};
      if (action==="list") return [{time:2},{broken:true},{time:5}];
      if (action==="read") return "old";
    }
  };
  const run = code=>vm.runInNewContext(code,ctx);
  for (const file of ["takes-store","earlier-takes"]) run(fs.readFileSync("src/"+file+".js","utf8"));
  assert.equal(run("earlierTakesEnabled"),false);
  const store = ctx.theoTakes = run("startTakeStore(send)");
  const ui = run("earlierTakes");
  assert.deepEqual(await ui.list(),[{time:2},{broken:true},{time:5}]);
  assert.equal(calls[0].action,"open");
  auto();
  ctx.original="confirmed";ctx.src="proposal";
  store.edit();auto();auto();store.capture("save");
  ctx.original=null;ctx.src="other";ctx.draftKey="two";ctx.songIdentity++;
  store.open();
  await ui.list();
  assert.deepEqual(calls.filter(c=>c.text).map(c=>[c.action,c.meta.draftKey,c.text]),
    [["open","one","draft"],["auto","one","confirmed"],["save","one","confirmed"],["open","two","other"]]);
  assert.equal(await ui.read("source:1"),"old");
  await ui.name("source:1","bridge");
  assert.equal(calls.at(-1).meta.name,"bridge");
  busy=true;store.capture("save");store.open();await ui.list();
  assert.deepEqual(calls.slice(-4).map(c=>c.action),["save","save","open","list"]);
  fail=true;store.capture("save");store.capture("save");await ui.list();
  assert.equal(notices.length,1);
  await assert.rejects(ui.restore("source:1","other","old"),/full/);
  assert.equal(ctx.diskVersion,4);assert.equal(mirrored.length,0);
  fail=false;
  assert.equal(await ui.restore("source:1","other","old"),"old");
  assert.equal(ctx.diskVersion,5);
  assert.deepEqual(mirrored,[["old",null,5]]);
  assert(store.committed("old",null));assert(!store.committed("old",null));
  const edits=[{title:"Song",id:1,time:6,text:"once"},{title:"Untitled",id:2,time:7,text:"skip"},
    {title:"Two",id:3,time:8,text:"skip"},{title:"Unknown",id:4,time:9,text:"skip"}];
  const named=[{title:"Song",name:"name",id:1,time:5,text:"named"}];
  const table = rows=>({getAllKeys:()=>rows.map(r=>r.id),get:id=>rows.find(r=>r.id===id)});
  Object.assign(ctx,{localStorage:{},$:()=>({value:"Untitled"}),songDrafts:()=>[{name:"Two",key:"two"}],
    songRequest:async()=>[{name:"Song.theo",id:"a"},{name:"Two.theopack",id:"b"}],
    bookmarks:async(_,fn)=>fn(table(named)),
    historyDB:async()=>({close(){},transaction(){
      const tx={objectStore:()=>({getAllKeys:()=>({result:table(edits).getAllKeys()}),
        get:id=>({result:table(edits).get(id)})})};
      queueMicrotask(()=>tx.oncomplete());return tx;
    }})});
  const imported = new Map();
  let stop=true;
  ctx.receive=async(action,m,text)=>{
    assert.equal(action,"import");assert.equal(m.file,"a");
    imported.set(m.key,[text,m.time,m.name]);
    if(stop){stop=false;throw Error("interrupted");}
  };
  await assert.rejects(run("importTakePoints(receive)"),/interrupted/);
  await run("importTakePoints(receive)");
  assert.deepEqual([...imported],[["edits:1",["once",6,undefined]],["named:1",["named",5,"name"]]]);
  assert.equal(ctx.localStorage.takeMigration,"done");
  assert.equal(edits.length,4);
  await run("importTakePoints(()=>{throw Error('again')})");
  console.log("takes-store model OK");
}
if(process.argv.includes("--model-only")) {
  modelOnly().catch(e=>{console.error(e);process.exitCode=1;});
  return;
}
// Run against an isolated test profile once the adapter and button are enabled.
if(require("./app.cjs").standalone(module)) return;
(async()=>{
  const browser=await require("playwright").chromium.launch();
  try {
    const page=await browser.newPage();
    await page.goto(require("./app.cjs").url);
    await page.waitForSelector("#earlierTakes");
    const before=await page.evaluate(()=>src);
    const next=await page.evaluate(()=>{
      update(src.replace("tempo 120","tempo 85"));
      return src;
    });
    assert.notEqual(next,before);
    await page.click("#earlierTakes");
    await page.click("#takeRows button:first-child");
    assert.equal(await page.evaluate(()=>src),next);
    await page.click("#takeRestore");
    await page.waitForFunction(s=>src===s,before);
    assert.equal(await page.evaluate(()=>JSON.parse(diskDraft()).score),before);
    await page.keyboard.press("Control+z");
    assert.equal(await page.evaluate(()=>src),next);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

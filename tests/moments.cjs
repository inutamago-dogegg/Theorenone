const runner=require("./app.cjs");
if(runner.standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),{promisify}=require("node:util");
const {root,tmp,file,row,seed,call}=require("./moment-data.cjs");
const raw=JSON.stringify([{...row,unknown:{x:3}}, {name:"以前",key:row.key,a:0,b:22050,impression:"近い",corrections:{harmony:"G"}}]);
async function checkCopy(){
  const profile=path.join(root,"Desktop","EBWebView");
  const context=await chromium.launchPersistentContext(profile,{channel:"msedge",serviceWorkers:"block"});
  try {
    await context.route("**/*",route=>route.fulfill({body:"<html></html>",contentType:"text/html"}));
    const page=await context.newPage();
    await page.goto(runner.desktop);
    await page.evaluate(s=>localStorage.setItem("references",s),raw);
  } finally {await context.close();}
  const {stdout,stderr}=await promisify(require("node:child_process").execFile)(process.execPath,["tools/check-moments.mjs",root],{windowsHide:true});
  assert.match(stdout,/全項目一致 2 音声一致 2/);
  assert(![row.name,row.key,row.impression,root].some(s=>(stdout+stderr).includes(s)));
}
async function delay(page,action,begin,interrupt){
  let release,arrived;
  const gate=new Promise(resolve=>release=resolve);
  const started=new Promise(resolve=>arrived=resolve);
  await page.route("**/moments/"+action,async route=>{
    const response=await route.fetch();
    arrived();
    await gate;
    await route.fulfill({response});
  },{times:1});
  const result=begin();
  try {await started;await interrupt();}
  finally {release();}
  await result;
}
(async()=>{
  const wav=seed();
  await checkCopy();
  const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try{
    const context=await browser.newContext();
    await context.addInitScript(s=>{if(!localStorage.references)localStorage.references=s;},raw);
    const p=await context.newPage();
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    await p.goto(runner.url);
    await p.waitForFunction(()=>Moments.all().length===2 && Moments.all().every(r=>r.mark));
    const [first,second]=await p.evaluate(()=>Moments.all());
    assert.equal(await p.locator("#refList option").count(),3);
    const opened=await p.evaluate(r=>Moments.open(r),first);
    for(const [key,value] of Object.entries(JSON.parse(raw)[0])) assert.deepEqual(opened[key],value);
    await p.click("#addReference");
    // 一覧を開いてそのまま打ち、Enterで選べる。
    await p.waitForFunction(()=>document.activeElement.id==="searchRef");
    await p.keyboard.type("広");
    await p.keyboard.press("Enter");
    await p.waitForFunction(()=>$("impression").value==="広い");
    assert.equal(await p.isVisible("#refManager"),false);
    await p.waitForFunction(()=>$("refHarmony").value==="C G");
    // 波形は選んだ範囲だけを映すので、範囲の外の印は出ない。
    await p.waitForFunction(()=>[...document.querySelectorAll(".refMark")].map(e=>e.textContent).join()==="頭");
    const other=await context.newPage();
    await other.goto(runner.url);
    await other.waitForFunction(()=>Moments.all()[0]?.mark);
    // 比べる相手の欄は、音源・素材を開いた時にできる。
    await require("./menu.cjs").press(other,"sound");
    assert.equal(await other.locator("#indexReference option").count(),2);
    await other.evaluate(()=>{$("indexReference").value="0";});
    await p.locator(".refMark").filter({hasText:"頭"}).click({button:"right"});
    await p.getByRole("button",{name:"名前を変える",exact:true}).click();
    const input=p.getByLabel("範囲の名前",{exact:true});
    await input.fill("こちら");
    await other.evaluate(()=>Moments.rename(Moments.all()[0],"別の名前"));
    await p.bringToFront();
    await input.press("Enter");
    await p.waitForFunction(()=>$("status").textContent.includes("もう一度決定"));
    assert.equal(await input.inputValue(),"こちら");
    await delay(p,"rename",()=>input.press("Enter"),async()=>{
      assert(await input.isDisabled());
      await require("./menu.cjs").reference(p,second.uuid);
      await p.waitForFunction(()=>$("impression").value==="近い");
    });
    await p.waitForFunction(()=>Moments.all()[0].rangeName==="こちら");
    await other.evaluate(()=>Moments.refresh());
    assert.equal(await other.evaluate(()=>Moments.all()[0].rangeName),"こちら");
    assert.equal(await other.inputValue("#indexReference"),"0");
    await other.close();
    await p.evaluate(()=>{$("refStart").value="0.1";$("refEnd").value="0.4";$("refEnd").dispatchEvent(new Event("change"));});
    await delay(p,"keep",()=>p.evaluate(()=>$("keepRange").onclick()),async()=>{
      await require("./menu.cjs").reference(p,first.uuid);
      await p.waitForFunction(()=>$("impression").value==="広い");
    });
    await p.waitForFunction(()=>Moments.all().length===3);
    assert.equal(await input.isVisible(),false);
    const newest=await p.evaluate(()=>Moments.all()[0]);
    await p.locator(".refMark").filter({hasText:"こちら"}).click({button:"right"});
    await p.locator("#rangeNames button").filter({hasText:"名前を変える"}).first().click();
    await input.fill("閉じても残す");
    await delay(p,"rename",()=>input.press("Enter"),async()=>p.evaluate(()=>$("rangeNames").hidePopover()));
    await p.waitForFunction(()=>Moments.all().some(r=>r.rangeName==="閉じても残す"));
    await p.evaluate(r=>Moments.remove(r),newest);
    await p.evaluate(()=>{
      referencePanel(true);
      $("refStart").value="0.25";
      $("refEnd").value="0.75";
      $("refEnd").dispatchEvent(new Event("change"));
    });
    await delay(p,"keep",()=>p.evaluate(()=>$("keepRange").onclick()),async()=>p.evaluate(()=>referencePanel(false)));
    await p.waitForFunction(()=>Moments.all().length===3);
    assert.equal(await input.isVisible(),false);
    await p.evaluate(()=>Moments.remove(Moments.all()[0]));
    await p.waitForFunction(()=>Moments.all().length===2);
    assert.equal(await p.locator("#refList option").count(),3);
    assert.equal(await p.evaluate(()=>localStorage.references),raw);
    fs.unlinkSync(file);
    await require("./menu.cjs").reference(p,first.uuid);
    await p.waitForFunction(()=>$("status").textContent.includes("残した範囲だけ"));
    assert(Math.abs(await p.evaluate(()=>+$("beatOffset").value)-0.2)<0.001);
    assert.deepEqual(await p.evaluate(()=>[+$("refStart").value,+$("refEnd").value]),[0,1]);
    assert.deepEqual((await call("audio",{id:first.uuid})).subarray(44),wav.subarray(44+2*row.a,44+2*row.b));
    const clips=path.join(tmp,"Theo Clips");
    fs.renameSync(clips,clips+"-saved");
    fs.writeFileSync(clips,"x");
    await p.evaluate(()=>Moments.refresh());
    assert.equal(await p.evaluate(()=>Moments.all().length),2);
    assert(await p.evaluate(async r=>Moments.keep(r).then(()=>false,()=>true),row));
    await p.locator("#soundPads button").first().click();
    assert(await p.evaluate(()=>c.notes.length>0));
    assert.equal(await p.evaluate(()=>localStorage.references),raw);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

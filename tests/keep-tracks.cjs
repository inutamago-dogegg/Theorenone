if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright"), assert = require("node:assert/strict");
let step = "Edge 起動";
const deadline = setTimeout(()=>{ console.error("150秒で中断",step); process.exit(1); },150000);
(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:980,height:850}});
    page.setDefaultTimeout(30000);
    page.on("pageerror",e=>console.error(step,e));
    step = "試験用アプリの headless アプリと偽 Codex の確認";
    await page.goto(require("./app.cjs").url);
    assert.equal(await page.evaluate(()=>codexPost("test").catch(()=>"")),"fake","THEORENONE_TEST_CODEX=1 で起動してください");
    await page.evaluate(()=>update(blank.replace("Track_01","Melody")+"\n"+trackText("Bass")+"\n"+trackText("Piano1")+"\n"+trackText("Piano2")));
    await page.click("#control");
    await page.evaluate(()=>$("aiMore").open=true);
    await page.selectOption("#engine",{index:1});
    await page.evaluate(()=>$("aiMore").open=true);
    await page.selectOption("#provider","codex");
    const fill = text=>page.fill("#prompt",text);
    const kept = ()=>page.evaluate(()=>protection?.keep ?? []);
    const visible = async()=>assert.deepEqual(await page.evaluate(()=>{
      const rail = document.querySelector("#aiRail"), r = rail.getBoundingClientRect();
      return ["#codexInfo","#execute","#prompt","#requestTrack"].filter(id=>{
        const b = document.querySelector(id).getBoundingClientRect();
        return !b.width || !b.height || b.top<r.top || b.bottom>r.top+rail.clientHeight+rail.clientTop ||
          b.left<r.left || b.right>r.right || rail.scrollTop || rail.scrollLeft;
      });
    }),[],step+" で欄からはみ出した要素");
    step = "変更対象と否定の区別";
    for (const text of ["メロディーを変えて","メロディーはそのままでなくていい"]) {
      await fill(text);
      assert.deepEqual(await kept(),[],text);
    }
    step = "手動固定と複数指定";
    await page.evaluate(()=>$("aiMore").open=true);
    await page.click("#scopeOptions summary");
    await page.getByRole("button",{name:"このトラックの音符・時間を固定",exact:true}).click();
    await page.evaluate(()=>$("aiMore").open=true);
    await page.click("#scopeOptions summary");
    await page.evaluate(()=>document.querySelector("#aiRail").scrollTop=0);
    const prompt = "メロディーはそのままで、伴奏を変えて";
    await fill("メロディーとベースは触らない");
    assert.deepEqual(await kept(),["Melody","Bass"]);
    assert.deepEqual(await page.evaluate(()=>manualTracks(protection)),["Melody"]);
    await visible();
    step = "送信前に解除し、再描画後も維持";
    await page.getByTitle("Bassの固定を解除",{exact:true}).click();
    await page.evaluate(()=>controlPanel());
    assert.deepEqual(await kept(),["Melody"]);
    await fill("ベースを残す");
    assert.deepEqual(await kept(),["Bass"]);
    assert.deepEqual(await page.evaluate(()=>manualTracks(protection)),["Melody"]);
    await page.getByTitle("Melodyの固定を解除",{exact:true}).click();
    step = "曖昧な候補と選択";
    await fill("ピアノは変えない");
    assert.deepEqual(await kept(),[]);
    assert.match(await page.textContent("#requestTrack"),/どのトラックか選んでください.*Piano1.*Piano2/s);
    await visible();
    await page.getByTitle("Piano2を残す",{exact:true}).click();
    assert.deepEqual(await kept(),["Piano2"]);
    step = "偽 Codex の Melody 音量変更を再試行でも拒否";
    await fill(prompt);
    assert.deepEqual(await kept(),["Melody"]);
    await visible();
    const requests=[];
    page.on("request",r=>{
      if (r.url().endsWith("/codex/ask") && r.postData()!=="busy")
        requests.push(JSON.parse(r.postData().split("\n").at(-1)));
    });
    await page.click("#execute");
    await page.waitForFunction(()=>!codexJob);
    assert.equal(requests.length,2,await page.innerText("#answer"));
    for (const r of requests) assert.deepEqual(r.protected.keep,["Melody"]);
    assert.deepEqual(await page.evaluate(()=>[!!review,tr.gain]),[false,80]);
    step = "候補を選ばず送信";
    await fill("ピアノはそのまま");
    await page.press("#prompt","ControlOrMeta+Enter");
    await page.waitForFunction(()=>!codexJob);
    assert.equal(requests.at(-1).protected,null);
    assert(await page.evaluate(()=>!!review),await page.textContent("#answer"));
    console.log("keep-tracks OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(step,e);process.exitCode=1;}).finally(()=>clearTimeout(deadline));

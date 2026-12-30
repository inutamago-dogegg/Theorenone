if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright"), assert = require("node:assert/strict");
const {url,quiet} = require("./app.cjs");
(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1500,height:900}});
    let available = true, fail = false, starts = 0, prepares = 0, asks = 0;
    await page.route("**/speech/ready",route=>route.fulfill({body:available?"yes":"no"}));
    await page.route("**/speech/start",route=>{
      starts++;
      return route.fulfill({status:fail?403:200,body:fail?"no":"yes"});
    });
    await page.route("**/codex/prepare",route=>{
      prepares++;
      return route.fulfill({body:""});
    });
    page.on("request",r=>{if(r.url()===url+"/codex/ask") asks++;});
    const waiting = new Map();
    page.on("request",r=>waiting.set(r,Date.now()));
    for (const end of ["requestfinished","requestfailed"]) page.on(end,r=>waiting.delete(r));
    const settled = quiet(page);
    const reload = () => settled().then(()=>page.reload()).catch(e=>{
      console.error("終わっていない読み込み",[...waiting].map(([r,at])=>r.method()+" "+r.url()+" "+(Date.now()-at)+"ms"));
      throw e;
    });
    const mic = page.locator("#speakRequest"), field = page.locator("#prompt");
    const note = page.locator("#speechNotice");
    const speak = async()=>{
      await mic.click();
      await page.waitForFunction(()=>!$("speakRequest").disabled);
    };
    await page.goto(url);
    for (const [engine,chosen,index] of [[null,null,1],["command",null,1],["command","1",0],["ai",null,1]]) {
      if (engine) {
        await page.evaluate(([engine,chosen])=>{
          localStorage.requestEngine = engine;
          if (chosen) localStorage.requestEngineChosen = chosen;
          else localStorage.removeItem("requestEngineChosen");
        },[engine,chosen]);
        await reload();
      }
      await mic.waitFor();
      assert.deepEqual(await page.evaluate(()=>[$("engine").selectedIndex,
        localStorage.getItem("requestEngine"),localStorage.getItem("requestEngineChosen")]),[index,engine,chosen]);
      assert.equal(prepares,0);
    }
    await page.evaluate(()=>$("aiMore").open=true);
    await page.selectOption("#engine",{index:0});
    assert.equal(await page.evaluate(()=>localStorage.requestEngineChosen),"1");
    assert.deepEqual(await page.locator(".examples button").allTextContents(),["音量を65","移調 +2","音色 Pad"]);
    await reload();
    assert.equal(await page.evaluate(()=>$("engine").selectedIndex),0);
    await page.evaluate(()=>$("aiMore").open=true);
    await Promise.all([page.waitForRequest("**/codex/prepare"),page.selectOption("#engine",{index:1})]);
    assert.deepEqual(await page.locator(".examples button").allTextContents(),
      ["サビ前で跳ねる感じのベース","この4小節にドラム","ここのコードをもっと切なく"]);
    await page.addStyleTag({content:"#aiRail {width:300px!important}"});
    const fits = async()=>{
      assert.equal((await page.locator("#aiRail").boundingBox()).width,300);
      assert(await page.locator("#aiRail").evaluate(el=>el.scrollWidth<=el.clientWidth));
      assert((await field.boundingBox()).width>=150);
    };
    const ruler = page.locator("#arr .ruler");
    async function selectBars(named) {
      await ruler.scrollIntoViewIfNeeded();
      await page.evaluate(()=>$("timeline").scrollLeft=0);
      const box = await ruler.boundingBox();
      const [x,w] = await page.evaluate(()=>[trackWidth,barWidth]);
      await page.mouse.move(box.x+x+2,box.y+12);
      await page.mouse.down();
      await page.mouse.move(box.x+x+2*w-2,box.y+12,{steps:8});
      await page.mouse.up();
      assert.doesNotMatch(await page.innerText("#requestTrack"),/曲全体/);
      assert.match(await page.innerText("#requestSelection"),named ? /サビ\(1〜2小節\)だけ/ : /^1〜2小節だけ/);
    }
    await selectBars();
    await field.click();
    await mic.click();
    assert.equal(await mic.getAttribute("aria-label"),"話して入力");
    assert.equal(await mic.getAttribute("title"),"話して入力");
    assert.match(await note.innerText(),/話した声はMicrosoftへ送られ/);
    await fits();
    assert(await note.evaluate(el=>{
      const r=el.getBoundingClientRect(), rail=$("aiRail").getBoundingClientRect();
      return r.top>=rail.top && r.bottom<=Math.min(innerHeight,rail.bottom);
    }));
    await note.getByText("やめる").click();
    assert.equal(starts,0);
    assert.deepEqual(await page.evaluate(()=>[...repeatSelection.range()]),[1,3]);
    await page.click("#requestSelection button");
    assert(await page.isVisible("#editScope"));
    await page.evaluate(()=>$("aiMore").open=true);
    await page.selectOption("#engine",{index:0});
    assert.equal(await page.innerText("#requestSelection"),"今のパート　ピアノ　1〜4小節");
    await page.evaluate(()=>$("aiMore").open=true);
    await page.selectOption("#engine",{index:1});
    await page.evaluate(()=>update(barNameChange(src,{first:1,count:2,name:"サビ",action:"name_bars"})));
    await ruler.scrollIntoViewIfNeeded();
    assert.equal(await page.locator("#barRange").count(),0);
    await selectBars(true);
    await page.locator("header").first().dispatchEvent("pointerdown",{button:0});
    assert.match(await page.innerText("#requestTrack"),/曲全体/);
    assert.equal(await page.evaluate(()=>repeatSelection.range()),null);
    // 小節番号を引かなくても、名前を付けた小節を「範囲」から頼める。
    await page.selectOption("#editScope",{label:"サビ　1〜2小節"});
    assert.deepEqual(await page.evaluate(()=>[...repeatSelection.range()]),[1,3]);
    assert.match(await page.innerText("#requestSelection"),/サビ\(1〜2小節\)だけ/);
    await page.click("#requestSelection button");
    // 遠くの小節を選ぶと、曲の並びでもマス目でも、その小節が見える。
    const kept = await page.evaluate(()=>{ const old = src;
      if (!update(blank.replace("at bar 1 use","at bar 41 use part1\n  at bar 1 use"))) throw Error("fixture");
      if (!update(barNameChange(src,{first:41,count:4,name:"後ろ",action:"name_bars"}))) throw Error("fixture");
      select(0,tr.places.findIndex(q=>q.start===0)); return old; });
    const far = await page.evaluate(()=>[...$("editScope").querySelectorAll("option")].map(o=>o.text).find(t=>t.includes("41")));
    await page.selectOption("#editScope",{label:far});
    assert.deepEqual(await page.evaluate(()=>[p.bar, $("timeline").scrollLeft<=40*barWidth && $("timeline").scrollLeft+$("timeline").clientWidth-trackWidth>=44*barWidth]),[41,true]);
    await page.evaluate(old=>update(old),kept);
    assert(await page.isVisible("#editScope"));
    await field.fill("途中");
    await field.press("Home");
    await mic.click();
    await note.getByText("話す").click();
    await page.waitForFunction(()=>!$("speakRequest").disabled);
    assert.equal(starts,1);
    assert.deepEqual(await field.evaluate(el=>[el===document.activeElement,el.selectionStart,el.selectionEnd]),[true,2,2]);
    await page.keyboard.insertText("の文");
    await field.press("Space");
    assert.equal(await field.inputValue(),"途中の文 ");
    assert.equal(await page.evaluate(()=>playing),false);
    fail = true;
    await speak();
    assert.equal(starts,2);
    assert.equal(await note.innerText(),"Windowsの音声入力を開けませんでした。Windowsキー+Hでも開けます。");
    assert.equal(await field.inputValue(),"途中の文 ");
    assert.equal(asks,0);
    fail = false;
    let release;
    const gate = new Promise(resolve=>release=resolve);
    await page.route("**/codex/ask",async route=>{await gate; await route.continue();});
    await field.fill("two");
    await Promise.all([page.waitForRequest("**/codex/ask"),page.click("#execute")]);
    await speak();
    assert.equal(starts,3);
    await page.keyboard.insertText("次の文");
    assert.equal(await field.inputValue(),"two次の文");
    release();
    await page.waitForFunction(()=>!codexJob && review?.codex);
    assert.equal(await page.evaluate(()=>document.activeElement.id),"prompt");
    await speak();
    assert.equal(starts,4);
    assert.equal(await field.inputValue(),"two次の文");
    assert.equal(await field.evaluate(el=>el===document.activeElement),true);
    assert.equal(await note.innerText(),"");
    await fits();
    // Words spoken just after the ideas arrive still land in the box.
    await field.fill("two");
    await page.click("#execute");
    await page.waitForFunction(()=>!!codexJob);
    await speak();
    await page.waitForFunction(()=>!codexJob);
    assert.equal(await page.evaluate(()=>document.activeElement.id),"prompt");
    await page.keyboard.insertText("もう少し");
    assert.match(await field.inputValue(),/もう少し$/);
    available = false;
    await Promise.all([page.waitForResponse("**/speech/ready"),reload()]);
    await page.evaluate(()=>speechInput.ready());
    assert.equal(await mic.count(),0);
    console.log("speak request OK");
  } finally { await browser.close(); }
})();

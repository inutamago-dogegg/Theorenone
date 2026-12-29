if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright"), assert = require("node:assert/strict");
const url = require("./app.cjs").url;
(async()=>{
  const b = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await b.newPage({viewport:{width:980,height:850}});
    page.setDefaultTimeout(30000);
    const connections = [];
    page.on("request",r=>{
      if (["prepare","hide","ask"].some(a=>r.url()===url+"/codex/"+a))
        connections.push([r.url().split("/").pop(),r.postData() || ""]);
    });
    await page.goto(url);
    assert.equal(await page.evaluate(()=>codexPost("test").catch(()=>"")), "fake",
      "Start the headless application with THEORENONE_TEST_CODEX=1");
    for (const headers of [{Origin:url},{"X-Theorenone":"1"},{"X-Theorenone":"1",Origin:"https://invalid.example"}])
      assert.equal((await page.request.post(url+"/codex/ask",{headers})).status(),403);
    const click = id=>require("./menu.cjs").press(page,id);
    assert.equal(await page.evaluate(()=>$("engine").selectedIndex),1);
    assert.deepEqual(connections,[]);
    const connection = action=>page.waitForRequest(r=>r.url()===url+"/codex/"+action);
    await Promise.all([connection("prepare"),click("control")]);
    assert.deepEqual(connections,[["prepare",""]]);
    assert.equal(await page.inputValue("#provider"),"codex");
    await page.evaluate(()=>$("aiMore").open=true);
    await Promise.all([connection("hide"),page.selectOption("#provider","local")]);
    await page.reload();
    assert.equal(await page.inputValue("#provider"),"local");
    assert.deepEqual(connections,[["prepare",""],["hide",""]]);
    await page.evaluate(()=>$("aiMore").open=true);
    await Promise.all([connection("prepare"),page.selectOption("#provider","codex")]);
    assert.deepEqual(connections.at(-1),["prepare",""]);
    async function visibleInRail(...state) {
      const clipped = await page.evaluate(selectors => {
        const rail = document.querySelector("#aiRail");
        const rect = rail.getBoundingClientRect();
        const left = rect.left + rail.clientLeft, top = rect.top + rail.clientTop;
        if (rail.scrollTop || rail.scrollLeft) return ["rail scrolled"];
        return selectors.filter(selector => {
          const box = rail.querySelector(selector).getBoundingClientRect();
          return !box.width || !box.height || box.left < left || box.top < top ||
            box.right > left + rail.clientWidth || box.bottom > top + rail.clientHeight;
        });
      }, ["#codexInfo","#requestTrack","#prompt","#execute",...state]);
      assert.deepEqual(clipped,[]);
    }
    await page.evaluate(()=>$("aiMore").open=false);
    assert(!await page.isVisible("#engine") && !await page.isVisible("#provider"));
    await visibleInRail();
    const fits = async () => assert(await page.locator("#aiRail").evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await page.textContent("#execute"),"Codexに頼む");
    assert.match(await page.textContent("#codexInfo"),/送る物.*譜面/);
    await fits();
    const requests=[];
    page.on("request",r=>{if (r.url()===url+"/codex/ask" && r.postData()!=="busy") requests.push(JSON.parse(r.postData().split("\n").at(-1)));});
    async function start(text) {
      await page.fill("#prompt",text);
      if (text === "two") await visibleInRail();
      await page.press("#prompt","ControlOrMeta+Enter");
    }
    const done = ()=>page.waitForFunction(()=>!codexJob);
    const reviewReady = async()=>{
      await done();
      assert(await page.evaluate(()=>!!review),await page.textContent("#answer"));
    };
    await start("two"); await reviewReady();
    assert(requests[0].reading.parts.length);
    assert(requests[0].openPart);
    assert(!("selection" in requests[0]) && !("where" in requests[0]));
    assert.deepEqual(await page.evaluate(()=>[review.options.length,parse(original).tracks[0].gain,tr.gain]),[2,80,60]);
    const cards = page.locator(".ideas button");
    const selected = page.locator('.ideas button[aria-pressed="true"]');
    const fields = "#engine,#provider,#codexInfo,.examples";
    async function checkIdeas() {
      assert.equal(await cards.count(),2);
      assert(await page.isVisible("#prompt"));
      assert.equal(await page.textContent("#aiContent > :first-child > span"),"two");
      assert.equal(await page.isVisible("#variant"),false);
      assert.equal(await page.locator(fields).evaluateAll(els=>els.every(el=>!el.getClientRects().length)),true);
      assert(!await page.isVisible("#changes"));
      assert.match(await cards.first().innerText(),/音量60.*伴奏の音量を60にします.*変わるパート　ピアノ（音量・効果）/s);
      assert.doesNotMatch(await page.textContent("#changes"),/伴奏の音量/);
      const [a,b] = await cards.evaluateAll(els=>els.map(el=>el.getBoundingClientRect().toJSON()));
      assert(a.bottom <= b.top || a.right <= b.left);
      await fits();
    }
    await checkIdeas();
    assert.match(await selected.innerText(),/音量60/);
    await cards.last().click();
    assert.equal(await page.evaluate(()=>tr.gain),50);
    await cards.first().press("Enter");
    assert.equal(await page.evaluate(()=>tr.gain),60);
    await page.selectOption("#variant",{index:1},{force:true});
    await page.reload();
    await page.waitForFunction(()=>review?.choice===1);
    await checkIdeas();
    assert.match(await selected.innerText(),/音量50/);
    await click("accept"); assert.equal(await page.evaluate(()=>tr.gain),50);
    assert(await page.isVisible("#prompt"));
    assert.equal(await page.textContent("#execute"),"Codexに頼む");
    await click("undo");
    assert.equal(await page.evaluate(()=>tr.gain),80);
    const [baseline,initial] = await page.evaluate(()=>{
      update(blank+"\n"+trackText("Bass")+"\n"+trackText("Pad"));
      return [src,model.tracks.map(t=>t.gain)];
    });
    await start("partial"); await reviewReady();
    await start("wait quieter");
    assert(await page.isDisabled("#execute"));
    const gains = ()=>page.evaluate(()=>model.tracks.map(t=>t.gain));
    await page.click("#comparison #a");
    assert.deepEqual(await gains(),initial);
    await page.click("#comparison #b");
    assert.deepEqual(await gains(),[60,45,45]);
    await done();
    assert.equal(await cards.count(),3);
    assert.deepEqual(await gains(),[55,45,45]);
    await page.evaluate(()=>$("partialUse").open=true);
    await page.locator("#changes input[type=checkbox]").last().uncheck();
    await click("accept");
    assert.deepEqual(await gains(),[55,45,initial[2]]);
    await page.keyboard.press("Control+z");
    assert.equal(await page.evaluate(()=>src),baseline);
    await page.evaluate(()=>update(blank));
    await start("記号 & echo INJECTED > marker ; $(exit 1) | %PATH%");
    await reviewReady(); await click("cancel");
    // 捨てた案の頼み文は欄に戻り、書きかけの文と履歴は開き直しても残る。
    assert.match(await page.inputValue("#prompt"),/記号/);
    await page.fill("#prompt","書きかけの頼み"); await page.waitForTimeout(400);
    await page.reload();
    assert.equal(await page.inputValue("#prompt"),"書きかけの頼み");
    assert.match(await page.locator(".historyEntry").first().textContent(),/記号/);
    await start("wait shift");
    const phase = text=>page.waitForFunction(t=>document.querySelector("#codexState")?.textContent.includes(t),text);
    await phase("考えています");
    const height = ()=>page.locator("#codexState").evaluate(el=>el.offsetHeight);
    const beforeWriting = await height();
    await phase("返事を書いています");
    assert.equal(await height(),beforeWriting);
    assert.doesNotMatch(await page.innerText("#codexState"),/ideas|changes/);
    assert(await page.isDisabled("#execute"));
    assert.equal(await page.textContent("#execute"),"依頼中…");
    await page.evaluate(()=>update("key D\n"+src));
    await reviewReady();
    assert.deepEqual(await page.evaluate(()=>[src.startsWith("key D"),tr.gain]),[true,60]);
    await click("cancel");
    await start("wait conflict");
    await page.evaluate(()=>update(src.replace("mix 80","mix 75")));
    await done();
    assert.equal(await page.evaluate(()=>tr.gain),75);
    await click("retryCodex"); await reviewReady(); await click("cancel");
    await page.evaluate(()=>{editScope={track:tr.name,field:"gain"};controlPanel()});
    for (const test of ["outside","repair","protected","broken"]) {
      if (test==="protected") await page.evaluate(()=>{editScope=null;protection={name:tr.name};controlPanel()});
      const n=requests.length;
      await start(test); await done();
      assert.equal(requests.length-n,2,test);
      assert.match(requests.at(-1).correction,test==="broken"?/JSON/:/範囲|保護|固定/);
      if (test==="repair") { await reviewReady(); await click("cancel"); }
      else {
        assert.equal(await page.evaluate(()=>original),null);
        assert.match(await page.textContent("#answer"),/読み取れ/);
        assert.equal(await page.inputValue("#prompt"),test);
      }
    }
    await page.evaluate(()=>{protection=null;controlPanel()});
    for (const [test,pattern] of [["login",/ログイン/],["limit",/利用上限/],["network",/通信/],["timeout",/時間内/],["cancel",/やめました/]]) {
      await start(test==="cancel"?"timeout":test);
      if (test==="cancel") {
        await page.waitForTimeout(250);
        assert.match(await page.textContent("#codexState span"),/\d+秒/);
        await visibleInRail("#codexState span","#stopCodex");
        assert.equal(await page.evaluate(()=>codexPost("ask","busy").catch(e=>e.message)),"busy");
        await click("stopCodex");
      }
      await done();
      assert.match(await page.textContent("#answer"),pattern);
      await visibleInRail("#answer");
      assert.equal(await page.inputValue("#prompt"),test==="cancel"?"timeout":test);
    }
    const prior=await page.evaluate(()=>[src,draftKey]);
    await start("wait switch");
    await page.evaluate(()=>setSong(blank,"other"));
    await done();
    assert.deepEqual(await page.evaluate(()=>[tr.gain,original,codexReply()]),[80,null,null]);
    await page.evaluate(([text,key])=>setSong(text,"first",null,null,key),prior);
    await click("openCodex"); await reviewReady();
    assert.equal(await page.evaluate(()=>tr.gain),60);
    await click("cancel");
    assert(await page.isVisible("#codexInfo"));
    await page.evaluate(()=>{
      update(blank+"\n"+trackText("Melody"));
      const line=model.tracks[0].mix, before=model.lines[line];
      operate({method:"propose",base:revision,namedProposal:true,name:"静かに",
        changes:[{line:line+1,before:[before],after:[before.replace("80","55")],purpose:"音量を下げる"}]});
    });
    assert.equal(await cards.count(),1);
    assert.match(await selected.innerText(),/静かに.*音量を下げる.*変わるパート　ピアノ.*そのまま　Melody/s);
    await fits();
    console.log("codex-assist OK");
  } finally { await b.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});

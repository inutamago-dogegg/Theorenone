if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const root = require("./app.cjs").url;
(async () => {
  const browser = await chromium.launch({channel:"msedge", args:["--mute-audio"]});
  const errors = [];
  try {
    const page = await browser.newPage({viewport:{width:1366,height:850},serviceWorkers:"block"});
    page.setDefaultTimeout(12000);
    page.on("pageerror", e => errors.push(e.message));
    const dialogs = [];
    page.on("dialog", dialog => { dialogs.push(dialog.message()); return dialog.dismiss(); });
    const click = id => require("./menu.cjs").press(page,id);
    const score = () => page.evaluate(()=>src);
    const rows = page.locator("#recentRows .recentOpen");
    const listen = page.locator("#recentRows .recentListen");
    const addNote = () => page.evaluate(()=>update(blank.replace("bars 4","bars 4\n    C4:1/4")));
    const drafts = rows.filter({hasText:"下書き"});
    const writes = [];
    let failure = false, files = [], body;
    const settled = require("./app.cjs").quiet(page);
    // Install before navigation. Unknown song requests must never reach native dialogs.
    // The files below are made up, so their earlier takes cannot be recorded for real.
    let takesFail = false;
    const takes = route => {
      if (takesFail) return route.fulfill({status:400,body:"前の形を残せませんでした"});
      return route.fulfill({status:200,body:route.request().url().endsWith("/list") ? "[]" : ""});
    };
    const songs = async route => {
      const request = route.request(), action = new URL(request.url()).pathname;
      if (action === "/songs/draft") return route.continue();
      const bytes = request.postDataBuffer(), split = bytes.indexOf(10);
      const meta = JSON.parse(bytes.subarray(0,split).toString());
      if (action === "/songs/list") return route.fulfill({json:files});
      const file = {id:"a",name:"曲.theo",path:"C:/Music/曲.theo",time:1234567890000};
      if (action === "/songs/open")
        return route.fulfill({body:JSON.stringify({...file,version:"opened"})+"\n"+body});
      if (action !== "/songs/save") return route.abort();
      writes.push(meta);
      if (failure) return route.fulfill({status:400,body:"ほかで変更されました"});
      body = bytes.subarray(split+1).toString();
      const warning = writes.length===1 ? "「最近の曲」を更新できませんでした" : "";
      return route.fulfill({body:JSON.stringify({...file,version:String(writes.length),warning})+"\n"});
    };
    const mock = async () => { await page.route("**/takes/**",takes); await page.route("**/songs/**",songs); };
    // 差し替えたまま読み直すと、Playwrightが次の頁を出さなくなることがある。読み直す間は外す。頁を開く時は一覧を読むだけで、保存の窓は開かない。
    const reload = async () => { await settled(); await page.unrouteAll({behavior:"wait"}); await page.reload(); await settled(); await mock(); };
    await mock();
    await page.goto(root);
    await page.setViewportSize({width:980,height:760});
    await page.setInputFiles("#refFile",require("node:path").join(__dirname,"../src/tick.wav"));
    await page.waitForSelector("#refLane.expanded #referenceDesk.loaded");
    // 狭い窓のAI編集は、押すと開き、もう一度押すと閉じる。閉じた分はトラックと音に回る。
    // 参考の欄が開いて幅が狭くなると、次の描画で音符の道具が2段になる。並びが落ち着いてから測る。
    const grid = ()=>page.evaluate(async()=>{
      const size = ()=>$("rollArea").offsetHeight+$("songArea").offsetHeight;
      let last = size();
      for (let still=0,i=0; still<10 && i<200; i++) {
        await new Promise(requestAnimationFrame);
        const now = size();
        still = now===last ? still+1 : 0;
        last = now;
      }
      return last;
    });
    const state = ()=>page.evaluate(()=>[innerWidth,innerHeight,document.body.className,$("aiRail").offsetHeight,$("refLane").className,$("refLane").offsetHeight,$("status").innerText].join("|"));
    const before = await grid(), closed = await state();
    await page.click("#control");
    assert.equal(await page.evaluate(()=>document.activeElement.id),"prompt");
    const opened = await grid();
    assert(before-opened>=60,before+" → "+opened+"\n"+closed+"\n"+await state());
    await page.fill("#prompt","書きかけ");
    await page.click("#control");
    assert.equal(await grid(),before);
    await page.click("#control");
    assert.equal(await page.inputValue("#prompt"),"書きかけ");
    await page.fill("#prompt","");
    // 6本の曲で和音を開いても、二つのパートが丸ごと見え、続きの端も出て、音は10段見える。
    const small = await browser.newContext({viewport:{width:980,height:700}});
    const six = await small.newPage();
    const measure = ()=>six.evaluate(async()=>{
      update(["tempo 120","meter 4/4",...[1,2,3,4,5,6].map(i=>trackText("Part"+i).replace("bars 4","bars 4\n    at 0/1 C4:1/1"))].join("\n"));
      select(0,0);
      if ($("chordPanel").hidden) $("chordButton").click();
      document.querySelector('#chordStrip button').click();
      await new Promise(r=>setTimeout(r,300));
      const area=$("timeline").getBoundingClientRect(), lanes=[...document.querySelectorAll("#arr .lane")].map(e=>e.getBoundingClientRect());
      return {whole:lanes.filter(r=>r.bottom<=area.bottom+1).length,peek:lanes.some(r=>r.top<area.bottom-8 && r.bottom>area.bottom+1),
        rows:($("roll").clientHeight-25)/rowHeight,rail:$("aiRail").offsetHeight};
    });
    await six.goto(root);
    const folded = await measure();
    assert(folded.whole===2 && folded.peek && folded.rows>=10 && folded.rail<40,JSON.stringify(folded));
    // 前に自分で高さを決めていれば、その高さのまま開いておく。
    await six.evaluate(()=>localStorage.editorSizes=JSON.stringify({railBottom:130}));
    await six.reload();
    const own = await measure();
    assert(own.rail===130 && own.whole>=1,JSON.stringify(own));
    await small.close();
    const rail = await page.locator("#aiRail").boundingBox();
    for (const id of ["prompt","execute"]) {
      const box = await page.locator("#"+id).boundingBox();
      assert(box && box.y >= rail.y && box.y + box.height <= Math.min(760,rail.y+rail.height),
        id+" must fit inside the bottom AI panel");
    }
    await require("./menu.cjs").press(page,"viewAbove");
    const more = page.locator("[popovertarget=refOverflow]");
    await more.click();
    const menu = page.locator("#refOverflow:popover-open");
    await menu.waitFor();
    for (const width of [980,920]) {
      if (width !== 980) await page.setViewportSize({width,height:760});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const button = await more.boundingBox(), popup = await menu.boundingBox();
      const gap = popup.y - button.y - button.height;
      assert(gap >= 0 && gap <= 8, "menu must open just below the button");
      assert(Math.abs(popup.x + popup.width - button.x - button.width) <= 1, "menu right edge");
      assert(popup.x >= 0 && popup.y >= 0 && popup.x + popup.width <= width && popup.y + popup.height <= 760);
    }
    await page.keyboard.press("Escape");
    await page.setViewportSize({width:1366,height:850});

    const recent = async () => {
      const response = page.waitForResponse("**/songs/list");
      await require("./menu.cjs").press(page,"recent");
      await response;
      await page.waitForFunction(()=>!!$("recentRows").textContent);
    };
    await recent();
    assert.match(await page.innerText("#recentRows"), /最近の曲はありません/);
    await page.keyboard.press("Escape");
    assert(!await page.isVisible("#recentList"));
    const x = (await page.locator("#undo").boundingBox()).x;
    await addNote();
    const melody = await score();
    assert.match(melody,/C4:1\/4/);
    await page.fill("#title","曲");
    assert.equal(await page.innerText("#dirty"),"●");
    const save = async (key="ControlOrMeta+s") => {
      const count = writes.length;
      const response = page.waitForResponse("**/songs/save");
      await page.keyboard.press(key);
      await response;
      await page.waitForFunction(()=>!saving);
      assert.equal(writes.length,count+1);
    };
    await save();
    assert.equal(body,await score());
    assert.equal(writes[0].id,undefined);
    assert.match(await page.innerText("#status"),/最近の曲/);
    assert.equal(await page.textContent("#dirty"),"");
    assert.equal(await page.getAttribute("#title","title"),"C:/Music/曲.theo");
    assert.equal((await page.locator("#undo").boundingBox()).x,x);
    takesFail = true;
    await save();
    await page.waitForFunction(()=>/^保存しました。.*前の形を残せませんでした/.test($("status").textContent));
    takesFail = false;
    assert.equal(writes[1].version,"1");
    assert.equal(writes[1].id,"a");
    await save("ControlOrMeta+Shift+s");
    assert.equal(writes[2].id,undefined);
    // 一時の失敗は、同じ所へもう一度保存できる。
    failure=true;
    const asked=page.locator("dialog.choices[open]");
    const refuse=async()=>{ await page.keyboard.press("ControlOrMeta+s"); await asked.waitFor(); };
    await refuse();
    assert.match(await asked.innerText(),/ほかで変更されました/);
    failure=false;
    const count=writes.length;
    await asked.locator("button").first().click();
    for (let i=0;i<40 && writes.length===count;i++) await page.waitForTimeout(50);
    await page.waitForFunction(()=>!saving);
    assert.equal(writes.length,count+1);
    assert.equal(writes.at(-1).id,"a");
    await page.fill("#title","途中");
    failure=true;
    await refuse();
    await page.keyboard.press("Escape");
    await asked.waitFor({state:"detached"});
    assert.equal(await page.inputValue("#title"),"途中");
    assert.equal(await page.innerText("#dirty"),"●");
    failure=false;
    await click("fresh");
    for(let i=0;i<3;i++){
      await recent();
      assert.equal(await drafts.count(),1);
      assert.equal(await listen.count(),1);
      assert.equal(await listen.innerText(),"▶");
      await drafts.first().click();
      assert.equal(await page.inputValue("#title"),"途中");
      assert.equal(await score(),melody);
      await click("fresh");
    }
    await recent();
    await drafts.first().click();
    await save();
    files=[{id:"a",name:"曲.theo",time:1234567890000},{id:"b",name:"不明.theo",missing:true}];
    await recent();
    await rows.filter({hasText:"不明.theo"}).waitFor();
    assert(await rows.filter({hasText:"不明.theo"}).isDisabled());
    assert.equal(await rows.filter({hasText:/曲\.theo.*開いている曲/}).count(),1);
    assert.equal(await listen.count(),1);
    assert.equal(await drafts.count(),0);
    await page.mouse.click(2,2);
    assert(!await page.isVisible("#recentList"));
    await click("open");
    await page.waitForFunction(()=>activeFile?.version==="opened");
    await save();
    assert.equal(writes.at(-1).version,"opened");
    await click("code");
    await page.fill("#source","未完成");
    await click("revert");
    assert.equal(await page.inputValue("#source"),await score());
    await click("restoreDraft");
    assert.equal(await page.inputValue("#source"),"未完成");
    await click("close");
    await click("fresh");
    await recent();
    await drafts.first().click();
    assert.equal(await page.inputValue("#source"),"未完成");
    await click("close");
    await save();
    await recent();
    assert.equal(await drafts.count(),1);
    await click("closeRecent");
    await click("fresh");
    await page.fill("#title","容量不足");
    await addNote();
    await page.route("**/records/songDrafts",route=>{
      if (route.request().postDataJSON().put) return route.fulfill({status:500,body:"full"});
      return route.continue();
    });
    await click("fresh");
    assert.equal(await page.inputValue("#title"),"Untitled");
    assert.match(await page.innerText("#status"),/保存できませんでした。ディスクの空き.*最近の曲/);
    await recent();
    assert(await page.evaluate(()=>!!temporaryDrafts));
    await drafts.filter({hasText:"容量不足"}).click();
    assert.equal(await page.inputValue("#title"),"容量不足");
    assert.equal(await score(),melody);
    await page.unroute("**/records/songDrafts");
    await page.evaluate(()=>{localStorage.clear()});
    await reload();
    await click("fresh");
    await page.evaluate(text=>{
      songDrafts();
      if (!storeDrafts([])) throw Error("下書きを初期化できません");
      const old={name:"以前の下書き",text,time:1234567890000};
      localStorage.songDrafts=JSON.stringify([old,old,old,{...old,name:"空の曲",text:blank}]);
    },melody);
    await recent();
    assert.equal(await drafts.count(),1);
    assert.equal(await rows.filter({hasText:"空の曲"}).count(),0);
    assert(await page.evaluate(()=>songDrafts().some(d=>d.name==="空の曲" && d.text===blank)));
    await drafts.first().click();
    assert.equal(await score(),melody);
    await recent();
    assert.equal(await drafts.count(),1);
    assert.match(await drafts.innerText(),/以前の下書き.*開いている曲/);
    await click("closeRecent");
    await click("fresh");
    await recent();
    assert.equal(await drafts.count(),1);
    assert.equal(await page.evaluate(()=>songDrafts().filter(d=>d.name==="以前の下書き").length),1);
    await click("closeRecent");
    const roll=await page.locator("#roll").boundingBox();
    assert.match(await page.locator("label:has(#noteLength)").innerText(),/音の長さ/);
    assert.equal(await page.inputValue("#noteLength"),"960");
    await page.mouse.click(roll.x+62,roll.y+roll.height/2);
    const note=page.locator(".note").first();
    const initial=await score();
    assert.equal(await page.evaluate(()=>c.notes[0].len),960);
    const drag=async(resize,cancel)=>{
      const b=await note.boundingBox();
      const start=b.x+(resize?b.width-3:12);
      await page.mouse.move(start,b.y+8);
      await page.mouse.down();
      await page.mouse.move(start+40,b.y+8,{steps:4});
      const moving=await note.boundingBox();
      assert(resize ? moving.width>b.width : moving.x>b.x);
      if(cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
    };
    const depth=await page.evaluate(()=>past.length);
    for(const resize of [true,false]){
      await drag(resize,true);
      assert.equal(await score(),initial);
      assert.equal(await page.evaluate(()=>past.length),depth);
      assert(await page.locator(".note.sel").isVisible());
      assert.equal(await page.inputValue("#noteLength"),"960");
    }
    await drag(true,false);
    assert.equal(await page.inputValue("#noteLength"),"1440");
    await page.mouse.click(roll.x+202,roll.y+roll.height/2+20);
    assert.equal(await page.evaluate(()=>c.notes.at(-1).len),1440);
    await page.selectOption("#snap","1/32");
    assert.equal(await page.inputValue("#noteLength"),"1440");
    await page.evaluate(()=>$("aiMore").open=true);
    await page.selectOption("#engine",{index:0});
    for(const theme of ["","indigo","fire","moon"]){
      await page.evaluate(t=>{document.documentElement.dataset.theme=t},theme);
      const style=await page.evaluate(()=>{
        const field=$("prompt"), css=getComputedStyle(field), input=getComputedStyle($("modelName"));
        return [css.backgroundColor===input.backgroundColor,css.fontFamily===input.fontFamily,
          css.color!==css.backgroundColor,field.offsetHeight<2*parseFloat(css.lineHeight)];
      });
      assert.deepEqual(style,[true,true,true,true],theme);
    }
    await page.evaluate(()=>$("aiMore").open=true);
    await page.selectOption("#engine",{index:1});
    await page.fill("#prompt","途中");
    await page.press("#prompt","Enter");
    assert.equal(await page.inputValue("#prompt"),"途中\n");
    assert(await page.locator("#prompt").evaluate(el=>el.offsetHeight>2*parseFloat(getComputedStyle(el).lineHeight)));
    await page.click(".examples summary");
    await page.locator(".examples button").first().click();
    assert.equal(await page.inputValue("#prompt"),"途中\n");
    await reload();
    assert.equal(await page.evaluate(()=>$("engine").selectedIndex),1);
    assert.deepEqual(await page.locator("#requestTrack span").allTextContents(),["範囲","残すもの"]);
    assert(await page.isVisible("#editScope"));
    await page.evaluate(()=>$("aiMore").open=true);
    await page.selectOption("#engine",{index:0});
    await page.fill("#prompt","音量を65");
    await page.press("#prompt","ControlOrMeta+Enter");
    await page.waitForFunction(()=>original!==null);
    await click("cancel");
    for(const mode of ["gain","pitch"]){
      const before=await score();
      await click("openSoundList");
      await click("soundDetails");
      await page.click('[data-sound="3"]');
      if(!await page.isVisible("#testFactor")) await page.click('[data-sound="3"]');
      await page.selectOption("#testFactor",mode);
      await page.fill("#testAmount","99");
      assert(await page.isDisabled("#chooseSound"));
      await page.fill("#testAmount","-6");
      assert.match(await page.innerText("#chooseSound"),mode==="gain"?/6 dB/:/6半音/);
      await click("chooseSound");
      assert.notEqual(await score(),before);
      await page.keyboard.press("Escape");
      await click("undo");
      assert.equal(await score(),before);
    }
    assert.deepEqual(errors,[]);
    console.log("Workflow UI passed");
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});

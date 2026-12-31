if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright"), assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const fake = require("./net-refs-fake.cjs");
const url = require("./app.cjs").url;

(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    for (const width of [980,1920,1366]) {
      const page = await browser.newPage({viewport:{width,height:width===1920 ? 1080 : 768}});
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on("pageerror",e=>errors.push(e.message));
      const state = await fake(page,{own:3,hold:true});
      state.library.delete("1");
      const file = {id:randomUUID(),name:"小径.theo",version:"1",time:Date.now()};
      let score;
      await page.route("**/songs/**",route=>{
        const path = new URL(route.request().url()).pathname;
        if (path==="/songs/save") {
          const data = route.request().postDataBuffer();
          score = data.subarray(data.indexOf(10)+1).toString();
          return route.fulfill({body:JSON.stringify(file)+"\n"});
        }
        if (path==="/songs/open") return route.fulfill({body:JSON.stringify(file)+"\n"+score});
        if (path==="/songs/list") return route.fulfill({json:[]});
        return route.fallback();
      });
      await page.goto(url);
      await page.evaluate(()=>setSong(blank,"小径"));
      if (width===1366) {
        for (const title of ["参考曲の詳細","残した参考曲を選ぶ"]) {
          await page.keyboard.press("Control+k");
          await page.fill("#commandSearch",title);
          await page.locator("#commandList").getByRole("button",{name:title,exact:true}).click();
          if (title==="残した参考曲を選ぶ") {
            await page.waitForSelector("#refManager:popover-open");
            await page.keyboard.press("Escape");
          }
          await page.waitForSelector("#refLane:not(.deskAway) #referenceDesk");
          assert.equal(await page.locator(".refTabs").isVisible(),false);
          await page.click("#control");
          await page.waitForSelector("#refLane:not(.expanded)",{state:"attached"});
        }
      }
      const bounds = ()=>page.evaluate(()=>["timeline","arr","roll","grid"].map(id=>$(id).getBoundingClientRect().toJSON()));
      // 狭い窓では、参考の欄を開いた時に右へ場所を取る。その後は動かない。
      if (width<1000) {
        await page.evaluate(()=>ViewMenu.showReference());
        await page.waitForSelector(".nrView");
      }
      const before = await fake.settled(page,bounds);
      await page.evaluate(()=>ViewMenu.showReference());
      const first = page.locator(".nrView").first(), query = page.locator(".nrQuery");
      await first.waitFor();
      assert.deepEqual(await bounds(),before);
      assert(await page.evaluate(()=>Array.from(document.querySelectorAll(".nrRow")).every(r=>
        r.scrollWidth<=r.clientWidth && r.querySelector(".nrName").clientWidth>0 &&
        r.querySelector(".nrKeep").getBoundingClientRect().right<=innerWidth)));
      assert(await page.locator(".nrFilters").isVisible());
      assert(await page.evaluate(()=>[...document.querySelectorAll(".nrFilters button")].every(b=>b.scrollWidth<=b.clientWidth)));
      assert.deepEqual(await page.locator(".nrList h4").allTextContents(),["これまでに残した物"]);
      await page.click('.nrFilters button:has-text("絵")');
      assert.equal(await page.locator(".nrRow:visible").count(),1);
      await page.click('.nrFilters button:first-child');
      if (width===1366) {
        await page.locator('.nrRow[data-kind="picture"] .nrView').first().click();
        await page.waitForSelector("#beside img");
        // 絵を出している間は、曲の並びを絵の手前までにする。最後の小節も、下の操作の列も隠れない。
        await page.evaluate(()=>$("timeline").scrollLeft=1e6);
        assert(await page.evaluate(()=>{
          const r = $("beside").getBoundingClientRect(), song = $("songArea").getBoundingClientRect();
          return $("arr").getBoundingClientRect().right<=r.left+1 && r.top>=song.top-1 && r.bottom<=song.bottom+1;
        }));
        await page.evaluate(()=>$("timeline").scrollLeft=0);
        // ピアノロールは動かず、絵を閉じると曲の並びも元の広さに戻る。
        assert.deepEqual((await bounds()).slice(2),before.slice(2));
        await page.click('#beside [aria-label="閉じる"]');
        assert.deepEqual(await bounds(),before);
        assert(await page.locator('.nrRow[data-kind="video"]').count());
      }
      await query.fill("雨の夜");
      await first.waitFor({state:"hidden"});
      assert(!state.calls.some(c=>c.name==="find"));
      await query.press("Enter");
      await first.waitFor();
      await query.press("ArrowDown");
      await page.keyboard.press("Enter");
      const frame = page.frameLocator("#netRefs iframe"), play = frame.locator("button");
      await play.waitFor();
      assert.deepEqual(await bounds(),before);
      assert(await page.locator("#netRefs iframe").evaluate(f=>{
        const r = f.getBoundingClientRect();
        return f.sandbox.contains("allow-popups") && r.width>=200 && r.height>=200 && [1,r.width/2,r.width-1].every(x=>
          [1,r.height/2,r.height-1].every(y=>document.elementFromPoint(r.x+x,r.y+y)===f));
      }));
      // 埋め込みと並びの右端がそろい、開いている一つのボタンは一段で全部読める。
      const line = await page.evaluate(()=>{
        const right = s=>document.querySelector(s).getBoundingClientRect().right;
        const tools = [...document.querySelectorAll(".nrCurrent > .nrTools button")];
        const bar = tools[0].parentElement;
        return {fits:bar.scrollWidth<=bar.clientWidth && tools.length===4,gap:right("#netRefs iframe")-right(".nrRow"),cut:tools.filter(b=>b.scrollWidth>b.clientWidth).map(b=>b.title),
          steps:new Set(tools.map(b=>b.offsetTop)).size};
      });
      assert(line.fits && Math.abs(line.gap)<=1 && !line.cut.length && line.steps===1,width+JSON.stringify(line));
      if (width!==1366) {
        await page.click('.nrHead button[title="閉じる"]:text("×")');
        await page.waitForSelector(".nrCurrent:empty",{state:"attached"});
        state.batch = 16;
        await query.fill("午後の窓");
        await query.press("Enter");
        const views = page.locator(".nrView");
        await views.nth(16).waitFor();
        assert.equal(await first.getAttribute("title"),"午後の窓");
        await views.nth(1).click();
        await play.waitFor();
        const snapshot = ()=>page.evaluate(()=>[
          [...document.querySelectorAll(".nrView")].slice(0,17).map(b=>b.title),
          document.querySelector(".nrHead").textContent,document.querySelector(".nrList").scrollTop,
          document.activeElement.title
        ]);
        await page.locator(".nrHead .nrKeep").focus();
        await page.locator(".nrList").evaluate(el=>el.scrollTop=90);
        const prior = await snapshot();
        assert(prior[2]>0);
        state.words = ["遠い岬","午後"];
        await views.nth(17).waitFor();
        assert.equal(await views.last().getAttribute("title"),"遠い岬");
        assert.deepEqual(await snapshot(),prior);
        await page.waitForResponse(r=>r.url().endsWith("/refs/more"));
        const calls = state.calls.filter(c=>c.name==="own" && c.count===8).map(c=>c.text);
        assert.deepEqual(calls.slice(0,2),["雨の夜","午後の窓"]);
        assert.deepEqual(calls.slice(2).sort(),["午後","遠い岬"]);
        assert.equal(await views.count(),18);
        await page.close();
        continue;
      }
      await play.click();
      const roll = await page.locator("#roll").boundingBox(), notes = await page.evaluate(()=>c.notes.length);
      await page.mouse.click(roll.x+roll.width*.3,roll.y+90);
      await page.waitForFunction(n=>c.notes.length===n+1,notes);
      assert.equal(await play.textContent(),"Ⅱ");
      const star = page.locator(".nrCurrent .nrKeep");
      await star.click();
      await page.waitForSelector('.nrCurrent .nrKeep[aria-pressed=true]');
      await star.click();
      await page.waitForSelector('.nrCurrent .nrKeep[aria-pressed=false]');
      await star.click();
      await page.waitForSelector('.nrCurrent .nrKeep[aria-pressed=true]');
      await page.click('[title="今の所を残す"]');
      await page.fill(".nrNote","雨の音");
      const edited = page.waitForResponse(r=>r.url().endsWith("/refs/change") && r.request().postData().includes("雨の音"));
      await page.press(".nrNote","Tab");
      await edited;
      assert.equal(await page.textContent(".nrMoments button"),"0:12");
      await play.click();
      await page.waitForFunction(()=>document.activeElement.tagName!=="IFRAME");
      await page.keyboard.press("Space");
      await page.waitForFunction(()=>playing);
      await frame.getByText("▶").waitFor();
      await page.keyboard.press("Space");
      await page.waitForFunction(()=>!playing);
      await page.click('.nrCurrent [title="その他"]');
      await page.click('[title="自分の曲と一緒に鳴らす"]');
      await play.click();
      await page.click("#play");
      await page.waitForFunction(()=>playing);
      await page.waitForTimeout(250);
      assert.equal(await play.textContent(),"Ⅱ");
      await page.evaluate(()=>{stop(); referencePanel(false);});
      await page.waitForFunction(()=>!$("refLane").classList.contains("expanded"));
      await page.evaluate(()=>ViewMenu.showReference());
      await frame.getByText("▶").waitFor();
      assert.deepEqual(await bounds(),before);
      await page.click('.nrProgress button');
      await query.fill("もっと静かなの");
      await query.press("Enter");
      await first.waitFor();
      assert.equal(state.calls.filter(c=>c.name==="find").at(-1).after,1);
      await page.click('.nrSearch [title="戻る"]');
      assert.equal(await query.inputValue(),"雨の夜");
      await first.focus();
      await page.locator(".nrRow .nrSimilar").first().click();
      await first.waitFor();
      assert.equal(state.calls.filter(c=>c.name==="find").at(-1).text,"「静かなピアノ」に似た物");
      await page.click('.nrSearch [title="戻る"]');
      await first.click({button:"right"});
      await page.click("#callout button");
      await page.waitForSelector("#callout button:text('戻す')");
      await page.click("#callout button");
      await page.waitForSelector(".nrRow .nrKeep[aria-pressed=true]");
      assert.deepEqual(await bounds(),before);
      await page.evaluate(()=>saveSong(false));
      assert(score && !score.includes("雨の音") && !score.includes("example.com"));
      await page.evaluate(()=>setSong(blank,"Untitled"));
      await page.waitForSelector(".nrRow .nrKeep[aria-pressed=false]");
      await query.fill("静かなピアノ");
      await first.waitFor();
      assert.equal(await page.locator('.nrRow .nrKeep[aria-pressed=true]').count(),0);
      await query.press("Enter");
      await page.waitForSelector(".nrProgress button[title='止める']");
      await page.waitForFunction(()=>document.querySelectorAll(".nrRow").length>1);
      await query.fill("静かなピアノ");
      state.problem = "offline";
      await query.press("Enter");
      await page.waitForSelector(".nrProgress span:text('つながりません')");
      assert(await page.evaluate(()=>document.querySelector(".nrProgress").getBoundingClientRect().top>=
        document.querySelector(".nrList").getBoundingClientRect().bottom));
      const kept = await first.elementHandle(), failed = state.calls.filter(c=>c.name==="find").at(-1);
      assert(failed.after);
      state.problem = null;
      await page.click('.nrProgress [title="もう一度"]');
      await page.waitForFunction(()=>document.querySelectorAll(".nrRow").length>1);
      assert.deepEqual(state.calls.filter(c=>c.name==="find").at(-1),failed);
      assert(await first.evaluate((el,old)=>el===old,kept));
      await page.click('.nrSearch [title="戻る"]');
      assert(await page.locator(".nrRow").count()>1);
      // AIの枠が切れていても、手元の物とAIを使わない検索の結果は並び、戻る時刻は下に出る。
      const at = Math.floor(Date.now()/1000)+6*86400;
      Object.assign(state,{problem:"limit:"+at,found:true,hold:false});
      const typed = page.waitForResponse(r=>r.url().endsWith("/refs/own") && r.request().postDataJSON().text==="静かなピアノ");
      await query.fill("静かなピアノ");
      await typed;
      // 前の検索の並びが、残した物だけの並びに替わってから数える。
      await page.waitForFunction(()=>document.querySelectorAll(".nrRow").length===1);
      const lines = ()=>page.locator(".nrRow .nrName span").allTextContents(), mine = await lines();
      assert(mine.length>0);
      await query.press("Enter");
      await page.waitForSelector('.nrProgress [title="もう一度"]');
      assert.equal(await page.innerText(".nrProgress span"),await page.evaluate(at=>codexFailure("limit:"+at),at));
      assert.match(await page.innerText(".nrProgress span"),/^利用上限に達しました。再開予定　\d+月\d+日 \d\d:\d\d$/);
      assert(await page.locator(".nrProgress span").evaluate(n=>n.scrollWidth<=n.clientWidth),"戻る時刻が途中で切れる");
      const shown = await lines();
      assert(shown.length>mine.length);
      assert.deepEqual(shown.slice(0,mine.length),mine);
      const [bar,rowsBox,lastRow] = await page.evaluate(()=>{
        const list = document.querySelector(".nrList");
        list.scrollTop = list.scrollHeight;
        return [document.querySelector(".nrProgress"),list,[...document.querySelectorAll(".nrRow")].at(-1)].map(n=>n.getBoundingClientRect().toJSON());
      });
      assert(bar.top>=rowsBox.bottom && lastRow.bottom<=bar.top+1);
      assert.equal(await page.locator("#callout:popover-open").count(),0);
      Object.assign(state,{problem:null,found:false,hold:true});
      await query.fill("ピアノ");
      await first.waitFor();
      await page.evaluate(id=>loadSong(id),file.id);
      await page.waitForSelector(".nrRow .nrKeep[aria-pressed=true]");
      assert.equal(await page.locator("#netRefs iframe").count(),0);
      assert(await page.evaluate(()=>personalRecords.value("codex","netRefs",draftKey).some(r=>r.text==="雨の音")));
      // 既存の二つの保管先に入れた資料を、同じ並びから開く。
      await page.evaluate(async()=>{
        await ReferenceScore.keep("小径の譜面",src);
        const wav = await request("wav",model.plan);
        await ReferenceDesk.open(new File([wav],"小径の音.wav"));
      });
      await page.locator("#waveform").scrollIntoViewIfNeeded();
      const wave = await page.locator("#waveform").boundingBox();
      await page.mouse.move(wave.x+wave.width*.1,wave.y+20);
      await page.mouse.down();
      await page.mouse.move(wave.x+wave.width*.7,wave.y+20,{steps:4});
      await page.mouse.up();
      await page.click("#keepRange");
      const range = page.getByLabel("範囲の名前",{exact:true});
      await range.fill("木陰");
      await range.press("Enter");
      await page.waitForFunction(()=>ReferenceDesk.rows().some(r=>r.medium==="audio" && r.title.includes("小径の音")));
      for (const name of ["小径の譜面","小径の音"]) {
        await query.fill(name);
        await page.locator(".nrView",{hasText:name}).first().click();
        await page.waitForFunction(name=>$("refTrack").textContent.includes(name),name);
      }
      state.problem = null;
      state.deny = true;
      await query.fill("https://example.com/91");
      await query.press("Enter");
      await page.waitForSelector('.nrCurrent [title="水辺文庫で開く"]');
      assert.equal(await page.locator("#netRefs iframe").count(),0);
      state.deny = false;
      state.delay = 450;
      await query.fill("前の言葉");
      const slow = page.waitForRequest(r=>r.url().endsWith("/refs/more"));
      await query.press("Enter");
      await slow;
      state.delay = 0;
      await query.fill("次の言葉");
      await query.press("Enter");
      await first.waitFor();
      const names = await page.locator(".nrView").allTextContents();
      await page.waitForTimeout(550);
      assert.deepEqual(await page.locator(".nrView").allTextContents(),names);
      if (width===1366) {
        const notes = [];
        for (let i=0;i<32;i++) notes.push(0,144,60,90,96,128,60,0);
        notes.push(0,255,47,0);
        const buffer = Buffer.from([...Buffer.from("MThd"),0,0,0,6,0,0,0,1,0,96,
          ...Buffer.from("MTrk"),0,0,notes.length>>8,notes.length&255,...notes]);
        await page.setInputFiles(".nrSearch input[type=file]",{name:"試聴.mid",mimeType:"audio/midi",buffer});
        await page.waitForFunction(()=>$("refTrack").textContent.includes("試聴") && !document.querySelector(".nrQuery").value);
        await page.click("#listen");
        await page.waitForFunction(()=>audition && $("waveform").heardReference(performance.now())?.seconds>.2);
        state.library.set("950",{id:"950",medium:"page",title:"行き先なし",kept:true});
        await query.fill("行き先なし");
        const missing = page.locator(".nrView",{hasText:"行き先なし"});
        await missing.waitFor();
        assert(await missing.evaluate(el=>{
          const r=el.closest(".nrRow").getBoundingClientRect();
          return r.top>=document.querySelector(".nrQuery").getBoundingClientRect().bottom &&
            r.bottom<=Math.min(innerHeight,$("refLane").getBoundingClientRect().bottom);
        }));
        await missing.click();
        await page.getByText("開けるリンクがありません",{exact:true}).waitFor();
        const at = await page.evaluate(()=>$("waveform").heardReference(performance.now()).seconds);
        await page.waitForFunction(t=>audition && $("waveform").heardReference(performance.now())?.seconds>t+.15,at);
        await query.fill("");
        await query.blur();
        const normal = () => page.evaluate(()=>document.querySelector(".nrList").getBoundingClientRect().top >=
          $("referenceDesk").getBoundingClientRect().bottom);
        assert(await normal());
        await query.focus();
        await page.locator(".nrView",{hasText:"小径の音"}).first().click();
        await page.waitForFunction(()=>$("refTrack").textContent.includes("小径の音"));
        assert(await normal());
      }
      if (width===1366) {
        // 探し始めた直後のSpaceは曲へ効き、検索は続く。参考を鳴らすと自分の曲は止まる。
        await page.evaluate(()=>{ if (!loop) $("loop").click(); });
        state.hold = true;
        await query.fill("波の音");
        await query.press("Enter");
        await page.keyboard.press("Space");
        await page.waitForFunction(()=>playing);
        assert.equal(await query.inputValue(),"波の音");
        await page.getByTitle("止める",{exact:true}).waitFor();
        await page.locator(".nrRow[data-kind=music] .nrView").first().waitFor();
        state.hold = false;
        await page.locator(".nrRow[data-kind=music] .nrView").first().click();
        await frame.getByText("Ⅱ").waitFor();
        assert(await page.evaluate(()=>playing));
        await page.click('.nrCurrent [title="その他"]');
        await page.click('[title="自分の曲と一緒に鳴らす"]');
        await frame.locator("button").evaluate(()=>{ play(false); play(true); });
        await page.waitForFunction(()=>!playing);
        // 残した所は、メモを直しても時刻の順のまま。
        for (const at of [40,3]) {
          await page.evaluate(at=>document.querySelector("#netRefs iframe").contentWindow.postMessage(JSON.stringify({method:"setCurrentTime",value:at}),"*"),at);
          await page.waitForTimeout(150);
          await page.click('[title="今の所を残す"]');
          await page.waitForFunction(n=>[...document.querySelectorAll(".nrMoments button")].some(b=>b.textContent===n),"0:"+String(at).padStart(2,"0"));
        }
        assert.deepEqual(await page.locator(".nrMoments button").allTextContents(),["0:03","0:40"]);
        // ニコニコはlocalhostの名のページを挟み、一押しで鳴り、時刻が取れ、自分の曲と重ならない。
        const made = "sm0"; // 無い番号
        state.library.set("960",{id:"960",medium:"video",title:"砂の時計",kept:true,url:"https://example.com/960",embed:`https://embed.nicovideo.jp/watch/${made}`});
        await query.fill("砂の時計");
        await page.locator(".nrView",{hasText:"砂の時計"}).first().click();
        const nico = frame.frameLocator("iframe");
        await nico.getByText("Ⅱ").waitFor();
        await page.click('[title="今の所を残す"]');
        await page.waitForFunction(()=>document.querySelector(".nrMoments button")?.textContent==="0:07");
        await page.click("#play");
        await nico.getByText("▶").waitFor();
        await nico.locator("button").evaluate(()=>onmessage({data:{eventName:"play"}}));
        await page.waitForFunction(()=>!playing);
        // 混んでいて届かない絵がある時は、並びを残したまま、訳と「もう一度」を下に出す。
        Object.assign(state,{problem:"busy",found:true});
        await query.fill("鳥の影");
        await query.press("Enter");
        await page.getByText("混んでいて届かない絵があります",{exact:true}).waitFor();
        const again = page.getByRole("button",{name:"もう一度",exact:true});
        await again.waitFor();
        if (process.env.THEORENONE_SHOTS) await page.screenshot({path:process.env.THEORENONE_SHOTS+"/busy.png"});
        const held = await page.locator(".nrView").count();
        assert(held>0);
        Object.assign(state,{problem:null,found:false});
        await again.click();
        await again.waitFor({state:"hidden"});
        assert(await page.locator(".nrView").count()>=held);
        // 始まりを番地で渡せないサイトでも、前の所から鳴る。
        state.library.set("962",{id:"962",medium:"song",title:"霧の笛",kept:true,at:21,url:"https://example.com/962",embed:"https://w.soundcloud.com/?url=962"});
        await query.fill("霧の笛");
        await page.locator(".nrView",{hasText:"霧の笛"}).first().click();
        await frame.getByText("21000").waitFor();
        // 鳴り始める前に残した所を押しても、そこから鳴る。
        const kept = (id,title,embed,at)=>{
          state.library.set(id,{id,medium:"song",title,kept:true,url:"https://example.com/"+id,embed});
          state.details.set(id,{seen:0,moments:[{at,text:""}]});
        };
        kept("963","霜の笛","https://w.soundcloud.com/?slow",33);
        await query.fill("霜の笛");
        await page.locator(".nrView",{hasText:"霜の笛"}).first().click();
        await page.locator(".nrMoments button",{hasText:"0:33"}).click();
        await frame.getByText("33000").waitFor();
        // 試聴が終わった後でも、残した所から鳴る。
        kept("964","露の笛","https://open.spotify.com/",12);
        await query.fill("露の笛");
        await page.locator(".nrView",{hasText:"露の笛"}).first().click();
        await frame.getByText("止まる 30").waitFor();
        await page.click("#play");
        await page.waitForFunction(()=>playing);
        await page.waitForTimeout(400);
        await page.locator(".nrMoments button",{hasText:"0:12"}).click();
        await page.waitForFunction(()=>!playing);
        await frame.getByText(/鳴る 1[2-5]/).waitFor();
        // 後から届いた物でも、中で鳴らせる曲は、鳴らせない曲より上に入る。
        await page.mouse.move(400,700);
        Object.assign(state,{batch:20,hold:false,fit:null,offset:0});
        await page.route("**/refs/more",async route=>{
          const data = route.request().postDataJSON(), song = (id,embed)=>({title:id,author:"空井 岳",site:"音箱",medium:"song",cover:"",url:"https://example.com/"+id,embed});
          const plain = song("先の曲",""), whole = song("後の曲","https://player.vimeo.com/video/1");
          const list = [plain,whole].slice(0,Math.min(data.fit+1,2));
          await route.fulfill({json:{rows:data.seen ? [] : [plain],fit:list.slice(data.fit),words:[],changed:[],seconds:1,doing:{},done:data.fit>=2}});
        });
        await query.fill("順の確かめ");
        await query.press("Enter");
        await page.waitForFunction(()=>[...document.querySelectorAll(".nrView")].slice(0,2).map(b=>b.title).join()==="後の曲,先の曲");
        await page.unroute("**/refs/more");
        // 大きな絵を読んでいる間は＋が薄く、二度押しても一度だけ残る。
        let asked = 0;
        await page.route("**/refs/keep",async route=>{
          asked++;
          await new Promise(resolve=>setTimeout(resolve,500));
          await route.fallback();
        });
        const plus = page.locator(".nrRow",{hasText:"先の曲"}).locator(".nrKeep");
        await plus.click();
        assert.equal(await plus.getAttribute("aria-busy"),"true");
        await plus.click();
        await page.waitForFunction(()=>[...document.querySelectorAll(".nrRow")].some(r=>r.textContent.includes("先の曲") &&
          r.querySelector('.nrKeep[aria-pressed="true"][aria-busy="false"]')));
        await page.waitForTimeout(100);
        assert.equal(asked,1);
        assert.equal(await page.evaluate(()=>new Set(netRefs.ids()).size===netRefs.ids().length),true);
        await page.unroute("**/refs/keep");
        // 時刻を教えないサイトは、打ち込む形が欄に見える。
        state.library.set("961",{id:"961",medium:"song",title:"貝の歌",kept:true,url:"https://fiction.bandcamp.com/",embed:""});
        state.embed = "https://bandcamp.com/EmbeddedPlayer/track=1/size=large/transparent=true/";
        await query.fill("貝の歌");
        await page.locator(".nrView",{hasText:"貝の歌"}).first().click();
        await page.waitForSelector("#netRefs iframe");
        assert(await page.locator("#netRefs iframe").evaluate(f=>f.src.includes("/artwork=small/tracklist=false/")));
        await page.click('[title="今の所を残す"]');
        assert.equal(await page.getAttribute(".nrTime","placeholder"),"1:23");
        assert.equal(await page.textContent(".nrTimeLine"),"時刻");
        // 「…」は上に重なり、下の物を動かさない。外を押すと閉じる。
        const under = ()=>page.evaluate(()=>[".nrMoments",".nrFilters"].map(s=>document.querySelector(s).getBoundingClientRect().top));
        const places = await under();
        await page.click('.nrCurrent [title="その他"]');
        const menu = page.locator(".nrMenu button");
        await menu.waitFor();
        assert.deepEqual(await under(),places);
        assert.equal((await menu.textContent()).trim(),"自分の曲と一緒に鳴らす");
        assert.equal(await menu.getAttribute("aria-pressed"),"false");
        assert(await menu.evaluate(b=>{ const r=b.getBoundingClientRect(); return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===b && r.right<=innerWidth; }));
        await page.click(".nrHead .nrName");
        await menu.waitFor({state:"hidden"});
      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
    console.log("net references OK");
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });

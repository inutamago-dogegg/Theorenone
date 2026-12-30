if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright"), assert = require("node:assert/strict");
const fake = require("./net-refs-fake.cjs"), url = require("./app.cjs").url;
const folder = process.env.THEORENONE_SHOTS;

(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    // 写真を撮る時は、写真のある場面だけを一つずつ。同時に開くと、下書きの注意が写る。
    for (const kinds of folder ? [[false],[true]] : [[false,true]])
    await Promise.all(kinds.map(async wide=>{
    for (const width of [1366,980])
    for (const action of ["auto","hover","none",...(width===980 || folder ? [] : ["scroll","open","keep",...(wide ? ["select"] : [])])]) {
      const page = await browser.newPage({viewport:{width,height:768},deviceScaleFactor:folder ? 2 : 1});
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on("pageerror",e=>errors.push(e.message));
      const state = await fake(page,{own:1,batch:25,count:40,hold:true,broken:[1,2],empty:[3,4,5,7]});
      const shot = async name=>{
        if (!folder) return;
        const file = name+(wide ? "-wide" : "")+(width===980 ? "-980" : "")+".png";
        await page.screenshot({path:require("node:path").join(folder,file)}).catch(e=>console.warn(e.message));
      };
      await page.goto(url,{timeout:30000});
      await page.evaluate(()=>{ setSong(blank,"小径"); ViewMenu.showReference(); });
      await page.waitForSelector(".nrView");
      const bounds = ()=>page.evaluate(()=>["timeline","arr","roll","grid"].map(id=>{
        const el = $(id);
        return [el.getBoundingClientRect().toJSON(),el.scrollLeft,el.scrollTop];
      }));
      const before = await fake.settled(page,bounds);
      if (wide) await page.click('[title="一覧を開く"]');
      const query = page.locator(".nrQuery"), fit = page.locator(".nrFit");
      const box = page.locator(wide ? ".nwGrid" : ".nrList");
      const item = i=>wide ? page.locator('.nwCard[data-index="'+i+'"]') : page.locator(".nrRow").nth(i);
      const view = i=>item(i).locator(wide ? ".nwView" : ".nrView");
      const enter = async text=>{
        if (text) await query.fill(text);
        const response = page.waitForResponse(r=>r.url().endsWith("/refs/find"));
        await query.press("Enter");
        return (await (await response).json()).find;
      };
      const find = ()=>state.calls.filter(c=>c.name==="find").at(-1);
      const check = async ()=>{
        assert.deepEqual(await bounds(),before);
        assert(await box.evaluate(el=>el.scrollWidth<=el.clientWidth));
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
          [...document.querySelectorAll(".nwBar,.nrRow")].every(el=>el.scrollWidth<=el.clientWidth)));
      };
      await page.mouse.move(0,0);
      await enter("静かなピアノ");
      await page.waitForFunction(()=>document.querySelectorAll(".nrRow").length===25);
      await view(2).waitFor();
      if (action==="none") {
        state.hold = false;
        await page.waitForSelector(".nrRow:nth-child(40)",{state:"attached"});
        assert(await fit.isHidden());
        for (const i of [2,7]) {
          await view(i).click();
          await page.waitForSelector(".nrCurrent .nrPicture.nrNone");
          assert.equal(await page.textContent(".nrPicture"),"水辺文庫");
          await view(i).locator(wide ? ".nwNone" : ".nrNone").waitFor();
          if (!wide) {
            const r = await view(i).locator(".nrNone").boundingBox();
            assert.deepEqual([r.width,r.height],[36,36]);
            assert.equal(await view(i).locator(".nrNone svg").count(),1);
            assert.equal(await view(i).locator(".nrNone").textContent(),"");
          }
          assert(await page.evaluate(()=>![...document.images].some(img=>img.offsetWidth && img.complete && !img.naturalWidth)));
          if (i===2) await shot("no-picture");
        }
        await check();
        const title = await view(7).getAttribute("title"), text = "「"+title+"」に似た物";
        state.problem = "offline";
        await page.click(".nrCurrent .nrSimilar");
        await page.waitForSelector('.nrProgress [title="もう一度"]');
        const like = find().like;
        assert.equal(like.url,"https://example.com/8");
        assert.equal(find().text,text);
        assert.equal(await query.inputValue(),text);
        assert(state.calls.some(c=>c.name==="own" && c.text===like.author));
        state.problem = null;
        await page.click('.nrProgress [title="もう一度"]');
        await view(0).waitFor();
        assert.deepEqual(find().like,like);
        await enter();
        assert.deepEqual(find().like,like);
        await enter("別の題");
        assert(!("like" in find()));
        await page.click(':is(.nrSearch,.nwBar) [title="戻る"]');
        assert.equal(await query.inputValue(),text);
        await query.click();
        await page.locator(".nrHistory button").filter({hasText:text}).first().click();
        assert.equal(await query.inputValue(),text);
        const id = await enter("朝の曲");
        await page.evaluate(()=>setSong(blank,"朝"));
        await page.waitForFunction(()=>!document.querySelector(".nrQuery").value);
        await enter("夕方");
        assert.equal(find().after,id);
        assert(!("like" in find()));
      } else {
        if (action==="hover") await view(1).hover();
        if (action==="scroll") await box.evaluate(el=>el.scrollTop=el.scrollHeight);
        if (action==="open") await view(2).click();
        if (action==="keep") await item(4).locator(".nrKeep").click();
        if (action==="select") await item(0).locator(".nwMark").click();
        if (action==="keep") await item(4).locator('[aria-pressed=true]').waitFor();
        // 見えている行が全部、同じ場所で、同じ「+」を押せること。下のボタンに場所を譲る一行だけは除く。
        const position = ()=>box.evaluate(el=>{
          const b = el.getBoundingClientRect();
          return [...el.querySelectorAll(".nrRow,.nwCard")].map(node=>{
            const r = node.getBoundingClientRect(), k = node.querySelector(".nrKeep")?.getBoundingClientRect();
            if (r.bottom<=b.top || r.top>=b.bottom || r.bottom>innerHeight-90) return null;
            const hit = k ? document.elementFromPoint(k.x+k.width/2,k.y+k.height/2) : null;
            return [node.firstChild.title,r.top,k ? !!hit?.closest(".nrKeep") : null];
          }).filter(Boolean);
        });
        const old = await fake.settled(page,position);
        state.fit = [4,35,0];
        if (action!=="auto") {
          await fit.waitFor();
          assert.equal(await fit.textContent(),"合う物3件を上へ");
          assert(old.length>2);
          assert.deepEqual(await position(),old);
          await check();
          if (action==="hover") {
            await shot("fit-button");
            state.fit = null;
            await enter("別の物");
            assert(await fit.isHidden());
            await page.click(':is(.nrSearch,.nwBar) [title="戻る"]');
            await fit.waitFor();
          }
          await fit.click();
        }
        await page.waitForFunction(()=>document.querySelector(".nrView")?.title==="夕方の渡し船");
        assert(await fit.isHidden());
        assert.equal(await box.evaluate(el=>el.scrollTop),0);
        for (const [i,title] of ["夕方の渡し船","薄明かり　遠い岬","静かなピアノ","遠い岬"].entries())
          assert.equal(await view(i).getAttribute("title"),title);
        if (action==="select") await item(2).locator(".nwMark[aria-pressed=true]").waitFor();
        if (action==="keep") await item(0).locator(".nrKeep[aria-pressed=true]").waitFor();
        if (action==="open") assert.match(await page.textContent(".nrCurrent .nrName"),/午後の窓/);
        if (action==="scroll") {
          // 見始めた後なら、増えた分もボタンで知らせ、押すと先頭に出す。
          state.fit = [4,35,0,6];
          await fit.waitFor();
          assert.equal(await fit.textContent(),"合う物1件を上へ");
          assert.equal(await view(0).getAttribute("title"),"夕方の渡し船");
          await fit.click();
          await page.waitForFunction(()=>document.querySelector(".nrView").title==="小さな坂");
          assert.equal(await view(1).getAttribute("title"),"夕方の渡し船");
        }
        if (action==="hover") {
          await enter("続き");
          assert.equal(find().after,1);
        }
        if (action==="auto") {
          await shot("fit-raised");
          // 後から見つけた物は、前の合う物のすぐ後へ足す。
          state.fit = [4,35,0,6,37];
          await page.waitForFunction(()=>document.querySelectorAll(".nrView")[3]?.title==="小さな坂");
          assert.equal(await view(4).getAttribute("title"),"雪の駅　遠い岬");
          assert.equal(await view(0).getAttribute("title"),"夕方の渡し船");
          assert(await fit.isHidden());
          state.changed = [{at:4,near:"夕暮れ"}];
          state.hold = false;
          await page.waitForFunction(()=>document.querySelectorAll(".nrRow").length===40);
          assert(state.calls.some(c=>c.name==="more" && c.fit===3));
          assert.match(await page.textContent(".nrRow:first-child"),/夕暮れ/);
          assert.equal(await page.locator(".nrView").last().getAttribute("title"),"風の通り道　遠い岬");
        }
        await check();
      }
      assert.deepEqual(errors,[]);
      // 通信を差し替えたまま閉じると、Playwrightが閉じ終わらないことがある。
      await page.unrouteAll({behavior:"wait"});
      await page.close();
    }
    }));
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

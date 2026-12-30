if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright"), assert = require("node:assert/strict");
const fake = require("./net-refs-fake.cjs"), url = require("./app.cjs").url;

(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    for (const [width,own] of [[980,300],[1920,300],[1366,300],[1366,5000]]) {
      const page = await browser.newPage({viewport:{width,height:width===1920 ? 1080 : 768}});
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on("pageerror",e=>errors.push(e.message));
      const state = await fake(page,{own});
      state.library.get("1").site = "空の棚";
      if (own===300) state.library.get("298").cover = "";
      if (width===1366 && own===300) Object.assign(state.library.get("300"),{url:"",embed:""});
      await page.goto(url);
      await page.evaluate(()=>{ setSong(blank,"小径"); ViewMenu.showReference(); });
      const opener = page.locator(':is(.nrSearch,.nwBar) [title="一覧を開く"]');
      await page.waitForSelector(".nrView");
      const query = page.locator(".nrQuery");
      await query.focus();
      await page.evaluate(()=>{
        $("roll").scrollTop = 240;
        $("arr").scrollLeft = 60;
      });
      const bounds = ()=>page.evaluate(()=>["timeline","arr","roll","grid"].map(id=>{
        const el = $(id);
        return [el.getBoundingClientRect().toJSON(),el.scrollLeft,el.scrollTop,selected,[...noteGroup]];
      }));
      const before = await fake.settled(page,bounds), grid = page.locator(".nwGrid");
      const card = i=>page.locator('.nwCard[data-index="'+i+'"]');
      const action = title=>page.locator('.nwBar [title="'+title+'"]');
      const count = async n=>page.waitForFunction(n=>document.querySelectorAll(".nwCard.selected").length===n,n);
      const bounded = async ()=>{
        assert(await page.locator("#netRefsWide *").count()<400);
        assert(await page.evaluate(()=>[document.querySelector(".nwBar"),document.querySelector(".nwGrid")].every(el=>
          el.clientWidth>=300 && el.scrollWidth<=el.clientWidth)));
        // 右の列に物があればその手前まで、なければ右端まで使う。
        await page.waitForFunction(()=>{
          const side = $("refLane").getBoundingClientRect(), right = $("netRefsWide").getBoundingClientRect().right;
          const shown = [document.querySelector("#netRefs .nrCurrent"),$("referenceDesk")].some(node=>node?.offsetHeight);
          return Math.abs(right-(shown ? side.left : side.right))<=1;
        });
      };
      let start = Date.now();
      await opener.click();
      await card(0).waitFor();
      const open = Date.now()-start;
      assert.equal(await page.locator(".nrRow:visible").count(),0);
      await page.waitForFunction(()=>new Set([...document.querySelectorAll(".nwView img")].filter(i=>i.naturalWidth)
        .map(i=>i.naturalWidth/i.naturalHeight)).size===3);
      assert(await grid.evaluate(el=>{
        const ends = new Map();
        for (const card of el.querySelectorAll(".nwCard")) {
          const r = card.getBoundingClientRect(), img = card.querySelector("img,video,.nwNone").getBoundingClientRect();
          if (r.width<99.9 || Math.abs(img.width-r.width)>.1) return false;
          ends.set(r.top,Math.max(ends.get(r.top) || 0,r.right));
        }
        return ends.size>1 && [...ends.values()].every(x=>Math.abs(x-el.getBoundingClientRect().left-el.clientWidth+4)<1);
      }));
      // 絵の無い物は、灰色の空きにせずサイトの名前を出す。
      if (own===300) assert.equal(await card(2).locator(".nwNone").textContent(),state.library.get("298").site);
      await bounded();
      assert.deepEqual(await bounds(),before);
      if (width===1366) {
        start = Date.now();
        await grid.evaluate(el=>el.scrollTop=el.scrollHeight);
        await card(own-1).waitFor();
        assert.equal(state.calls.filter(c=>c.name==="own" && c.ratios).length,1);
        const scroll = Date.now()-start;
        await bounded();
        assert(!await card(0).count());
        const topIndex = await grid.evaluate(el=>Number([...el.querySelectorAll(".nwCard")].find(c=>
          c.getBoundingClientRect().bottom>el.getBoundingClientRect().top).dataset.index));
        await page.setViewportSize({width:1190,height:768});
        await page.waitForFunction(i=>{
          const c = document.querySelector('.nwCard[data-index="'+i+'"]'), r = document.querySelector(".nwGrid").getBoundingClientRect();
          return c && c.getBoundingClientRect().bottom>r.top && c.getBoundingClientRect().top<r.bottom;
        },topIndex);
        await page.setViewportSize({width,height:768});
        assert(state.calls.filter(c=>c.name==="own").every(c=>c.count<=300));
        const search = page.getByPlaceholder("参考を探す");
        start = Date.now();
        await search.fill("静かなピアノ");
        await card(0).getByText(/静かなピアノ/).waitFor();
        console.log({own,open,scroll,filter:Date.now()-start,unit:"ms"});
        await bounded();
        await search.fill("");
        await card(0).getByText(own===300 ? /風の通り道/ : /雲の間/).waitFor();
        const choice = name=>page.locator('.nwBar select[aria-label="'+name+'"]');
        const site = choice("サイト"), tool = choice("残したツール");
        await site.selectOption("空の棚");
        await card(0).getByText(/静かなピアノ/).waitFor();
        assert.equal(await page.locator(".nwCard").count(),1);
        await site.selectOption("水辺文庫");
        await tool.selectOption("音箱");
        await choice("種類").selectOption("picture");
        await page.waitForFunction(()=>[...document.querySelectorAll(".nwView img")].length>0 &&
          [...document.querySelectorAll(".nwView img")].every(img=>Number(new URL(img.src).pathname.split("/").pop())%10===3));
        assert.equal(await site.inputValue(),"水辺文庫");
        assert.equal(await tool.inputValue(),"音箱");
        await site.selectOption("");
        await tool.selectOption("");
        await choice("種類").selectOption("");
        await card(0).getByText(own===300 ? /風の通り道/ : /雲の間/).waitFor();
        await card(0).locator(".nwMark").click();
        await card(3).locator(".nwView").click({modifiers:["Shift"]});
        await count(4);
        await card(2).locator(".nwView").click({modifiers:["ControlOrMeta"]});
        await count(3);
        await action("この曲に入れる").click();
        await page.waitForFunction(()=>netRefs.ids().length===3);
        await action("この曲で使う物").click();
        await page.waitForFunction(()=>document.querySelectorAll(".nwCard").length===3);
        await action("この曲で使う物").click();
        await card(5).waitFor();
        const r = await grid.boundingBox();
        await page.mouse.move(r.x+1,r.y+1);
        await page.mouse.down();
        await page.mouse.move(r.x+85,r.y+75,{steps:4});
        await page.mouse.up();
        await count(1);
        await action("タグを付ける").click();
        await page.getByPlaceholder("タグ",{exact:true}).fill("夜");
        await page.getByPlaceholder("タグ",{exact:true}).press("Enter");
        await count(0);
        assert.deepEqual(state.details.get(String(own)).tags,["夜"]);
        for (const key of [true,false]) {
          await grid.focus();
          await page.keyboard.press("Control+a");
          await action("資料から消す").click();
          await page.waitForSelector("#callout button:text('戻す')");
          assert.equal(state.hidden.size,own);
          if (key) await page.keyboard.press("Control+z");
          else await page.click("#callout button");
          await card(0).waitFor();
          assert.equal(state.hidden.size,0);
        }
        await grid.focus();
        await page.keyboard.press("Space");
        await page.waitForFunction(()=>playing);
        await page.keyboard.press("Space");
        await page.waitForFunction(()=>!playing);
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("Enter");
        await page.waitForSelector(".nrCurrent .nrName");
        await card(4).locator(".nwView").click();
        const play = page.frameLocator("#netRefs iframe").locator("button");
        await play.click();
        assert.equal(await play.textContent(),"Ⅱ");
        if (own===300) {
          await card(0).locator(".nwView").click();
          await page.getByText("開けるリンクがありません",{exact:true}).waitFor();
          assert.equal(await play.textContent(),"Ⅱ");
        }
        await query.fill("雨の庭");
        await card(0).getByText(/雨の庭/).waitFor();
        assert.equal(await play.textContent(),"Ⅱ");
        await action("その他").click();
        await page.click('.nwMenu [title="ブラウザーから残せるようにする"]');
        await page.waitForSelector(".nwMenu div:not([hidden])");
        state.browsers = ["Edge"];
        await page.waitForSelector(".nwMenu span:text('✓')");
        await page.click('.nwMenu [title="外す"]');
        await page.waitForSelector(".nwMenu span:empty",{state:"attached"});
        await action("その他").click();
        const next = page.waitForResponse(r=>r.url().endsWith("/refs/browser"));
        await action("その他").click();
        await next;
      }
      await page.keyboard.press("Escape");
      await grid.waitFor({state:"hidden"});
      if (own===5000) {
        const calls = ()=>state.calls.filter(c=>c.name==="browser").length;
        const last = calls();
        await page.waitForTimeout(3200);
        assert.equal(calls(),last);
      }
      assert(await query.evaluate(el=>el===document.activeElement));
      assert.deepEqual(await bounds(),before);
      await opener.click();
      await opener.click();
      await grid.waitFor({state:"hidden"});
      await opener.click();
      await action("閉じる").click();
      if (width!==1920 && own===300) {
        state.offset = own;
        state.hold = true;
        await opener.click();
        assert.equal(await page.locator('input[aria-label="参考を探す"]:visible').count(),1);
        assert.equal(await page.locator("#netRefs > :not(.nrCurrent):visible").count(),0);
        await query.fill("静かなピアノ");
        await query.press("Enter");
        await page.waitForSelector("#netRefsWide .nrProgress span:text('検索中')");
        await card(0).getByText(/静かなピアノ/).waitFor();
        const add = card(8).locator(".nrKeep");
        await page.waitForFunction(()=>document.querySelectorAll(".nrRow").length>8);
        await grid.evaluate(el=>el.scrollTop=el.scrollHeight);
        await add.click();
        await page.waitForSelector('.nwCard .nrKeep:text("✓")');
        assert(await page.evaluate(()=>netRefs.ids().includes("301")));
        const calls = ()=>state.calls.filter(c=>c.name==="find").length;
        assert.equal(calls(),1);
        await action("閉じる").click();
        assert.equal(await query.inputValue(),"静かなピアノ");
        await page.locator(".nrRow").nth(8).locator('.nrKeep[aria-pressed=true]').waitFor();
        await page.waitForSelector('#netRefs .nrProgress [title="止める"]');
        await page.waitForResponse(r=>r.url().endsWith("/refs/more"));
        assert.equal(calls(),1);
      }
      assert.deepEqual(await bounds(),before);
      if (width===1366 && own===300) {
        await page.reload();
        await page.click("#tabReference");
        await opener.click();
        await card(0).waitFor();
        await bounded();
        const free = await page.evaluate(()=>$("netRefsWide").getBoundingClientRect().right);
        const bytes = [...Buffer.from("MThd"),0,0,0,6,0,0,0,1,0,96,...Buffer.from("MTrk"),0,0,0,12,0,144,60,90,96,128,60,0,0,255,47,0];
        await page.evaluate(b=>ReferenceDesk.open(new File([new Uint8Array(b)],"試聴.mid")),bytes);
        await page.waitForSelector("#referenceDesk.loaded",{state:"visible"});
        await bounded();
        assert(await page.evaluate(()=>$("netRefsWide").getBoundingClientRect().right)<free-100);
        assert(await page.locator("#netRefsWide").isVisible());
      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

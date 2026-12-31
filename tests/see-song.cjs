if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const bar = 3840, parts = ["ピアノ","シンセのベース","ドラム"];

async function wav(page) {
  assert.equal(await page.inputValue("#title"),"Untitled");
  const [file] = await Promise.all([page.waitForEvent("download"),require("./menu.cjs").press(page,"wav")]);
  const data = await fs.readFile(await file.path());
  assert.equal(data.toString("ascii",0,4),"RIFF");
  assert.equal(data.toString("ascii",8,16),"WAVEfmt ");
  assert.equal(data.readUInt16LE(20),1);
  assert.equal(data.readUInt16LE(22),2);
  assert.equal(data.readUInt16LE(34),16);
  assert.equal(data.toString("ascii",36,40),"data");
  const rate = data.readUInt32LE(24);
  assert(rate > 0);
  assert.equal(data.readUInt32LE(40),data.length-44);
  // 白紙は120 BPM、4/4。録音した楽器は、曲の終わりの後に余韻が続く。
  const extra=data.length-44-8*2*rate*4;
  assert(extra>=0 && extra<=10*rate*4);
  let peak = 0;
  for (let i=44; i<44+.03*rate*4; i+=2) peak = Math.max(peak,Math.abs(data.readInt16LE(i)));
  assert(peak>32,"冒頭30msが無音");
}

async function controls(items) {
  const boxes = [];
  for (const item of items) {
    const box = await item.evaluate(el => {
      const {left,top,bottom,height,right:end} = el.getBoundingClientRect();
      // A long name may run past the edge of the timeline; its beginning must still be free.
      const right = el.closest("#barNames") ? Math.min(end,innerWidth,
        document.querySelector("#timeline").getBoundingClientRect().right) : end;
      const width = right-left;
      if (width<24 || !height || left<0 || top<0 || right>innerWidth || bottom>innerHeight ||
          el.scrollWidth>el.clientWidth+1 || el.scrollHeight>el.clientHeight+1) return null;
      for (const x of [left+width/2,left+4,right-4])
        if (!el.contains(document.elementFromPoint(x,top+height/2))) return null;
      return {left,top,right,bottom};
    });
    assert(box,String(item));
    for (const b of boxes)
      assert(box.left>=b.right || box.right<=b.left || box.top>=b.bottom || box.bottom<=b.top,
        "重なり "+item+" "+JSON.stringify([box,...boxes]));
    boxes.push(box);
    await item.click({trial:true});
  }
}

(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}});
    const errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const key = k=>page.keyboard.press(k);
    const score = ()=>page.evaluate(()=>src);
    const history = [await score()];
    assert(await page.evaluate(()=>src===blank && !past.length));
    async function edit(label,action) {
      assert.equal(await score(),history.at(-1),label);
      await action();
      const next = await score();
      assert.notEqual(next,history.at(-1),label);
      assert.equal(await page.evaluate(()=>past.length),history.length,label);
      history.push(next);
    }
    const lane = voice=>page.locator("#arr .lane").filter({
      has:page.locator(".voiceTag").filter({hasText:new RegExp("^"+voice+"$")})
    });
    async function track(voice) {
      if (voice!=="ピアノ") {
        await edit("追加 "+voice,()=>page.click("#newtrack"));
        await edit(voice,()=>require("./sound-steps.cjs").choose(page,voice));
      }
      const length = page.getByLabel("長さ (小節)",{exact:true});
      if (voice!=="ピアノ") assert.equal(await length.inputValue(),"8");
      else await edit(voice+" 8小節",async()=>{
        await length.click();
        await key("ControlOrMeta+a");
        await key("8");
        await key("Tab");
      });
      await lane(voice).locator(".clip").click();
    }
    const press = k=>page.locator("#rest").press(k);
    await track("ピアノ");
    let stationary = 0, outside = 0;
    const pitches = [];
    for (const k of "zzaasdxffdgxgdsaxahgd" + "hgfdssdagghhfdsa") {
      if (k==="z" || k==="x") { await press(k); continue; }
      const before = await page.evaluate(k=>{
        const r=$("roll"), pitch=Number(document.querySelector('#soundPads [data-code="Key'+k.toUpperCase()+'"]').dataset.pitch);
        const y=pitchRow(pitch)*rowHeight-r.scrollTop;
        return {pitch,top:r.scrollTop,visible:y>=0 && y+rowHeight<=r.clientHeight-25};
      },k);
      await edit("旋律 "+before.pitch,()=>press(k));
      const after = await page.evaluate(start=>{
        const r=$("roll"), b=r.getBoundingClientRect(), x=b.left+r.clientLeft, y=b.top+r.clientTop;
        const note=model.plan.notes.find(n=>n.start===start);
        const el=[...$("noteLayer").children].find(e=>Math.abs(parseFloat(e.style.left)-54-start*zoom/960)<.5);
        const a=el.getBoundingClientRect();
        return {pitch:note.pitch,top:r.scrollTop,visible:a.width>0 && a.height>0 &&
          a.top>=y+25 && a.bottom<=y+r.clientHeight && a.left>=x+54 && a.right<=x+r.clientWidth+.5 &&
          Math.abs(parseFloat(el.style.top)-25-pitchRow(note.pitch)*rowHeight)<.5};
      },pitches.length*960);
      assert.equal(after.pitch,before.pitch);
      assert(after.visible,"旋律 "+pitches.length+" "+before.pitch);
      if (before.visible) { assert.equal(after.top,before.top); stationary++; }
      else outside++;
      pitches.push(after.pitch);
    }
    assert(stationary && outside);
    assert(Math.max(...pitches)-Math.min(...pitches)>=36);
    await track("シンセのベース");
    for (const k of "aaaassssddddffffgggghhhhaassddff") await edit("ベース "+k,()=>press(k));
    await track("ドラム");
    for (let i=0;i<7;i++) await page.getByTitle("横に縮小",{exact:true}).click();
    const grid = page.locator("#grid");
    async function hit(name,beat) {
      const position = await grid.getByText(name,{exact:true}).evaluate((el,beat)=>{
        const r=el.getBoundingClientRect();
        return {x:54+(beat+.06)*zoom,y:r.top+r.height/2-$("grid").getBoundingClientRect().top};
      },beat);
      await edit(name+beat,()=>grid.click({position}));
    }
    for (let i=0;i<8;i++) {
      await hit("キック",i*4);
      if (i>=4) await hit("スネア",i*4+2);
    }
    await page.click("#home");
    await require("./menu.cjs").press(page,"locate");
    async function halves() {
      return page.evaluate(bar=>{
        if (model.plan.end!==8*bar) throw Error("8小節ではありません");
        return Object.fromEntries(model.tracks.map((t,i)=>[voiceLabel(t.voice),[0,4].map(offset=>
          model.plan.notes.filter(n=>n.track===i && Math.floor(n.start/(4*bar))===offset/4)
            .map(n=>[n.start-offset*bar,n.pitch,n.len,n.vel]).sort((a,b)=>a[0]-b[0] || a[1]-b[1])
        )]));
      },bar);
    }
    const initial = await halves();
    for (const voice of parts) {
      assert.notDeepEqual(...initial[voice]);
      for (const half of initial[voice]) assert.equal(new Set(half.map(n=>Math.floor(n[0]/bar))).size,4);
    }
    const ruler = page.locator("#arr .ruler");
    const geometry = ()=>ruler.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return {x:r.left+trackWidth,y:r.top+12,w:barWidth};
    });
    async function drag(from,to) {
      await page.locator("#arr .ruler").scrollIntoViewIfNeeded();
      const {x,y,w} = await geometry();
      await page.mouse.move(x+from*w,y);
      await page.mouse.down();
      await page.mouse.move(x+to*w,y,{steps:10});
      await page.mouse.up();
    }
    const band = name=>page.locator("#barNames").getByRole("button",{name,exact:true});
    const input = page.getByRole("textbox",{name:"小節の名前"});
    const nameBars = page.getByRole("button",{name:"名前を付ける",exact:true});
    const near = (a,b)=>assert(Math.abs(a-b)<=1,a+" ≠ "+b);
    async function span(item,start) {
      const {x,w} = await geometry();
      const box = await item.boundingBox();
      near(box.x,x+w*start);
      // 名前の右には「▶」が並び、二つで区間の幅になる。
      const play = page.locator("#barNames").getByTitle(await item.innerText()+"から再生",{exact:true});
      const extra = await item.evaluate(el=>!!el.closest("#barNames")) ? (await play.boundingBox()).width : 0;
      near(box.width+extra,w*4);
    }
    const lanes = ()=>Promise.all(parts.map(v=>lane(v).boundingBox()));
    assert.equal(await page.locator("#barNames").count(),0);
    await drag(.05,3.95);
    await span(page.locator("#rangeHandle"),0);
    const before = await lanes();
    await nameBars.click();
    await edit("Aメロ",()=>page.locator("#barNameMenu").getByRole("button",{name:"Aメロ",exact:true}).click());
    await span(band("Aメロ"),0);
    const strip = await page.locator("#barNames").boundingBox();
    const after = await lanes();
    for (const [i,b] of after.entries()) {
      near(b.y-before[i].y,strip.height);
      near(b.height,before[i].height);
      const clip = await lane(parts[i]).locator(".clip").boundingBox();
      assert(clip.y>=strip.y+strip.height && clip.y>=b.y && clip.y+clip.height<=b.y+b.height);
    }
    await key("Escape");
    await drag(4.05,7.95);
    await span(page.locator("#rangeHandle"),4);
    await nameBars.click();
    await input.click();
    await page.keyboard.insertText("サビ");
    await edit("サビ",()=>input.press("Enter"));
    await key("Escape");
    await span(band("サビ"),4);
    await band("サビ").click();
    await span(page.locator("#rangeHandle"),4);
    await edit("サビを頭へ",()=>drag(5.5,.05));
    await key("Escape");
    const moved = await halves();
    for (const voice of parts) assert.deepEqual(moved[voice],initial[voice].slice().reverse(),voice);
    async function bands() {
      await span(band("サビ"),0);
      await span(band("Aメロ"),4);
    }
    await bands();
    async function shape(voice) {
      return lane(voice).locator(".clip").evaluateAll(clips=>clips.map(el=>{
        const label=getComputedStyle(el,"::after"), shape=getComputedStyle(el,"::before");
        const name=el.dataset.clipName||"", r=el.getBoundingClientRect();
        const ctx=document.createElement("canvas").getContext("2d");
        ctx.font=label.fontSize+" "+label.fontFamily;
        const width=ctx.measureText(name).width, left=r.left+parseFloat(label.left);
        const top=r.top+parseFloat(label.top), bottom=top+parseFloat(label.lineHeight);
        // 自動で付いた名前は、同じクリップを何度も使う時だけ出る。
        if (label.content!==JSON.stringify(name) || !(width<=parseFloat(label.width)) ||
            left<r.left || left+width>r.right || top<r.top || bottom>r.bottom ||
            name && bottom>r.top+parseFloat(shape.top) || !(parseFloat(shape.height)>0) ||
            shape.maskImage==="none") throw Error("クリップの表示 "+name);
        for (const child of el.querySelectorAll(".intent")) {
          const b=child.getBoundingClientRect();
          if (name && b.width && b.left<left+width && b.right>left && b.top<bottom && b.bottom>top)
            throw Error("メモと重なる "+name);
        }
        return decodeURIComponent(shape.maskImage).match(/M[\d.]+ [\d.]+h/g);
      }));
    }
    const melody = await shape("ピアノ"), bass = await shape("シンセのベース");
    for (const paths of [...melody,...bass]) assert(paths?.length);
    assert.notDeepEqual(melody,bass);
    async function layouts(check) {
      for (const width of [980,1366]) {
        await page.setViewportSize({width,height:800});
        for (const theme of ["urban","indigo","fire","moon"]) {
          await require("./menu.cjs").press(page,"appearance");
          const choice = page.locator("#themeChoice");
          // Macの選択欄は、矢印キーでOSの一覧が開き、外から操れない。
          if (process.platform==="darwin") await choice.selectOption(theme);
          else await choice.press("Home");
          if (process.platform!=="darwin") for (const value of await choice.locator("option").evaluateAll(opts=>opts.map(o=>o.value))) {
            if (value===theme) break;
            await choice.press("ArrowDown");
          }
          assert.equal(await choice.inputValue(),theme);
          await page.click("#closeSettings");
          await page.waitForFunction(t=>(document.documentElement.dataset.theme || "urban")===t,theme);
          await check(async view=>{
            if (process.env.THEORENONE_SHOTS==="1")
              await page.screenshot({path:`docs/images/see-song/${view}-${width}-${theme}.png`});
          });
        }
      }
    }
    await layouts(async shot=>{
      // Clicking the last name scrolls the timeline; every layout starts from the beginning.
      await page.evaluate(()=>{ $("timeline").scrollLeft=0; });
      await bands();
      await band("サビ").click();
      await controls([band("サビ"),band("Aメロ"),page.locator("#repeatRange"),
        page.locator("#deleteRange"),nameBars]);
      await shot("range");
      await nameBars.click();
      const menu = page.locator("#barNameMenu");
      await controls([input,...await menu.getByRole("button").all()]);
      assert.equal(await input.inputValue(),"サビ");
      await shot("name");
      await input.press("Escape");
      await key("Escape");
    });
    assert.equal(await score(),history.at(-1));
    for (const expected of history.slice(0,-1).reverse()) {
      await page.click("#undo");
      assert.equal(await score(),expected);
    }
    assert(await page.isDisabled("#undo"));
    for (const expected of history.slice(1)) {
      await page.click("#redo");
      assert.equal(await score(),expected);
    }
    assert(await page.isDisabled("#redo"));
    await bands();

    await require("./menu.cjs").press(page,"fresh");
    assert.equal(await score(),history[0]);
    // 音のない下書きを一度退避し、別の空の曲を編集中にする。
    await page.click("#newtrack");
    await require("./menu.cjs").press(page,"fresh");
    await page.click("#newtrack");
    await page.click("#newtrack");
    await page.click("#undo");
    const state = ()=>page.evaluate(()=>({src,ti,selected,group:[...noteGroup],tick,past,future}));
    const current = await state();
    assert(current.past.length && current.future.length);
    const rows = page.locator("#recentRows .recentSong").filter({hasText:"下書き"});
    const draft = rows.filter({hasText:"ピアノ、シンセのベース、ドラム"});
    const live = rows.filter({hasText:"開いている曲"});
    const listen = draft.locator(".recentListen");
    async function recent() {
      await Promise.all([page.waitForResponse("**/songs/list"),require("./menu.cjs").press(page,"recent")]);
      await draft.waitFor();
      // 保存した曲の行が後から増えると、窓が動く。並び終わるまで待つ。
      await page.locator('#recentRows > [aria-busy="false"]').waitFor();
      assert.equal(await rows.count(),2);
      assert.equal(await live.count(),1);
      assert.match(await live.innerText(),/ピアノ×2/);
      assert.match(await draft.innerText(),/名前のない曲\s*下書き[\s\S]*\d{2}:\d{2}[\s\S]*ピアノ、シンセのベース、ドラム\s*8小節/);
    }
    await layouts(async shot=>{
      await recent();
      assert(await page.locator("#recentList").evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.left>=0 && r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight &&
          el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight;
      }));
      await controls([draft.locator(".recentOpen"),listen,live.locator(".recentOpen"),
        live.locator(".recentListen"),page.locator("#closeRecent")]);
      await shot("recent");
      await page.click("#closeRecent");
    });
    await recent();
    assert.equal(await listen.innerText(),"▶");
    await listen.click();
    await draft.getByRole("status").filter({hasText:"試聴中"}).waitFor();
    assert.equal(await listen.getAttribute("aria-pressed"),"true");
    assert.deepEqual(await state(),current);
    await listen.click();
    assert.equal(await listen.getAttribute("aria-pressed"),"false");
    assert.equal(await draft.locator("[role=status]").textContent(),"");
    assert.deepEqual(await state(),current);
    await draft.locator(".recentOpen").click();
    await page.locator("#recentList").waitFor({state:"hidden"});
    assert.equal(await score(),history.at(-1));
    await bands();
    await wav(page);
    assert.deepEqual(errors,[]);
    console.log("see-song OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

if (require("./app.cjs").standalone(module)) return;
// ドラムの下地を一回で入れて、そのまま手で直せること。選んだ小節の外は変えないこと。
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,
    args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const load=meter=>page.evaluate(meter=>{
      update(blank.replace("meter 4/4","meter "+meter).replace("Piano","Drums"));
      select(0,0);
      return src;
    },meter);
    const notes=()=>page.evaluate(()=>gridNotes.map(n=>[n.start,n.pitch,n.vel]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]));
    const press=id=>page.click("[data-beat="+id+"]");
    const bar=()=>page.evaluate(()=>model.bar);
    for (const meter of ["4/4","3/4","5/4","2/4","6/8","7/8"]) {
      const empty=await load(meter), size=await bar();
      const seen=new Set();
      for (const id of await page.evaluate(()=>Object.keys(DrumBeats.patterns))) {
        await press(id);
        const list=await notes();
        // どの小節にも頭のキックと、後ろの打音があり、強弱が付いている。
        for (let i=0;i<4;i++) {
          const inside=list.filter(n=>n[0]>=i*size && n[0]<(i+1)*size);
          assert(inside.some(n=>n[0]===i*size && n[1]===36),meter+" "+id);
          assert(inside.some(n=>[38,39].includes(n[1])),meter+" "+id);
          assert(new Set(inside.map(n=>n[2])).size>1,meter+" "+id);
        }
        assert(list.every(n=>n[0]<4*size));
        assert.equal(new Set(list.map(n=>n[0]+"/"+n[1])).size,list.length,meter+" "+id);
        seen.add(JSON.stringify(list));
        await page.keyboard.press("ControlOrMeta+z");
        assert.equal(await page.evaluate(()=>src),empty);
      }
      assert(seen.size>=3,meter);
    }
    // 6/8の8ビートは、八分音符を六つとも均等に刻む。拍の線も二つに分かれる。
    await load("6/8");
    await press("eight");
    assert.deepEqual((await notes()).filter(n=>n[0]<2880 && n[1]===42).map(n=>n[0]),[0,480,960,1440,1920,2400]);
    const lines=()=>page.evaluate(()=>{const s=getComputedStyle($("grid"));return parseFloat(s.getPropertyValue("--bar"))/parseFloat(s.getPropertyValue("--beat"))});
    assert.equal(await lines(),2);
    for (const [meter,count] of [["3/4",3],["7/8",7],["12/8",4],["4/4",4]]) { await load(meter); assert(Math.abs(await lines()-count)<1e-6,meter); }
    // 小節を選んで押すと、その小節だけ入れ替わる。
    await load("4/4");
    await press("eight");
    const first=await notes();
    const box=await page.locator("#arr .ruler").boundingBox(), width=await page.evaluate(()=>[trackWidth,barWidth]);
    await page.mouse.move(box.x+width[0]+width[1]*1.1,box.y+8);
    await page.mouse.down();
    await page.mouse.move(box.x+width[0]+width[1]*2.8,box.y+8,{steps:4});
    await page.mouse.up();
    await press("four");
    const second=await notes(), outside=list=>list.filter(n=>n[0]<3840 || n[0]>=11520);
    assert.deepEqual(outside(second),outside(first));
    // その小節だけを直した後に書き出しても、曲全体が渡る。
    await page.click("#render");
    assert(await page.evaluate(()=>$("barRow").hidden));
    await page.keyboard.press("Escape");
    assert.notDeepEqual(second,first);
    // クリップのない小節を選んで押すと、そこに作って入れる。前の小節は変えず、一度で戻る。
    await page.click("#newtrack");
    const longer=await page.evaluate(()=>{
      update(src.replace(/(track Track_2 \{[\s\S]*?)bars 4/,"$1bars 8\n    at 0/1 C4:1/4")); select(0,0);
      repeatSelection.choose(5,8);
      return src;
    });
    const verse=await notes();
    await press("eight");
    assert.deepEqual(await page.evaluate(()=>tr.places.map(q=>[q.start,q.stop])),[[0,15360],[15360,26880]]);
    assert((await notes()).every(n=>n[0]<11520) && (await notes()).length>20);
    await press("four");
    await page.evaluate(()=>select(0,0));
    assert.deepEqual(await notes(),verse);
    for (let i=0;i<2;i++) await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>src),longer);
    // 欄の高さが変わっても、上の段からキックまで全部見える。
    for (const height of [768,900,700]) {
      await page.setViewportSize({width:1366,height});
      await page.waitForFunction(()=>25+drumRows.length*rowHeight<=$("roll").clientHeight,null,{timeout:3000});
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});

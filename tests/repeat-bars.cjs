if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright"), assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({channel:"msedge", headless:true,
    args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}});
    page.setDefaultTimeout(5000);
    await page.goto(require("./app.cjs").url);
    const source = await page.evaluate(() => {
      const part = name => trackText(name).replace("bars 4","bars 4\n    C4:1/4");
      update(["tempo 120","meter 4/4",part("Lead"),part("Bass").replace("Piano","Bass"),
        part("Kit").replace("Piano","Drums")].join("\n"));
      select(0,0);
      return src;
    });
    const score = () => page.evaluate(() => src);
    const press = key => page.keyboard.press(key);
    const ruler = page.locator("#arr .ruler");
    const drag = async () => {
      // 直前の繰り返しで、写した先まで横に動いていることがある。
      await page.evaluate(() => { followUntil = 0; $("timeline").scrollLeft = 0; });
      const box = await ruler.boundingBox();
      const [left,w] = await page.evaluate(() => [trackWidth, barWidth]);
      await page.mouse.move(box.x+left+2,box.y+12);
      await page.mouse.down();
      await page.mouse.move(box.x+left+4*w-2,box.y+12,{steps:8});
      await page.mouse.up();
    };
    const range = page.locator("#barRange");
    await ruler.locator("span").nth(1).click();
    assert.equal(await page.evaluate(()=>tick),3840);
    assert.equal(await range.count(),0);
    await drag();
    // 選んだ小節の頭から聴けて、マス目も同じ所を見せる。
    assert.equal(await page.evaluate(()=>tick),0);
    assert.equal(await page.textContent("#repeatRange"),"この4小節を複製");
    await press("Escape");
    assert.equal(await range.count(),0);
    await drag();
    await page.locator("#arr .clip").first().click();
    assert.equal(await range.count(),0);
    await drag();
    await page.click("#repeatRange");
    assert.deepEqual(await page.evaluate(()=>[p.bar,model.plan.end,model.plan.notes.length]),[5,30720,6]);
    await press("ControlOrMeta+d");
    assert.deepEqual(await page.evaluate(()=>[p.bar,model.plan.end,model.plan.notes.length]),[9,46080,9]);
    await press("ControlOrMeta+z");
    await press("ControlOrMeta+z");
    assert.equal(await score(),source);
    // 写した先が見えている間は、曲の並びを横へ送らない。収まらなくなったら、写した先が見える所まで送る。
    const shown = () => page.evaluate(()=>{
      const v=$("timeline").getBoundingClientRect(), b=$("barRange").getBoundingClientRect();
      return [$("timeline").scrollLeft,b.left>=v.left+trackWidth-1 && b.right<=v.right+1];
    });
    await page.evaluate(()=>{ $("timeline").scrollLeft=0; repeatSelection.choose(1,2); });
    await page.click("#repeatRange");
    assert.deepEqual(await shown(),[0,true]);
    let far = [0,true];
    for (let i=0;i<9 && !far[0];i++) { await page.click("#repeatRange"); far = await shown(); assert(far[1]); }
    assert(far[0]>0);
    await page.evaluate(source=>{ repeatSelection.clear(); update(source); },source);
    await page.focus("#title");
    await press("ControlOrMeta+d");
    assert.equal(await score(),source);
    await page.evaluate(()=>document.activeElement.blur());
    await press("ControlOrMeta+d");
    assert.deepEqual(await page.evaluate(()=>[model.plan.end,model.tracks.map(t=>t.places.length)]),[30720,[2,1,1]]);
    await press("ControlOrMeta+z");
    await page.evaluate(()=>update(src.replace("  mix","  level 0 30 0\n  level 12000 100 0\n  mix")));
    const lined = await score();
    await drag();
    await page.click("#repeatRange");
    assert.equal(await page.evaluate(()=>model.tracks[0].automation.find(p=>p.tick===15360).value),.3);
    await press("ControlOrMeta+z");
    assert.equal(await score(),lined);
    await page.evaluate(source=>update(source),source);
    const held = await page.evaluate(()=>{
      update(src.replace("C4:1/4","C4:17/4"));
      return src;
    });
    await drag();
    await page.click("#repeatRange");
    assert.deepEqual(await page.evaluate(()=>model.plan.notes.filter(n=>n.track===0)
      .map(n=>[n.start,n.len])),[[0,16320],[15360,16320]]);
    await press("ControlOrMeta+z");
    assert.equal(await score(),held);
    await page.evaluate(source=>update(source),source);
    await page.evaluate(()=>update(src.replace("use part1","use part1 scale=150")));
    assert.equal(await page.textContent("#repeatBars"),"この6小節を複製");
    const pinned = await score();
    // 参考曲の描き直しが、見本に付けた印を間で戻すことがある。印を付けた所で押す。
    await page.evaluate(()=>{$("pinReference").setAttribute("aria-pressed","true");$("repeatBars").click();});
    assert.equal(await score(),pinned);
    await page.evaluate(()=>$("pinReference").setAttribute("aria-pressed","false"));
    await page.click("#play");
    await page.waitForFunction(()=>playing && tick>0);
    await page.click("#repeatBars");
    assert.deepEqual(await page.evaluate(()=>[playing,model.plan.end]),[true,46080]);
    // 頭の前から始まる旋律は、二回目も三回目も弾き始めの音ごと繰り返す。
    const sung = tail => page.evaluate(tail=>{
      stopSong();
      update("tempo 120\nmeter 4/4\ntrack Lead {\n  instrument \"Piano\"\n  mix 80 0 0 0\n  clip a {\n    bars 1\n    at 2880/3840 C4:1/8\n    at 3360/3840 D4:1/8\n  }\n  at bar 1 use a\n"+
        "  clip b {\n    bars 2\n    at 0/1 E4:1/4\n    at 3840/3840 G4:"+tail+"\n  }\n  at bar 2 use b\n}");
      select(0,1); repeatSelection.choose(2,4);
      return src;
    },tail);
    const starts = () => page.evaluate(()=>model.plan.notes.map(n=>n.start).sort((a,b)=>a-b));
    const song = await sung("1/2");
    await page.click("#repeatRange");
    assert.deepEqual(await starts(),[2880,3360,3840,7680,10560,11040,11520,15360]);
    await page.click("#repeatRange");
    assert.deepEqual((await starts()).slice(8),[18240,18720,19200,23040]);
    await press("ControlOrMeta+z");
    await press("ControlOrMeta+z");
    assert.equal(await score(),song);
    // 最後の音が鳴っている間へは重ねない。
    await sung("1/1");
    await page.click("#repeatRange");
    assert.deepEqual(await starts(),[2880,3360,3840,7680,11520,15360]);
    // 終わりに残った空の小節へ複製すると、曲の後ろに無音が残らない。空の小節の後ろに音があれば、間へ入る。
    const spare = later => page.evaluate(later=>{
      const clip = (name,bars,at,note) => "  clip "+name+" {\n    bars "+bars+"\n"+note+"  }\n  at bar "+at+" use "+name+"\n", hit = "    at 0/1 C4:1/4\n";
      const part = (name,rows) => "track "+name+" {\n  instrument \"Piano\"\n  mix 80 0 0 0\n"+rows+"}\n";
      update("tempo 120\nmeter 4/4\n"+part("Lead",clip("a",4,1,hit)+(later ? clip("b",1,5,hit) : ""))+part("Low",clip("c",2,1,hit)));
      select(1,0);
      return src;
    },later);
    const lead = () => page.evaluate(()=>[model.plan.end/3840,model.plan.notes.filter(n=>n.track===0).map(n=>n.start/3840).sort((a,b)=>a-b)]);
    let left = await spare(false);
    await page.click("#repeatBars");
    assert.deepEqual(await lead(),[4,[0,2]]);
    // 複製した所に付いた色では、書き出す範囲は狭まらない。自分で選んだ小節なら、そこだけになる。
    const where = async () => {
      await page.click("#render");
      const text = await page.evaluate(()=>$("exportWhere").selectedOptions[0].text);
      await press("Escape");
      return text;
    };
    assert.equal(await where(),"曲全体");
    await page.evaluate(()=>repeatSelection.choose(1,3,null,false));
    assert.equal(await where(),"小節で指定");
    await page.evaluate(()=>repeatSelection.clear());
    await press("ControlOrMeta+z");
    assert.equal(await score(),left);
    left = await spare(true);
    await page.click("#repeatBars");
    assert.deepEqual(await lead(),[7,[0,2,6]]);
    console.log("repeat-bars OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

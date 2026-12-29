if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright"), assert = require("node:assert/strict");
(async () => {
  const browser = await chromium.launch({channel:"msedge", args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}});
    page.setDefaultTimeout(5000);
    await page.goto(require("./app.cjs").url);
    const score = await page.evaluate(() => {
      const part = name => trackText(name).replace("bars 4","bars 1\n    F6:1/4");
      const text = ["tempo 120","meter 4/4","meter_at 3840 3/4",
        part("Lead").replace("at bar 1 use part1","at verse use part1 fill=loop"),
        trackText("Bass").replace("at bar 1 use part1","at bar 3 use part1 scale=200 transpose=2"),
        part("Kit").replace("Piano","Drums").replace("bar 1","bar 3"),
        part("Muted").replace("80 0 0 0","80 0 1 0").replace("bar 1","bar 3"),
        "arrangement {\n section verse 10bars\n}"].join("\n");
      parse(text);
      update(text);
      select(1,0);
      return src;
    });
    const bars = page.locator("#otherNotes i");
    assert.equal(await page.getAttribute("#otherParts","aria-pressed"),"true");
    await bars.nth(1).waitFor();
    // Bar 3 starts at 6720. Loop attacks at 7680 and 11520 map to 480 and 2400.
    assert.deepEqual(await bars.evaluateAll(nodes => nodes.slice(0,2).map(n =>
      [n.offsetLeft,n.offsetTop,n.offsetWidth])), [[94,829,40],[254,829,40]]);
    const pos = async () => {
      const b = await bars.first().boundingBox(), r = await page.locator("#roll").boundingBox();
      assert(b.y > r.y+25 && b.y+b.height < r.y+r.height);
      return [b.x+8,b.y+5];
    };
    for (const [theme,width] of [["moon",1366],["indigo",980]]) {
      await page.setViewportSize({width,height:800});
      await page.evaluate(t => document.documentElement.dataset.theme=t,theme);
      await pos();
      assert.equal(await bars.first().evaluate(n => getComputedStyle(n).borderStyle),"dashed");
    }
    await page.evaluate(()=>$("roll").scrollLeft=360);
    await page.waitForFunction(()=>$("otherNotes").firstChild?.offsetLeft === 414);
    await page.evaluate(()=>$("roll").scrollLeft=0);
    await page.waitForFunction(()=>$("otherNotes").firstChild?.offsetLeft === 94);
    const [x,y] = await pos();
    await page.mouse.click(x,y);
    assert.deepEqual(await page.evaluate(()=>c.notes.map(n=>[n.start,n.pitch])),[[480,87]]);
    assert.equal(await page.evaluate(() => {
      const n = $("noteLayer").querySelector(".note").getBoundingClientRect();
      return document.elementFromPoint(n.left+5,n.top+8).closest(".note") !== null;
    }),true);
    await page.keyboard.press("ControlOrMeta+z");
    const top = await page.evaluate(()=> {
      $("roll").scrollTop=1500;
      draw();
      return $("roll").scrollTop;
    });
    assert.equal(top,1500);
    // The faint notes are painted together with the next screen frame.
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.equal(await bars.count(),0);
    await page.click("#otherParts");
    assert.equal(await page.evaluate(()=>src),score);
    await page.reload();
    assert.equal(await page.getAttribute("#otherParts","aria-pressed"),"false");
    await page.evaluate(()=>select(1,0));
    assert.equal(await bars.count(),0);
    const before = await page.evaluate(()=>$("roll").scrollTop);
    await page.click("#otherParts");
    assert.equal(await page.evaluate(()=>$("roll").scrollTop),before);
    console.log("other-parts OK");
    // 旋律を書くパートには、同じ小節の和音に合う高さだけが付く。移調したクリップでは、鳴る高さで合わせる。
    await page.evaluate(()=>{
      const chords=[["C4","E4","G4"],["F3","A3","C4"]].map((notes,i)=>notes.map(n=>"    at "+i+"/1 "+n+":1/2").join("\n")).join("\n");
      if (!update(blank.replace("bars 4","bars 2\n"+chords)+"\n"+trackText("Top").replace("bars 4","bars 2").replace("use part1","use part1 transpose=2"))) throw Error("chords");
      localStorage.otherParts="on"; if (!showParts) $("otherParts").click();
      select(1,0);
    });
    const tones=page.locator("#chordTones i");
    assert.deepEqual(await tones.evaluateAll(all=>all.map(e=>e.dataset.chord)),["C","F"]);
    const lit=(k,pitch)=>tones.nth(k).evaluate((e,pitch)=>{
      const row=pitchRow(pitch)%12, color=getComputedStyle(e).backgroundImage.match(/(rgba?\([^)]*\)|color\([^)]*\)|transparent)/g)[row*2];
      return !/rgba\(0, 0, 0, 0\)|transparent/.test(color);
    },pitch);
    assert.deepEqual([await lit(0,58),await lit(0,60),await lit(1,63),await lit(1,62)],[true,false,true,false]);
    await page.click("#otherParts");
    assert.equal(await tones.count(),0);
    await page.click("#otherParts");
    await page.evaluate(()=>select(0,0));
    assert.equal(await tones.count(),0);
  } finally { await browser.close(); }
})();

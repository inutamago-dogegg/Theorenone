if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
const fs=require("node:fs");

function rhythm(page) {
  return {
    async hit(name,bar,beat) {
      const label=page.locator("#grid").getByText(name,{exact:true});
      const x=await page.evaluate(q=>54+(q+0.06)*zoom,bar*4+beat);
      const y=await label.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.top+r.height/2-$("grid").getBoundingClientRect().top;
      });
      await page.locator("#grid").click({position:{x,y}});
    },
    spread:()=>page.getByRole("button",{name:/全部の小節へ/}).click(),
    async repeat() {
      await page.click("#repeatBars");
      await page.locator(".lane").nth(2).locator(".clip").last().click();
    }
  };
}

async function exportAudio(page,label) {
  const [download]=await Promise.all([page.waitForEvent("download"),require("./menu.cjs").press(page,"wav")]);
  const wav=fs.readFileSync(await download.path());
  // 通常の WAV は 16 bit ステレオ。白紙の 120 BPM、4/4 で一小節は2秒。
  assert.equal(wav.toString("ascii",8,16),"WAVEfmt ");
  assert.equal(wav.readUInt16LE(20),1);
  assert.equal(wav.readUInt16LE(22),2);
  assert.equal(wav.readUInt16LE(34),16);
  const bytes=wav.readUInt32LE(24)*2*4;
  assert.equal(wav.toString("ascii",36,40),"data");
  assert.equal(wav.readUInt32LE(40),8*bytes,label);
  const pcm=wav.subarray(44);
  assert.equal(pcm.length,8*bytes,label);
  for (const start of [0,4*bytes]) {
    let loud=0;
    for (let i=start;i<start+4*bytes;i+=2)
      if (Math.abs(pcm.readInt16LE(i))>32) loud++;
    assert(loud>100,label+(start?" 後半":" 前半"));
  }
}

(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    page.setDefaultTimeout(5000);
    const drums=rhythm(page);
    await page.goto(require("./app.cjs").url);
    const play=async keys=>{
      await page.focus("#rest");
      for (const key of keys) await page.keyboard.press(key);
    };
    await play("adgs");
    await page.click("#newtrack");
    await require("./sound-steps.cjs").choose(page,"Bass");
    const source=await page.evaluate(()=>src);
    assert.equal(await page.inputValue("#rename"),"Bass 2");
    await page.click("#rename");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(()=>src),source);
    await play("af");
    await page.click("#newtrack");
    await require("./sound-steps.cjs").choose(page,"Drums");
    // 4小節目も横にスクロールせずに押せる幅にする。
    for (let i=0;i<3;i++) await page.click("#minus");
    await drums.hit("キック",0,0);
    await drums.spread();
    await drums.repeat();
    const hits=()=>page.evaluate(()=>model.plan.notes.filter(n=>n.track===2)
      .map(n=>[n.start,n.pitch]).sort((a,b)=>a[0]-b[0]));
    const kicks=Array.from({length:8},(_,i)=>[3840*i,36]);
    assert.deepEqual(await hits(),kicks);
    await drums.hit("スネア",3,2);
    assert.deepEqual(await hits(),[...kicks,[7*3840+1920,38]]);
    for (const width of [1366,980]) {
      await page.setViewportSize({width,height:800});
      assert(await page.locator(".tools").evaluate(el=>el.scrollWidth<=el.clientWidth &&
        $("rowPlus").getBoundingClientRect().right<=innerWidth),"拡大・縮小 "+width);
      if (process.env.THEORENONE_SHOTS==="1")
        await page.screenshot({path:"docs/images/play-and-extend/song-"+width+".png"});
    }
    await page.setViewportSize({width:1366,height:800});
    await exportAudio(page,"全体");
    for (const [i,name] of ["ピアノ","Bass","Drums"].entries()) {
      const solo=page.locator(".lane .row").nth(i).getByRole("button",{name:"ソロ",exact:true});
      await solo.click();
      assert.deepEqual(await page.evaluate(()=>model.tracks.map(t=>t.solo)),[0,1,2].map(j=>+(i===j)));
      assert.deepEqual(await page.evaluate(()=>[...new Set(model.plan.notes.map(n=>n.track))]),[i]);
      await exportAudio(page,name);
      await solo.click();
    }
    console.log("play-and-extend OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

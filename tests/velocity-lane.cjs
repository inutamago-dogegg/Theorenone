if (require("./app.cjs").standalone(module)) return;
// 音の強弱を、一音ずつ数で入れずに、なぞって付けられること。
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
    const before=await page.evaluate(()=>{
      update(blank.replace("bars 4","bars 1\n"+Array.from({length:8},(_,i)=>"    at "+i*480+"/3840 C4:1/8(vel=90)").join("\n")));
      select(0,0);
      return src;
    });
    const vels=()=>page.evaluate(()=>gridNotes.slice().sort((a,b)=>a.start-b.start).map(n=>n.vel));
    async function sweep(from,to,low,high,end=()=>page.mouse.up()) {
      const box=await page.locator(".velocityBars").boundingBox(), gap=await page.evaluate(()=>480*zoom/960);
      const at=(i,v)=>[box.x+3+i*gap,box.y+box.height*(1-v/127)];
      await page.mouse.move(...at(from,low));
      await page.mouse.down();
      await page.mouse.move(...at(to,high),{steps:6});
      await end();
    }
    await sweep(0,7,20,120);
    const rising=await vels();
    assert(rising.every((v,i)=>!i || v>rising[i-1]));
    assert(rising[0]<30 && rising[7]>110);
    // 続けて別の所をなぞれる。取り消しは一回ずつ。
    await sweep(6,7,40,40);
    assert.deepEqual((await vels()).slice(0,6),rising.slice(0,6));
    assert((await vels()).slice(6).every(v=>Math.abs(v-40)<5));
    await page.keyboard.press("ControlOrMeta+z");
    assert.deepEqual(await vels(),rising);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>src),before);
    // 途中でやめたら変わらない。
    await sweep(0,7,20,120,async()=>{ await page.keyboard.press("Escape"); await page.mouse.up(); });
    assert.equal(await page.evaluate(()=>src),before);
    // 選んだ音だけ変わり、選択は残る。
    await page.evaluate(()=>{ toggleNote(gridNotes[1]); toggleNote(gridNotes[3]); });
    await sweep(0,7,30,30);
    assert.deepEqual((await vels()).map(v=>v<50),[false,true,false,true,false,false,false,false]);
    assert.equal(await page.evaluate(()=>selectedNotes().length),2);
    // 選んだ音の棒の先をつかんで引くと、差を残したまま選んだ全部が動く。一度で戻る。
    const was=await vels();
    await sweep(1,1,was[1],was[1]+30);
    assert.deepEqual(await vels(),was.map((v,i)=>[1,3].includes(i) ? v+30 : v));
    await page.keyboard.press("ControlOrMeta+z");
    assert.deepEqual(await vels(),was);
    // 使わない人はたためて、次に開いた時もたたまれている。
    await page.click("#velocityLane > button");
    assert.equal(await page.locator(".velocityBars i").count(),0);
    await page.reload();
    await page.locator('#velocityLane > button[aria-expanded="false"]').waitFor();
    await page.click("#velocityLane > button");
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});

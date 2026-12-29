if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
const path=require("node:path");

function reference() {
  const rate=44100, n=rate*5, wav=Buffer.alloc(44+n*2);
  wav.write("RIFF"); wav.writeUInt32LE(wav.length-8,4);
  wav.write("WAVEfmt ",8); wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(rate,24); wav.writeUInt32LE(rate*2,28);
  wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34);
  wav.write("data",36); wav.writeUInt32LE(n*2,40);
  for(let i=0;i<n;i++) wav.writeInt16LE(6000*Math.sin(2*Math.PI*330*i/rate)*Math.exp(-4*(i%rate)/rate),44+i*2);
  return {name:"響きの変化.wav",mimeType:"audio/wav",buffer:wav};
}

(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,
    args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    const p=await browser.newPage({viewport:{width:1366,height:800}});
    p.setDefaultTimeout(7000);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    await p.goto(require("./app.cjs").url);
    const pad=i=>p.locator("#soundPads button").nth(i).click();
    const notes=p.locator("#noteLayer > *");
    async function scene(name,turn) {
      for(const width of [1366,980]) {
        await p.setViewportSize({width,height:800});
        await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
        if(turn) {
          await p.locator("#turnStatus").filter({hasText:turn}).waitFor({timeout:12000});
          // 交互に聴きながら使う操作は欄に残す。時刻は「…」でも見られる。
          assert(await p.isVisible("#refTone") && await p.isVisible("#refBack"));
          assert(await p.locator("#momentRange").count()===1 && await p.locator("#refClock").count()===1);
          assert(await p.locator(".refReadout").evaluate(row=>{
            const title=row.querySelector("#refTrack");
            return row.scrollWidth<=row.clientWidth && (title.scrollWidth<=title.clientWidth || getComputedStyle(title).visibility==="hidden");
          }));
        }
        if(process.env.THEO_BY_EAR_SHOTS==="1")
          await p.screenshot({path:path.join(__dirname,"../docs/images/by-ear",name+"-"+width+".png")});
      }
      await p.setViewportSize({width:1366,height:800});
    }
    assert.equal(await notes.count(),0);
    await p.selectOption("#noteLength","480");
    for(const i of [0,2,3,2,1,2]) await pad(i);
    assert.equal(await notes.count(),6);
    await scene("melody");
    await p.click("#newtrack");
    await p.locator("#otherNotes i").first().waitFor();
    assert.equal(await notes.count(),0);
    await p.selectOption("#noteLength","960");
    const low=(pitch,x)=>p.locator(".pitch").filter({hasText:pitch}).click({position:{x,y:10}});
    await low("A3",60);
    await low("B3",140);
    assert.equal(await notes.count(),2);
    assert.equal(await p.locator("#otherNotes i").count(),6);
    await scene("bass");
    // Start in bar 4 so the loop turns over before the next note.
    await p.locator(".ruler").first().click({position:{x:565,y:10}});
    if(await p.getAttribute("#loop","aria-pressed")!=="true") await p.click("#loop");
    await p.click("#play");
    await p.waitForSelector("#play.on");
    const at=position=>p.locator("#pos").filter({hasText:position}).waitFor({timeout:10000});
    await at(/^004\./);
    await at(/^001\.0[23]/);
    await low("A3",220);
    assert.equal(await notes.count(),3);
    await scene("loop");
    assert(await p.isVisible('#loop[aria-pressed="true"]'));
    assert(await p.isVisible("#play.on"));
    await p.click("#stop");
    await p.setInputFiles("#refFile",reference());
    await p.waitForSelector("#referenceDesk.loaded");
    await p.click("#waveform");
    if(!await p.isVisible("#refMoment")) await p.click('[popovertarget="refOverflow"]');
    await p.click("#refMoment");
    assert.match(await p.innerText("#momentRange"),/秒/);
    await p.click("#stopRef");
    await p.click("#alternate");
    await scene("reference","参考曲");
    await scene("song","自分の曲");
    await p.click("#alternate");
    assert.equal(await p.innerText("#turnStatus"),"");
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

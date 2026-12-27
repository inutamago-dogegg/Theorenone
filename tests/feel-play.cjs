if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio"]});
  try {
    const page=await browser.newPage();
    await page.goto(require("./app.cjs").url);
    await page.evaluate(()=>setSong(blank,"feel"));
    await page.click("#play");
    await page.waitForFunction(()=>playing && anchor!=null && tick>0);
    const latency=value=>page.evaluate(value=>{
      ctx.getOutputTimestamp=()=>({});
      Object.defineProperty(ctx,"baseLatency",{configurable:true,value:0});
      Object.defineProperty(ctx,"outputLatency",{configurable:true,value});
    },value);
    await latency(0);
    const hit=await page.evaluate(async()=>{
      const grid=step();
      const target=(Math.ceil(tick/grid)+1)*grid;
      // 時計が粗く進む機器でも、目盛りを過ぎてから叩く。詰まって遅れた時のため、叩いた位置そのものを返す。
      const late=()=>playbackBus.position(ctx.currentTime)-target;
      await new Promise(resolve=>{
        const frame=()=>late()<Math.min(40,grid/8) ? setTimeout(frame,1) : resolve();
        frame();
      });
      const at=playbackBus.position(ctx.currentTime);
      $("soundPads").querySelector("button").dispatchEvent(new MouseEvent("click",{detail:0}));
      return at;
    });
    await page.waitForFunction(()=>c.notes.length>0);
    const result=await page.evaluate(()=>{
      stop();
      const n=c.notes.at(-1);
      const plain=parse(src.replace(/,played=[+-]?\d+/g,""));
      return [n.start%step(),n.played,model.plan,plain.plan,n.start];
    });
    assert.equal(result[0],0);
    assert(result[1],"played "+result[1]);
    assert(Math.abs(result[4]+result[1]-hit)<60,"hit "+hit+" note "+result[4]+" played "+result[1]);
    assert.deepEqual(result[2],result[3]);
    // 音が0.1秒遅れて聴こえる機器では、聴こえた拍に合わせて叩いた音が、次の目盛りへずれない。
    await page.evaluate(()=>setSong(blank,"late"));
    await latency(.1);
    await page.click("#play");
    await page.waitForFunction(()=>playing && anchor!=null && tick>0);
    const heard=await page.evaluate(async()=>{
      const target=(Math.floor(tick/960)+1)*960, late=192;
      await new Promise(resolve=>{
        const frame=()=>playbackBus.position(ctx.currentTime)<target+late ? setTimeout(frame,1) : resolve();
        frame();
      });
      const at=playbackBus.position(ctx.currentTime);
      $("soundPads").querySelector("button").dispatchEvent(new MouseEvent("click",{detail:0}));
      return at-late;
    });
    await page.waitForFunction(()=>c.notes.length>0);
    const [start,played]=await page.evaluate(()=>{ stop(); const n=c.notes.at(-1); return [n.start,n.played??0]; });
    assert(Math.abs(start+played-heard)<60,"heard "+heard+" note "+start+" played "+played);
    assert.equal(start%240,0);
    assert(Math.abs(played)<=120);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

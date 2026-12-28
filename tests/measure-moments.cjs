const runner=require("./app.cjs");
if(runner.standalone(module)) return;
const {chromium}=require("playwright");
const {row,seed}=require("./moment-data.cjs");
(async()=>{
  seed();
  const raw=JSON.stringify(Array.from({length:1000},(_,i)=>({...row,a:i,b:i+4410,uuid:crypto.randomUUID()})));
  const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try{
    const page=await browser.newPage();
    page.setDefaultTimeout(300000);
    await page.addInitScript(raw=>localStorage.setItem("references",raw),raw);
    const start=performance.now();
    const time=label=>console.log(label,Math.round(performance.now()-start),"ms");
    const first=page.waitForResponse(r=>r.url().endsWith("/moments/list"));
    await page.goto(runner.url,{waitUntil:"domcontentloaded"});
    await Promise.all([
      page.locator("#soundPads button").first().click().then(()=>time("起動から操作")),
      first.then(()=>page.waitForFunction(()=>Moments.all().length===1000 && !Moments.all()[0].uuid.startsWith("legacy-"))).then(()=>time("一覧"))
    ]);
    await page.waitForFunction(()=>Moments.all().length===1000 && Moments.all().every(r=>r.mark));
    time("移行完了");
    console.log("棚の一覧と名前の変更（ms）",await page.evaluate(async()=>{
      const a=performance.now();
      await Moments.refresh();
      const b=performance.now();
      await Moments.rename(Moments.all()[0],"新しい名前");
      return [b-a,performance.now()-b];
    }));
    for(let i=0;i<3;i++) {
      const next=await browser.newPage();
      await next.addInitScript(raw=>localStorage.setItem("references",raw),raw);
      const from=performance.now();
      await next.goto(runner.url,{waitUntil:"domcontentloaded"});
      await next.locator("#soundPads button").first().click();
      const ready=performance.now()-from;
      await next.waitForFunction(()=>Moments.all().length===1000 && Moments.all().every(r=>r.mark));
      console.log("移した後の起動から操作、一覧（ms）",Math.round(ready),Math.round(performance.now()-from));
      await next.close();
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

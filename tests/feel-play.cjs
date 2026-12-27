// Draft for the desktop harness. Intentionally not run by the model suite.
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
    await page.evaluate(async()=>{
      const grid=step();
      const target=(Math.ceil(tick/grid)+1)*grid;
      await new Promise(resolve=>{
        function frame() {
          if (tick<target) requestAnimationFrame(frame);
          else setTimeout(resolve,Math.min(40,grid/8));
        }
        frame();
      });
      $("soundPads").querySelector("button").dispatchEvent(new MouseEvent("click",{detail:0}));
    });
    await page.waitForFunction(()=>c.notes.length>0);
    const result=await page.evaluate(()=>{
      stop();
      const n=c.notes.at(-1);
      const plain=parse(src.replace(/,played=[+-]?\d+/g,""));
      return [n.start%step(),n.played,model.plan,plain.plan];
    });
    assert.equal(result[0],0);
    assert(result[1]>0);
    assert.deepEqual(result[2],result[3]);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

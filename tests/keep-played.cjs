const runner = require("./app.cjs");
if (runner.standalone(module)) return;
const {chromium} = require("playwright"), assert = require("node:assert/strict");
const {once} = require("node:events"), {setTimeout:wait} = require("node:timers/promises");
const profile = require("node:path").join(process.env.THEORENONE_TEST_DIR,"edge");
(async()=>{
  let app, context, pid;
  async function open() {
    while (await fetch(runner.url+"/health",{signal:AbortSignal.timeout(500)}).catch(()=>null))
      await wait(15000);
    app = runner.launch(process.env);
    for (let i=0; ; i++) {
      const res = await fetch(runner.url+"/health").catch(()=>null);
      if (res?.headers.get("X-Theorenone-Pid") === String(app.pid)) break;
      if (i===60 || app.exitCode!==null) throw Error("Test app unavailable: "+app.pid);
      await wait(100);
    }
    context = await chromium.launchPersistentContext(profile,{channel:"msedge",headless:true,
      args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
    const session = await context.browser().newBrowserCDPSession();
    const {processInfo} = await session.send("SystemInfo.getProcessInfo");
    pid = processInfo.find(p=>p.type==="browser").id;
    const page = context.pages()[0];
    page.setDefaultTimeout(15000);
    // Edgeは、新しい入れ物で最初に通信する前に、Cookieの準備で10秒以上かけることがある。済んでから開く。
    await context.cookies(runner.url);
    const seen = [];
    for (const kind of ["request","response","requestfailed"]) page.on(kind,r=>seen.push(kind+" "+r.url()));
    await page.goto(runner.url,{waitUntil:"domcontentloaded"}).catch(async e=>{
      // 開き直せなかった時に、アプリとブラウザーのどちらで止まったかを分ける。
      const asked = Date.now();
      const answer = await fetch(runner.url,{signal:AbortSignal.timeout(5000)}).then(async r=>r.status+" "+(await r.text()).length,e=>e.name);
      console.log("アプリの応答",answer,Date.now()-asked+"ms","終了",app.exitCode,"ブラウザーの通信",seen);
      throw e;
    });
    return page;
  }
  async function close(crash) {
    const stopped = once(app,"exit");
    if (crash) {
      const closed = once(context,"close");
      process.kill(pid,"SIGKILL");
      app.kill("SIGKILL");
      await closed;
    } else {
      await context.close();
      app.stdin.end();
    }
    await stopped;
  }
  try {
    let page = await open();
    const notes = ()=>page.evaluate(()=>c.notes.map(n=>[n.start,n.pitch,n.len]));
    const [mode,delay] = process.argv.slice(2);
    await page.selectOption("#noteLength","480");
    for (const i of [0,1,2]) await page.locator("#soundPads button").nth(i).click();
    const expected = [[0,60,480],[480,62,480],[960,64,480]];
    assert.deepEqual(await notes(),expected);
    if (+delay) await wait(+delay);
    await close(mode==="kill");
    page = await open();
    assert.deepEqual(await notes(),expected);
    await close(true);
  } finally {
    await context?.close();
    if (app?.exitCode===null && !app.signalCode) { const done=once(app,"exit"); app.stdin.end(); await done; }
  }
})().catch(e=>{console.error(e);process.exitCode=1;});

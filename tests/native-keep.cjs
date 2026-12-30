if (process.env.GITHUB_ACTIONS !== "true" || process.platform !== "win32") process.exit(0);
// Windowsの本物のブラウザーに拡張機能を入れ、一押しで残った物がアプリに出るまでを通す。
// 登録先は使う人の範囲のレジストリなので、GitHubの使い捨てのWindowsでだけ動く。
const assert=require("node:assert/strict"),cp=require("node:child_process"),fs=require("node:fs"),http=require("node:http"),os=require("node:os"),path=require("node:path");
const {chromium}=require("playwright");
const wait=ms=>new Promise(r=>setTimeout(r,ms)),root="http://127.0.0.1:17955";
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==","base64");
const built=path.resolve("target/release/theorenone.exe");
const start=async(exe=built)=>{
  const app=cp.spawn(exe,["--headless"],{env:{...process.env,THEORENONE_PORT:"17955",THEORENONE_TEST_BROWSER_ROOT:"Software"},stdio:"inherit"});
  for(let i=0;i<100;i++){if(await fetch(root+"/health").catch(()=>0))return app;await wait(200)}
  throw Error("アプリが起動しない");
};
const stop=async app=>{const end=new Promise(r=>app.once("exit",r));app.kill();await end};
const ask=async(name,data)=>{
  const r=await fetch(root+"/refs/"+name,{method:"POST",headers:{"X-Theorenone":"1",Origin:root},body:JSON.stringify(data)});
  assert.equal(r.status,200,name);
  return r.json();
};
(async()=>{
  const web=http.createServer((q,s)=>{
    if(q.url.endsWith(".png")){
      // 入っている人にだけ見える絵。
      const member=(q.headers.cookie??"").includes("in=1");
      s.writeHead(member?200:403,{"Content-Type":"image/png"});
      // 同じ中身の絵は一つにまとまるので、ブラウザーごとに変える。
      return s.end(member?Buffer.concat([png,Buffer.from(q.url)]):"");
    }
    s.writeHead(200,{"Content-Type":"text/html;charset=utf-8","Set-Cookie":"in=1"});
    s.end(`<title>霧の岬${q.url}</title><meta property="og:site_name" content="水辺文庫"><meta name="author" content="淡野 澄"><img src="/member.png" width="300"><video style="width:300px;height:200px"></video>`);
  }).listen(0,"127.0.0.1");
  await new Promise(r=>web.once("listening",r));
  const at="http://127.0.0.1:"+web.address().port;
  for(const channel of ["chrome","msedge"]){
    // 一度も開いていないブラウザーは、入っていると見なされない。
    const profile=fs.mkdtempSync(path.join(os.tmpdir(),"theo-keep-"));
    const open=()=>chromium.launchPersistentContext(profile,{channel,headless:false,ignoreDefaultArgs:["--disable-extensions"],args:["--enable-unsafe-extension-debugging"]});
    await (await open()).close();
    let app=await start();
    const {folder}=await ask("browser",{do:"install"});
    assert(fs.existsSync(path.join(folder,"manifest.json")));
    // 前の版の中身に見立てる。
    const file=path.join(folder,"worker.js"),current=fs.readFileSync(file,"utf8");
    fs.writeFileSync(file,current.replace(/const version = "[^"]+"/,'const version = "before"'));
    const ctx=await open();
    // フォルダーから入れる人は、デベロッパーモードを入れている。無いと、読み直した所で止められる。
    const settings=await ctx.newPage();
    await settings.goto((channel==="chrome"?"chrome":"edge")+"://extensions");
    await settings.evaluate(()=>new Promise(r=>chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode:true},r)));
    await settings.close();
    try{
      const cdp=await ctx.browser().newBrowserCDPSession();
      const {id}=await cdp.send("Extensions.loadUnpacked",{path:folder});
      const page=ctx.pages()[0]??await ctx.newPage();
      await page.goto(at+"/"+channel);
      const press=async()=>{
        const {targetInfos}=await cdp.send("Target.getTargets",{filter:[{type:"tab"}]});
        await cdp.send("Extensions.triggerAction",{id,targetId:targetInfos.find(t=>t.url===page.url()).targetId});
      };
      let sw;
      const worker=async()=>sw??=ctx.serviceWorkers().find(w=>w.url().includes(id))??await ctx.waitForEvent("serviceworker",{timeout:10000});
      const badge=async()=>{
        for(let i=0;i<100;i++){
          const text=await (await worker()).evaluate(async()=>{const [t]=await chrome.tabs.query({active:true});return chrome.action.getBadgeText({tabId:t.id})});
          if(text)return text;
          await wait(100);
        }
        const seen=await sw.evaluate(async()=>[steps,await chrome.tabs.query({}).then(l=>l.map(t=>[t.id,t.active,t.url])),
          await chrome.runtime.sendNativeMessage("com.theo.references",{url:"https://example.invalid/probe",title:"確かめ"}).catch(e=>e.message)]);
        throw Error("印が出ない　"+JSON.stringify(seen));
      };
      const idle=async()=>{while(await (await worker()).evaluate(async()=>{const [t]=await chrome.tabs.query({active:true});return chrome.action.getBadgeText({tabId:t.id})}))await wait(200)};
      const menu=async info=>{
        await idle();
        await sw.evaluate(async info=>{const [t]=await chrome.tabs.query({active:true});chrome.contextMenus.onClicked.dispatch({pageUrl:t.url,...info},t)},info);
        return badge();
      };
      await (await worker()).evaluate(()=>{
        self.steps=[];
        const note=(name,run)=>async(...a)=>{const at=Date.now();steps.push([name,"初め",at]);
          try{const r=await run(...a);steps.push([name,Date.now()-at,JSON.stringify(r)?.slice(0,200)]);return r}catch(e){steps.push([name,Date.now()-at,e.message]);throw e}};
        chrome.scripting.executeScript=note("ページを読む",chrome.scripting.executeScript.bind(chrome.scripting));
        chrome.runtime.sendNativeMessage=note("渡す",chrome.runtime.sendNativeMessage.bind(chrome.runtime));
        chrome.action.onClicked.addListener(()=>steps.push(["押された",Date.now()]));
      });
      const clock=Date.now();
      await press();
      assert.equal(await badge(),"✓",channel+" ページ");
      const first=Date.now()-clock;
      assert(await page.evaluate(()=>!!document.getElementById("theo-said")));
      assert.equal(await menu({menuItemId:"picture",srcUrl:at+"/"+channel+".png"}),"✓",channel+" 絵");
      await stop(app);
      await idle();
      await page.goto(at+"/"+channel+"-closed");
      await press();
      assert.equal(await badge(),"✓",channel+" アプリを閉じている時");
      // 新しい版を別の場所に置いて起動する。
      const next=path.join(fs.mkdtempSync(path.join(os.tmpdir(),"theo-next-")),"theorenone.exe");
      fs.copyFileSync(built,next);
      app=await start(next);
      let rows;
      for(let i=0;i<30;i++){
        ({rows}=await ask("own",{text:"",media:[],ids:[],from:0,count:30}));
        if(rows.filter(r=>r.url.includes("/"+channel)).length===3)break;
        await wait(300);
      }
      const kept=rows.filter(r=>r.url.includes("/"+channel));
      assert.deepEqual(kept.map(r=>r.medium).sort(),["page","page","picture"],channel);
      assert(kept.every(r=>r.author==="淡野 澄"&&r.site==="水辺文庫"));
      assert((await ask("browser",{do:"state"})).browsers.includes(channel==="chrome"?"Chrome":"Edge"));
      // 拡張機能に触らなくても、次の一押しは残り、その次からは新しい中身で動く。
      assert.equal(fs.readFileSync(file,"utf8"),current);
      await idle();
      await page.goto(at+"/"+channel+"-next");
      await press();
      assert.equal(await badge(),"✓",channel+" 版を替えた後");
      let version;
      for(let i=0;i<60&&(!version||version==="before");i++){
        await wait(200);
        version=await ctx.serviceWorkers().filter(w=>w.url().includes(id)).at(-1)?.evaluate(()=>version).catch(()=>undefined);
      }
      assert(version&&version!=="before",channel+" 新しい中身を読み直す");
      sw=undefined;
      await page.goto(at+"/"+channel+"-again");
      await press();
      sw=ctx.serviceWorkers().filter(w=>w.url().includes(id)).at(-1);
      assert.equal(await badge(),"✓",channel+" 読み直した後");
      await ask("browser",{do:"remove"});
      assert.deepEqual((await ask("browser",{do:"state"})).browsers,[]);
      console.log(channel,"OK　一押しから印まで",first,"ms");
    }finally{await ctx.close();await stop(app)}
  }
  web.close();
  process.exit(0);
})().catch(e=>{console.error(e);process.exit(1)});

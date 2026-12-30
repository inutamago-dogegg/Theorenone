if (process.env.GITHUB_ACTIONS !== "true" || process.platform !== "win32") process.exit(0);
// Windowsの本物の窓で、参考の欄に残した物が開き直しても並び、埋め込みが動き、
// 中の「サイトで見る」が本人のブラウザーで開くことを通す。
// 本人のアプリと混ざらないように、17846番が空いているときだけ動く。外のサイトへはつながない。
const assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os");
const path = require("node:path"), http = require("node:http"), cp = require("node:child_process");
const root = require("./app.cjs").desktop, debug = 9333, wait = ms=>new Promise(r=>setTimeout(r,ms));
const work = "https://work.invalid/sky", player = "https://player.invalid/sky";
const pages = async ()=>(await (await fetch("http://127.0.0.1:"+debug+"/json")).json()).filter(t=>t.type === "page");

async function start(dir) {
  const app = cp.spawn(path.resolve(process.env.THEORENONE_EXE ?? "target/release/theorenone.exe"),[],
    {env:{...process.env,LOCALAPPDATA:dir,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port="+debug}});
  let target;
  for (let i=0; i<150 && !target; i++) {
    await wait(200);
    target = (await pages().catch(()=>[])).find(t=>t.url.startsWith(root));
  }
  if (!target) { app.kill(); throw Error("画面が開かない　終了 "+app.exitCode); }
  const socket = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map(), heard = new Map();
  await new Promise((ok,no)=>{ socket.onopen = ok; socket.onerror = no; });
  let id = 0;
  socket.onmessage = e=>{
    const m = JSON.parse(e.data);
    if (m.id) waiting.get(m.id)?.(m);
    else heard.get(m.method)?.(m.params);
  };
  const send = (method,params={})=>new Promise((ok,no)=>{
    waiting.set(++id,m=>m.error ? no(Error(method+" "+m.error.message)) : ok(m.result));
    socket.send(JSON.stringify({id,method,params}));
  });
  const run = async expression=>{
    const r = await send("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const until = async (expression,label)=>{
    for (let i=0; i<75; i++) { if (await run(expression)) return; await wait(200); }
    throw Error(label+"　"+await run(`$("netRefs")?.innerText+" / "+$("callout")?.innerText`));
  };
  const spot = (selector,dy)=>run(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return [r.x+r.width/2,r.y+(${dy ?? "r.height/2"})]})()`);
  const over = async (selector,dy)=>{
    const [x,y] = await spot(selector,dy);
    await send("Input.dispatchMouseEvent",{type:"mouseMoved",x,y});
  };
  const click = async (selector,dy)=>{
    const [x,y] = await spot(selector,dy);
    for (const type of ["mousePressed","mouseReleased"])
      await send("Input.dispatchMouseEvent",{type,x,y,button:"left",buttons:type === "mousePressed" ? 1 : 0,clickCount:1});
  };
  await until(`typeof netRefs === "object" && !!$("save").onclick`,"起動しない");
  // 窓の×と同じ閉じ方。
  const close = async ()=>{
    cp.execFileSync("powershell",["-NoProfile","-Command","(Get-Process -Id "+app.pid+").CloseMainWindow()"]);
    for (let i=0; i<50 && app.exitCode === null; i++) await wait(200);
    assert.notEqual(app.exitCode,null,"窓が閉じない");
    socket.close();
  };
  return {app,send,run,until,over,click,close,heard};
}

(async()=>{
  if (await fetch(root+"/health").catch(()=>null)) throw Error("Theorenoneが起動中です");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"theo-native-refs-"));
  let app;
  const outside = [];
  const server = http.createServer((req,res)=>{ outside.push(req.url); res.end("ok"); });
  await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
  const link = "http://127.0.0.1:"+server.address().port+"/seen";
  try {
    app = await start(dir);
    await app.run(`setSong(blank,"小径");ViewMenu.showReference()`);
    await app.until(`!!document.querySelector(".nrQuery")?.offsetWidth`,"参考の欄が出ない");

    // 埋め込みの番地だけを足し、その中身は試験のページで返す。
    app.heard.set("Fetch.requestPaused",async e=>{
      if (e.request.url.startsWith(player)) {
        const html = `<body style="margin:0"><a href="${link}" target="_blank" style="display:block;height:100vh">サイトで見る</a>
          <script>parent.postMessage("埋め込み "+location.href,"*");onmousemove=()=>parent.postMessage("届いた","*")</script>`;
        return app.send("Fetch.fulfillRequest",{requestId:e.requestId,responseCode:200,
          responseHeaders:[{name:"Content-Type",value:"text/html;charset=utf-8"}],body:Buffer.from(html).toString("base64")});
      }
      const {body,base64Encoded} = await app.send("Fetch.getResponseBody",{requestId:e.requestId});
      const data = JSON.parse(base64Encoded ? Buffer.from(body,"base64") : body);
      if (data.row?.url === work) data.row.embed = player;
      return app.send("Fetch.fulfillRequest",{requestId:e.requestId,responseCode:e.responseStatusCode,
        responseHeaders:e.responseHeaders.filter(h=>!/^content-length$/i.test(h.name)),body:Buffer.from(JSON.stringify(data)).toString("base64")});
    });
    await app.send("Fetch.enable",{patterns:[{urlPattern:player+"*"},
      {urlPattern:root+"/refs/look",requestStage:"Response"},{urlPattern:root+"/refs/keep",requestStage:"Response"}]});
    await app.run(`window.fromFrame=[];addEventListener("message",e=>fromFrame.push(e.data));0`);

    await app.click(".nrQuery");
    await app.send("Input.insertText",{text:work});
    for (const type of ["rawKeyDown","keyUp"])
      await app.send("Input.dispatchKeyEvent",{type,key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
    await app.until(`document.querySelector('.nrRow .nrKeep')?.getAttribute("aria-pressed") === "true"`,"貼ったリンクが残らない");
    await app.until(`fromFrame.includes("埋め込み ${player}")`,"埋め込みが読み込まれない");
    const kept = await app.run(`document.querySelector(".nrRow .nrName").innerText`);

    // 中のリンクは窓を増やさず、本人のブラウザーで開く。
    assert.equal((await pages()).length,1);
    // 描かれる前の埋め込みを押すと、外側の画面に当たる。中へ届くまで待つ。
    for (let i=0; i<75 && !await app.run(`fromFrame.includes("届いた")`); i++) {
      await app.over("#netRefs iframe",20+i%2);
      await wait(200);
    }
    assert(await app.run(`fromFrame.includes("届いた")`),"埋め込みの中へ届かない");
    await app.click("#netRefs iframe",20);
    for (let i=0; i<150 && !outside.includes("/seen"); i++) await wait(200);
    assert(outside.includes("/seen"),"本人のブラウザーで開かない");
    assert.deepEqual((await pages()).map(t=>t.url.startsWith(root)),[true],"アプリの窓が増えた");
    // 別窓のパネルは今までどおり出る。
    await app.send("Runtime.evaluate",{expression:`window.apart=open("","_blank","popup,width=300,height=300")`,userGesture:true});
    for (let i=0; i<50 && (await pages()).length !== 2; i++) await wait(200);
    assert.equal((await pages()).length,2,"別窓のパネルが出ない");
    await app.run(`apart.close();0`);

    await app.close();
    app = null;
    await wait(1000);
    app = await start(dir);
    await app.run(`ViewMenu.showReference()`);
    await app.until(`!!document.querySelector(".nrRow .nrName")`,"残した物が並ばない");
    assert.equal(await app.run(`document.querySelectorAll(".nrRow").length`),1);
    assert.equal(await app.run(`document.querySelector(".nrRow .nrName").innerText`),kept);
    const rows = await app.run(`netRefs.request("own",{text:"",media:[],ids:[],from:0,count:9}).then(r=>r.rows.map(r=>r.url))`);
    assert.deepEqual(rows,[work]);
    await app.close();
    app = null;
    console.log("Native references, embed, outside link and reopen passed");
  } finally {
    app?.app.kill();
    server.closeAllConnections();
    server.close();
    await wait(1500);
    try { fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:500}); } catch {}
  }
})().catch(e=>{ console.error(e); process.exitCode = 1; });

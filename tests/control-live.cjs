if (require("./app.cjs").standalone(module)) return;
// The real executable, the real page: read, propose, compare, adopt, and be refused.
const {chromium}=require("playwright"),assert=require("node:assert/strict"),path=require("node:path");
const {spawn}=require("node:child_process"),{once}=require("node:events");
const exe=path.resolve("target/release/theorenone"+(process.platform==="win32"?".exe":""));
const {url}=require("./app.cjs");
(async()=>{
const browser=await chromium.launch({channel:"msedge"});
const connect=async page=>{
  await page.evaluate(()=>$("aiMore").open=true);
  await page.click("#control");await page.click("#external > summary");await page.click("#bridge");
  const token=await page.textContent("#token");
  await page.keyboard.press("Escape");
  return token;
};
const run=async(token,args,input="")=>{
  const child=spawn(exe,args,{env:{...process.env,THEORENONE_SESSION:token},windowsHide:true});
  let out="",err="";child.stdout.on("data",d=>out+=d);child.stderr.on("data",d=>err+=d);
  child.stdin.end(input);
  const [code]=await once(child,"close");
  return {code,out,err};
};
try{
  const page=await browser.newPage();page.setDefaultTimeout(20000);
  await page.goto(url);
  const token=await connect(page);
  const read=await run(token,["inspect","--json","{}"]);
  assert.equal(read.code,0,read.err+read.out);
  const inspected=JSON.parse(read.out);
  const find=(value,key)=>{
    if(!value||typeof value!=="object")return;
    if(key in value)return value[key];
    for(const v of Object.values(value)){const found=find(v,key);if(found!==undefined)return found;}
  };
  const revision=find(inspected,"revision"),source=find(inspected,"source");
  assert(revision&&source.includes("tempo 120"));
  const change=(base,request,before,after)=>JSON.stringify({base,request,input:{changes:[{line:source.split("\n").indexOf("tempo 120")+1,before:["tempo "+before],after:["tempo "+after],purpose:"速さ"}]}});

  const stale=await run(token,["propose","--json","-"],change("old","edit-old",120,95));
  assert.notEqual(stale.code,0);
  assert.equal(await page.inputValue("#tempo"),"120");

  const proposed=await run(token,["propose","--json","-"],change(revision,"edit-1",120,95));
  assert.equal(proposed.code,0,proposed.err+proposed.out);
  assert.equal(await page.inputValue("#tempo"),"95");
  const again=await run(token,["propose","--json","-"],change(revision,"edit-1",120,95));
  assert.equal(again.code,0,again.err+again.out);
  assert.equal(await page.inputValue("#tempo"),"95");
  assert.equal((await run(token,["status","--request","edit-1"])).code,0);
  await page.click("#accept");
  assert.equal(await page.inputValue("#tempo"),"95");

  const mcp=spawn(exe,["mcp"],{env:{...process.env,THEORENONE_SESSION:token},windowsHide:true});
  let buffer="";const waiting=new Map();
  mcp.stdout.on("data",d=>{
    buffer+=d;let end;
    while((end=buffer.indexOf("\n"))>=0){
      const line=buffer.slice(0,end).trim();buffer=buffer.slice(end+1);
      if(line){const m=JSON.parse(line);waiting.get(m.id)?.(m);}
    }
  });
  let id=0;
  const call=(method,params)=>new Promise((done,fail)=>{
    const n=++id,timer=setTimeout(()=>fail(Error("No reply: "+method)),20000);
    waiting.set(n,m=>{clearTimeout(timer);done(m);});
    mcp.stdin.write(JSON.stringify({jsonrpc:"2.0",id:n,method,params})+"\n");
  });
  try{
    const hello=await call("initialize",{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"test",version:"1"}});
    assert(hello.result,JSON.stringify(hello));
    mcp.stdin.write(JSON.stringify({jsonrpc:"2.0",method:"notifications/initialized"})+"\n");
    const tools=(await call("tools/list",{})).result.tools.map(t=>t.name);
    assert(tools.some(t=>t.endsWith("inspect"))&&tools.some(t=>t.endsWith("propose")),tools.join());
    assert(!tools.some(t=>/approve/.test(t)));
    const name=tools.find(t=>t.endsWith("inspect"));
    const seen=await call("tools/call",{name,arguments:{}});
    assert(!seen.result.isError,JSON.stringify(seen));
    assert(JSON.stringify(seen).includes("tempo 95"));

    // A second screen takes over; the first says so and the old key stops working.
    const other=await browser.newPage();other.setDefaultTimeout(20000);
    await other.goto(url);
    const next=await connect(other);
    await page.getByText("別の画面で接続しました").first().waitFor();
    const refused=await call("tools/call",{name,arguments:{}});
    assert(refused.error||refused.result.isError);
    assert.notEqual((await run(token,["inspect","--json","{}"])).code,0);
    assert.equal((await run(next,["inspect","--json","{}"])).code,0);
  }finally{mcp.stdin.end();mcp.kill();}
  console.log("control-live OK");
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});

const runner=require("./app.cjs");
if(runner.standalone(module)) return;
const {once}=require("node:events"),{setTimeout:wait}=require("node:timers/promises");
const assert=require("node:assert/strict");
const {seed,row,call}=require("./moment-data.cjs");
(async()=>{
  const source=seed(62);
  let app;
  async function start(){
    app=runner.launch(process.env);
    for(let i=0;i<100;i++){
      const r=await fetch(runner.url+"/health",{signal:AbortSignal.timeout(300)}).catch(()=>null);
      if(r?.headers.get("X-Theorenone-Pid")===String(app.pid)) return;
      if(app.exitCode!==null) break;
      await wait(100);
    }
    throw Error("起動できません");
  }
  async function kill(){
    if(!app || app.exitCode!==null || app.signalCode) return;
    const done=once(app,"exit");
    app.kill("SIGKILL");
    await done;
  }
  try {
    await start();
    let count=0;
    const created=new Date().toISOString();
    for(const action of ["move","keep","rename"]) for(const delay of [1,8,25,80]) {
      const item={...row,b:61*44100,uuid:crypto.randomUUID(),extra:"x".repeat(300000)};
      const raw=JSON.stringify([item]);
      const saved=action==="rename" ? await call("keep",{row:item,created}) : null;
      if(saved) count++;
      const data=saved ? {id:saved.uuid,seen:saved.mark,before:item.rangeName,name:"次"} :
        action==="move"?{raw,ids:[item.uuid]}:{row:item,created};
      const pending=call(action,data).catch(()=>null);
      await wait(delay);
      await kill();
      await pending;
      await start();
      const list=await call("list",{raw:"[]"});
      assert.equal(list.unreadable,0);
      const plus=list.items.length-count;
      assert(plus===0 || (!saved && plus===1));
      if(action==="move") {
        await call("move",data);
        assert.equal((await call("list",{raw})).items.length,count+1);
        count++;
      } else count+=plus;
      const current=await call("list",{raw:"[]"});
      assert.equal(current.items.length,count);
      const id=saved?.uuid ?? (action==="move"?item.uuid:plus && current.items[0].uuid);
      if(!id) continue;
      const opened=await call("open",{id});
      assert([item.rangeName,...(saved?["次"]:[])].includes(opened.rangeName));
      const {mark,excerpt,...rest}=opened;
      assert(mark);
      assert.deepEqual(excerpt,{a:item.a,b:item.b});
      assert.deepEqual(rest,{...item,uuid:id,rangeName:opened.rangeName});
      assert.deepEqual((await call("audio",{id})).subarray(44),source.subarray(44+2*item.a,44+2*item.b));
    }
  } finally {await kill();}
})().catch(e=>{console.error(e.message.slice(0,100));process.exitCode=1;});

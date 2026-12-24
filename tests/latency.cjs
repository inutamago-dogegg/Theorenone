const {chromium}=require("playwright"),assert=require("node:assert/strict"),path=require("node:path")
;(async()=>{
 const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await b.newPage()
 await p.goto("http://127.0.0.1:17846")
 await p.setInputFiles("#file",path.join(process.env.LOCALAPPDATA,"Theorenone","validation","roundtrip.theo"))
 await p.waitForFunction(()=>model.plan.notes.length===2076)
 const result=await p.evaluate(async()=>{
 const plan={...model.plan,end:8000,notes:model.plan.notes.filter(n=>n.start<8000).map(n=>({...n,track:0,gain:.1}))}
 const source=new Int16Array(await request("strip",plan),44)
 const test=async types=>{
   const next=await prepareInstruments({...plan,inserts:[types.map(([plugin,state])=>({native:true,plugin,state}))]})
   return new Int16Array(await request("asset/"+next.regions[0].id,{}),44)
 }
 const neutral=await test([["limiter",-1]])
 const compressed=await test([["gain",18],["limiter",-30]])
 const peak=data=>data.reduce((a,n)=>Math.max(a,Math.abs(n)),0)
 return [source.length,neutral.length,peak(source),neutral.reduce((a,x,i)=>Math.max(a,Math.abs(x-source[i])),0),peak(compressed)]
 })
 console.log(result)
 assert.equal(result[0],result[1]);assert(result[2]>100);assert(result[3]<=1);assert(result[4]>990&&result[4]<1040)
 }finally{await b.close()}
})()

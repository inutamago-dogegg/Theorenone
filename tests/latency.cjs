if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict"),path=require("node:path")
;(async()=>{
 const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await b.newPage()
 await p.goto(require("./app.cjs").url)
 await p.setInputFiles("#file",path.join(process.env.THEORENONE_FIXTURES,"roundtrip.theo"))
 await p.waitForFunction(()=>model.plan.notes.length===2076)
 const result=await p.evaluate(async()=>{
 const plan={...model.plan,end:8000,notes:model.plan.notes.filter(n=>n.start<8000).map(n=>({...n,track:0,gain:.1}))}
 // Compare identical performed note lengths before and after the neutral insert.
 const source=new Int16Array(await request("strip",pedalPlayback(plan)),44)
 const test=async types=>{
   const next=await prepareInstruments({...plan,inserts:[types.map(([plugin,state])=>({native:true,plugin,state}))]})
   return new Int16Array(await request("asset/"+next.regions[0].id,{}),44)
 }
 const neutral=await test([["limiter",-1]])
 const compressed=await test([["gain",18],["limiter",-30]])
 const peak=data=>data.reduce((a,n)=>Math.max(a,Math.abs(n)),0)
 const outputFx=parse(blank+"\noutput_fx 3 processor gain -6 0\noutput_fx 0 processor gain -6 0").plan.outputFx
 const busPlan={...plan,outputFx,channels:[{track:0,bus:3,lowpass:22000,drive:0,send:0,delay:0,mono:false,invert:false,bus_gain:1,automation:[]}]}
 const routed=await prepareInstruments(busPlan)
 const both=peak(new Int16Array(await request("strip",routed),44))
 const direct=peak(new Int16Array(await request("strip",await prepareInstruments({...busPlan,channels:[]})),44))
 if(await prepareInstruments(routed)!==routed)throw Error("double render")
 if(Math.abs(both-peak(source)*.251)>3||Math.abs(direct-peak(source)*.501)>3)throw Error(JSON.stringify({both,direct,before:peak(source)}))
 const auxPlan=parse(blank.replace("mix 80","aux 3 50\n  mix 80")+"\noutput_fx 3 processor gain -6 0").plan
 const sends=await prepareInstruments({...plan,channels:auxPlan.channels,outputFx:auxPlan.outputFx})
 const summed=peak(new Int16Array(await request("strip",sends),44))
 if(sends.regions.length!==2||Math.abs(summed-peak(source)*1.2506)>4)throw Error("send level "+summed)
 const quiet=await prepareInstruments({...plan,channels:parse(blank.replace("mix 80","aux 3 50\n  mix 80")+"\nbus 3 100 1").plan.channels})
 if(quiet.regions.length)throw Error("muted send")
 if(!workerLoads.size||![...workerLoads.values()].every(x=>Number.isFinite(x.ratio)))throw Error("missing CPU measurements")
 return [source.length,neutral.length,peak(source),neutral.reduce((a,x,i)=>Math.max(a,Math.abs(x-source[i])),0),peak(compressed)]
 })
 console.log(result)
 assert.equal(result[0],result[1]);assert(result[2]>100);assert(result[3]<=1);assert(result[4]>990&&result[4]<1040)
 }finally{await b.close()}
})()

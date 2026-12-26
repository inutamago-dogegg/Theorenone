if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),path=require("node:path"),assert=require("node:assert/strict")
;(async()=>{
 const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(120000)
 await p.goto(require("./app.cjs").url)
 await p.setInputFiles("#file",path.join(process.env.THEORENONE_FIXTURES,"roundtrip.theo"))
 await p.waitForFunction(()=>model.plan.notes.length===2076)
 const results=await p.evaluate(async()=>{
   const events=model.plan.notes
   const first=Math.min(...events.map(n=>n.start))
   const excerpt=events.filter(n=>n.start<first+1920).map(n=>({...n,start:n.start-first,track:0}))
   const loaded=await plugin({plugin:"Vital.vst3",action:"probe"})
   const v={state:loaded.id,plugin:"Vital.vst3",freeze:"-"}
   const test=blank.replace('mix 80','vst Vital.vst3 '+v.state+' -\n  mix 80')
const packed=await pack(parse(test),true)
const restored=parse(await unpack(packed)).tracks[0].vst
if(restored.state===v.state||enabledStates.has(stateKey(restored)))throw Error("import must isolate state")
const original=await request("voice-state/"+v.state,{})
if(await contentId(original)!==await contentId(await request("voice-state/"+restored.state,{})))throw Error("state mismatch")
v.state=restored.state
const info=await plugin({action:'parameters',plugin:v.plugin,state:v.state});
   const param=info.result.controls.find(item=>item.key==='volume')??info.result.controls[0];
   v.parameters=[{id:v.plugin,param:param.key,tick:480,value:0}];
   const score={...model.plan,notes:excerpt,instruments:[v]}
   let protectedState=false
   try{await prepareInstruments(score)}catch(e){protectedState=e.message.includes("有効化")}
   enableInstrument(v)
   const a=await prepareInstruments(score),b=await prepareInstruments(score)
   const c=await prepareInstruments({...score,notes:excerpt.slice(0,-1)})
   const routed=await prepareInstruments({...score,notes:excerpt.map(n=>({...n,detune:15})),instruments:[{...v,eventBus:0,output:0}]})
   const busPcm=new Int16Array(await request("asset/"+routed.regions[0].id,{}),44)
   if(!busPcm.some(x=>x!==0)||busPcm.slice(Math.round(timeline(score).seconds(480)*44100)*2+22050).some(x=>x!==0))throw Error("VST3 port automation")
   const wave=await request("asset/"+a.regions[0].id,{})
   const pcm=new Int16Array(wave,44),split=Math.round(timeline(score).seconds(480)*44100)*2;
   function rms(a){return Math.sqrt(a.reduce((sum,n)=>sum+n*n,0)/a.length)}
   return [param.key,rms(pcm.slice(0,split)),rms(pcm.slice(split+22050)),protectedState,a.notes.length,a.regions[0].id===b.regions[0].id,c.regions[0].id!==a.regions[0].id,new Int16Array(wave,44).some(x=>x!==0)]
 })
 console.log(results)
 assert.equal(results[0],'volume'); assert(results[1]>0); assert.equal(results[2],0);
 assert.deepEqual(results.slice(3),[true,0,true,true,true])
 }finally{await browser.close()}
})()

if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
 const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await browser.newPage()
 await p.goto(require("./app.cjs").url)
 const status=await p.evaluate(async()=>{
  const key=await storeAudio(new AudioBuffer({numberOfChannels:2,length:44100,sampleRate:44100}))
  edit(lines=>lines.splice(tr.end,0,"  region "+key+" 0 0 44100"))
  const file=await pack(model),data=new Uint8Array(await file.arrayBuffer())
  const clean=parse(await unpack(file))
  data[data.length-1]^=1
  let failed=false
  try{await unpack(new Blob([data]))}catch(e){failed=e.message.includes("一致しません")}
  const loaded=await plugin({action:"probe",plugin:"Vital.vst3"})
  const info=await plugin({action:"diagnose",state:loaded.id})
  const current=await plugin({action:"version",plugin:"Vital.vst3"})
  return [failed,clean.plan.regions.length,info.result.exists,!!info.result.version,info.result.version===current.result.version]
 })
 assert.deepEqual(status,[true,1,true,true,true])
 console.log("integrity and version OK")
 }finally{await browser.close()}
})()

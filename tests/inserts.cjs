if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),assert=require('node:assert/strict')
;(async()=>{
 const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await b.newPage()
 await p.goto(require("./app.cjs").url)
 const result=await p.evaluate(async()=>{
 const key=await storeAudio(new AudioBuffer({numberOfChannels:2,length:44100,sampleRate:44100}))
 edit(lines=>lines.splice(tr.end,0,"  region "+key+" 0 0 44100","  insert a.vst3 "+"1".repeat(32)+" 0","  insert b.vst3 "+"2".repeat(32)+" 0"))
 const calls=[]
 plugin=async args=>{
  if(args.action==='list')return {result:[]}
  calls.push(args.plugin)
  return {id:args.source,result:{latency:1852,frames:352800}}
 }
 let blocked=false
 try{await prepareInstruments(model.plan)}catch(e){blocked=e.message.includes("有効化")}
 tr.inserts.forEach(enableInstrument)
 const a=await prepareInstruments(model.plan)
 await prepareInstruments(model.plan)
 return [blocked,a.regions.length,a.inserts.length,calls]
 })
 assert.deepEqual(result,[true,1,0,["a.vst3","b.vst3"]])
 await require("./menu.cjs").press(p,"sound")
 await p.click('[data-sound="1"]')
 await p.locator("#insertList").getByText("↓",{exact:true}).first().click()
 assert.equal(await p.evaluate(()=>tr.inserts[0].plugin),"b.vst3")
 await p.locator("#insertList").getByText("バイパス",{exact:true}).first().click()
 assert(await p.evaluate(()=>tr.inserts[0].bypass))
 await p.keyboard.press("Escape")
 await p.click("#undo")
 assert.equal(await p.evaluate(()=>tr.inserts[0].bypass),false)
 await p.click("#console");await p.locator("#routingIssues button").filter({hasText:"42.0 ms"}).first().click();assert.equal(await p.locator(".latencyInfo[open]").count(),2);console.log("inserts OK")
 }finally{await b.close()}
})()

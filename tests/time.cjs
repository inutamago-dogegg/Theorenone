if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(15000)
 await p.goto(require("./app.cjs").url)
 await p.click('#tempoMap')
 await p.fill('#atBar','2');await p.fill('#meterN','6');await p.selectOption('#meterD','8')
 await p.click('#setMeter')
 await p.fill('#atBar','3');await p.fill('#newBpm','90');await p.selectOption('#tempoShape','linear')
 await p.click('#setTempo')
 assert.deepEqual(await p.evaluate(()=>[model.tempoPoints[0].tick,model.tempoPoints[0].shape,model.plan.tempos.length]),[6720,'linear',224])
 await p.keyboard.press('Escape')
 await p.reload()
 assert.equal(await p.evaluate(()=>model.grid.at(3)),6720)
 assert(await p.evaluate(async()=> (await request("midi0",model.plan)).byteLength>1200))
 console.log("time OK")
 }finally{await browser.close()}
})()

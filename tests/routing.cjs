if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(10000)
 await p.goto(require("./app.cjs").url)
 await p.click('#newtrack')
 await require("./menu.cjs").press(p,"effectsTab")
 const ratio=p.locator('#compressRatioValue')
 await ratio.fill('4')
 await ratio.press('Enter')
 assert.equal(await p.inputValue('#compressRatio'),'4')
 await p.click('#effectRoute > summary')
 assert.equal(await p.evaluate(()=>model.plan.channels[0].tone.ratio),4)
 await p.selectOption('#busOut','3')
 await p.fill('#busGain','70')
 await p.selectOption('#sideKey',{index:1})
 await p.click('#routeApply')
 assert.deepEqual(await p.evaluate(()=>model.plan.channels.map(x=>[x.bus_gain,x.sidechain])),[[.7,0]])
 await p.check('#busMute')
 await p.click('#routeApply')
 assert.equal(await p.evaluate(()=>model.plan.channels[0].bus_gain),0)
 await require("./menu.cjs").reveal(p,"point")
 for(let [lane,at,value] of [[4,0,800],[4,480,12000],[1,0,80],[1,480,20],[0,120,60]]){
   await p.selectOption('#lane',{index:lane})
   await p.fill('#autoTime',String(at))
   await p.fill('#autoValue',String(value))
   await p.click('#point')
 }
 assert.equal(await p.evaluate(()=>model.plan.channels[0].automation.length),5)
 await p.click('[data-view="Arrange"]')
 await require("./menu.cjs").press(p,"render")
 await p.selectOption('#stem','-5')
 const [download]=await Promise.all([p.waitForEvent('download'),p.click('#bounce')])
 assert.match(download.suggestedFilename(),/bus3/)
 const tracks=await p.evaluate(async()=>{
 const orig=request
 let result
 try{
 request=async(path,plan)=>{
 result=[path,plan.regions.map(r=>r.track),plan.channels.length];return wavBytes(44100)
 }
 const plan={...model.plan,regions:[{track:0},{track:1}]}
 exportAudio({...model,plan},{dry:true,stem:1,to:200})
 await new Promise(r=>setTimeout(r,50))
 return result
 }finally{request=orig}
 })
 assert.match(tracks[0],/^audio\/0\//)
 assert.deepEqual(tracks.slice(1),[[1],0])
 console.log("routing OK")
 }finally{await browser.close()}
})()

if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),assert=require('node:assert/strict')
;(async()=>{
const b=await chromium.launch({channel:'msedge',args:['--mute-audio']})
try{
const p=await b.newPage()
p.setDefaultTimeout(10000)
await p.goto(require("./app.cjs").url)
await p.evaluate(async()=>{
const key=await storeAudio(new AudioBuffer({numberOfChannels:2,length:44100,sampleRate:44100}))
edit(lines=>lines.splice(tr.end,0,"  region "+key+" 0 0 44100","  vst placeholder.vst3 "+"1".repeat(32)+" "+key))
})
await require("./menu.cjs").press(p,"sound")
await p.click("#resumeInstrument")
assert.equal(await p.evaluate(()=>tr.vst.freeze),"-")
assert.equal(await p.evaluate(()=>model.plan.regions.length),0)
await p.click('[data-sound="1"]')
for(const id of ["0","3"]){
await p.selectOption("#fxTarget",id)
await p.getByRole("button",{name:"挿入",exact:true}).click()
assert.equal(await p.evaluate(id=>model.plan.outputFx[id]?.[0]?.plugin,id),"limiter")
}
await p.keyboard.press("Escape")
for(let i=0;i<3;i++)await p.click("#undo")
assert.equal(await p.evaluate(()=>tr.vst.freeze===model.plan.regions[0].id),true)
console.log("resume and output inserts OK")
}finally{await b.close()}
})()

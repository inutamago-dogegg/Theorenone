if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await browser.newPage()
await p.goto(require("./app.cjs").url)
const beats=await p.evaluate(()=>{
const grid=meterGrid(4,4,[[3840,6,8]])
return [...grid.beatsBetween(1,3840),...grid.beatsBetween(3840,5280)]
})
assert.deepEqual(beats,[[960,false],[1920,false],[2880,false],[3840,true],[4320,false],[4800,false]])
assert.equal(await p.getAttribute("#metronome","aria-pressed"),"false")
const wav=()=>p.evaluate(async()=>contentId(await request("wav",model.plan)))
const before=await wav()
await p.click("#metronome")
await p.click("#play")
await p.waitForFunction(()=>clickNodes.size>0)
await p.click("#stop")
assert.equal(await p.evaluate(()=>clickNodes.size),0)
assert.equal(await wav(),before)
await p.reload()
assert.equal(await p.getAttribute("#metronome","aria-pressed"),"true")
console.log("metronome OK")
}finally{await browser.close()}
})()

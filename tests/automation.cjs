if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await b.newPage()
p.setDefaultTimeout(15000)
await p.goto(require("./app.cjs").url)
await p.evaluate(()=>update(blank.replace("bars 4","bars 4\n    level 120 100 0\n    room_send 120 40 2").replace("at bar 1 use part1","level 0 80 1\n  at bar 2 use part1\n  at bar 6 use part1")))
const points=()=>p.evaluate(()=>model.plan.channels[0].automation.map(x=>[x.tick,x.value]))
assert.deepEqual(await points(),[[0,.8],[3960,1],[19320,1],[3960,.4],[19320,.4]])
await require("./menu.cjs").press(p,"effectsTab");await require("./menu.cjs").reveal(p,"autoAnchor");await p.selectOption("#autoAnchor","clip");await p.click("#batchPoints summary")
for(const box of await p.locator("#pointRows input").all())await box.check()
await p.fill("#movePoints","120");await p.fill("#scalePoints","50");await p.click("#applyPoints")
assert.deepEqual(await points(),[[0,.8],[4080,.5],[19440,.5],[4080,.2],[19440,.2]])
await p.click('[data-view="Arrange"]');await p.click("#undo")
assert.equal((await points())[1][0],3960)
console.log("automation OK")
}finally{await b.close()}
})()

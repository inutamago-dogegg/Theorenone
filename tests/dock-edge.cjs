if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await browser.newPage()
p.setDefaultTimeout(6000)
await p.goto(require("./app.cjs").url)
const panel=p.locator("#studio"),edge=p.locator(".dockEdge:visible").first()
const open=async name=>p.click("[data-view="+name+"]")
const size=async axis=>(await panel.boundingBox())[axis]
await open("Sound")
const before=await size("width")
const r=await edge.boundingBox()
await p.mouse.move(r.x+4,r.y+40)
await p.mouse.down()
await p.mouse.move(r.x-56,r.y+40,{steps:5})
await p.mouse.up()
assert.equal(await size("width"),before+60)
await open("Compose")
await open("Sound")
assert.equal(await size("width"),before+60)
await p.click("#control")
await p.waitForFunction(()=>document.querySelector('.dockEdge[aria-orientation=horizontal]:not([hidden])'))
let h=await size("height")
await edge.press("ArrowUp")
assert.equal(await size("height"),Math.round(h+12))
await p.click("#handoff summary")
for(const id of ["song","track","clip"]){
await p.selectOption("#shareLevel",id)
const value=await p.inputValue("#contextPreview")
assert.match(value,/BPM/)
assert.doesNotMatch(value,/undefined|Track_01|Untitled|NaN|midi_original/)
}
console.log("dock and context OK")
}finally{await browser.close()}
})()

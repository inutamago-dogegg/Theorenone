if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),path=require("node:path"),assert=require("node:assert/strict")
;(async()=>{
const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try {
const p=await browser.newPage()
p.setDefaultTimeout(20000)
await p.goto(require("./app.cjs").url)
const set=(id,name)=>p.setInputFiles("#"+id,path.join(process.env.THEORENONE_FIXTURES,name))
await set("file","roundtrip.theo")
await p.waitForFunction(()=>model.plan.notes.length===2076)
await p.click("#library")
await set("refFile","Chopin-Op55-2.ogg")
await p.waitForFunction(()=>$("metrics").textContent.includes("RMS"))
await p.fill("#refStart","8")
await p.fill("#refEnd","14")
await p.click("[data-ref=balance]")
for(const mode of ["stereo","mid","low","high"]){
await p.selectOption("#compareMode",mode)
await p.click("#compareA")
await p.waitForFunction(()=>$("matchInfo").textContent.startsWith("A "))
await p.evaluate(()=>window.testPair=audition)
await p.click("#compareB")
assert(await p.evaluate(()=>testPair===audition&&$("matchInfo").textContent.startsWith("B ")))
await p.click("#stopRef")
assert(await p.evaluate(()=>!audition))
}
console.log("comparison OK")
}finally{await browser.close()}
})()

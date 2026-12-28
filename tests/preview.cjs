if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await browser.newPage()
await p.goto(require("./app.cjs").url)
const result=await p.evaluate(async()=>{
const file=await pack(model,false,false,true)
const original=await request("wav",model.plan)
await openProjectFile(new File([file],"preview.theopack"))
const data=await packageAudio.arrayBuffer()
const bytes=new Uint8Array(await file.arrayBuffer())
bytes[bytes.length-1]^=1
let blocked=false
try{await unpack(new Blob([bytes]))}catch{blocked=true}
return [await contentId(data)===await contentId(original),blocked]
})
assert.deepEqual(result,[true,true])
await require("./menu.cjs").press(p,"recovery")
await p.waitForFunction(()=>document.querySelector("#includedMix audio")?.duration>0)
await p.evaluate(()=>document.querySelector("#includedMix audio").play())
await p.keyboard.press("Escape")
await p.evaluate(()=>update(src+"\noutput_fx 0 insert missing.vst3 "+"1".repeat(32)+" 0"))
await require("./menu.cjs").press(p,"recovery");await p.click("#checkFiles")
await p.waitForFunction(()=>$("fileReport").textContent.includes("Master FX 1"))
await p.keyboard.press("Escape")
await require("./menu.cjs").press(p,"fresh")
assert.equal(await p.evaluate(()=>packageAudio),null)
console.log("portable mix OK")
}finally{await browser.close()}
})()

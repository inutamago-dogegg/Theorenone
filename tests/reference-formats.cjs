if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),path=require("node:path"),assert=require("node:assert/strict")
;(async()=>{
const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await browser.newPage()
p.setDefaultTimeout(30000)
await p.goto(require("./app.cjs").url)
await p.setInputFiles("#file",path.join(process.env.THEORENONE_FIXTURES,"roundtrip.theo"))
await p.waitForFunction(()=>model.plan.notes.length===2076)
const source=await p.evaluate(async()=>{
const wav=await request("audio/0/16000",model.plan)
const response=await fetch("/encode/mp3",{method:"POST",body:wav})
if(!response.ok)throw Error(await response.text())
window.clips=[wav,await response.arrayBuffer()]
return contentId(wav)
})
for(const [i,ext] of ["wav","mp3"].entries()){
await p.click("#library")
await p.evaluate(({i,ext})=>{
const dt=new DataTransfer()
dt.items.add(new File([clips[i]],"reference."+ext,{type:i?"audio/mpeg":"audio/wav"}))
$("refFile").files=dt.files;$("refFile").dispatchEvent(new Event("change"))
},{i,ext})
await p.waitForFunction(()=>$("estimates").textContent.includes("flux-autocorrelation"))
await p.click("#refFine summary");await p.fill("#beatOffset","0.125")
await p.fill("#refBeats","3")
await p.fill("#refAccent","1")
await p.selectOption("#analysisMode","transient")
await p.waitForFunction(()=>$("estimates").textContent.includes("differenced-flux"))
assert.equal(await p.inputValue("#beatOffset"),"0.125")
assert.equal(await p.inputValue("#refBeats"),"3")
assert.equal(await p.inputValue("#refAccent"),"1")
await p.keyboard.press("Escape")
assert.equal(await p.evaluate(async()=>contentId(await request("audio/0/16000",model.plan))),source)
}
console.log("reference WAV, MP3 OK")
}finally{await browser.close()}
})()

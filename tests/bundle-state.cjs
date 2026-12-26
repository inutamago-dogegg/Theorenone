if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const root=require("./app.cjs").url
for(const path of ["/voice-state","/voice-state/invalid","/sf2/invalid"]){
assert.equal((await fetch(root+path)).status,403)
assert.equal((await fetch(root+path,{method:"POST"})).status,403)
}
const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await browser.newPage()
await p.goto(root)
const result=await p.evaluate(async()=>{
const buffer=new Uint8Array(16000100)
buffer.set(new TextEncoder().encode(JSON.stringify({name:"Integration",version:"0"})+"\n"))
const response=await fetch("/voice-state",{method:"POST",body:buffer})
if(!response.ok)throw Error(await response.text())
const state=await response.text()
const song=parse(blank+"\noutput_fx 2 insert test.vst3 "+state+" 0")
const file=await pack(song,true)
const other=parse(await unpack(file))
const imported=other.plan.outputFx[2][0]
return [imported.state!==state,!enabledStates.has(stateKey(imported)),await contentId(buffer)===await contentId(await request("voice-state/"+imported.state,{}))]
})
assert.deepEqual(result,[true,true,true])
console.log("bundle settings and origin checks OK")
}finally{await browser.close()}
})()

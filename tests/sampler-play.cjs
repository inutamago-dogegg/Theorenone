if (require("./app.cjs").standalone(module)) return;
const songs=require('./own-songs.cjs'), {short,wave}=songs.create();
const {chromium}=require("playwright"),path=require("node:path"),assert=require("node:assert/strict")
;(async()=>{
const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await b.newPage()
await p.goto(require("./app.cjs").url)
await songs.open(p,short);
await p.uncheck("#playIn")
const before=await p.evaluate(async()=>contentId(await request("audio/0/8000",model.plan)))
await require("./menu.cjs").press(p,"library")
await p.setInputFiles("#refFile",wave.file)
await p.waitForFunction(()=>$("metrics").textContent.includes("RMS"))
await p.fill("#refStart","8");await p.fill("#refEnd","9")
await p.click("#refFine summary");await p.fill("#refRoot","63");await p.click("[data-ref=use]");await p.click("#bringSample")
await p.waitForFunction(()=>model.plan.zones.length===1)
await p.keyboard.press("Escape")
const result=await p.evaluate(async()=>{
const n=model.plan.notes[0],prior=src
midiMessage({data:[144,n.pitch,n.vel]})
await new Promise(resolve=>setTimeout(resolve,250))
midiMessage({data:[128,n.pitch,0]})
const wav=await request("audio/0/8000",model.plan)
return [src===prior,model.plan.notes.length,model.plan.zones[0].length,new Int16Array(wav,44).some(x=>x!==0),await contentId(wav)]
})
assert.deepEqual(result.slice(0,4),[true,short.notes.length,wave.rate,true])
assert.notEqual(result[4],before)
console.log("sampler audition and bounce OK")
}finally{await b.close()}
})()

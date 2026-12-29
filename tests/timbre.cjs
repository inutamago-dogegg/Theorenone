if (require("./app.cjs").standalone(module)) return;
const songs=require('./own-songs.cjs'), {dir,short}=songs.create();
const {chromium}=require("playwright"),assert=require("node:assert/strict"),path=require("node:path")
;(async()=>{
const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await b.newPage()
await p.goto(require("./app.cjs").url)
await songs.open(p,short);
const first=await p.evaluate(async()=>contentId(await request("midi",model.plan)))
await require("./sound-steps.cjs").choose(p,"Drums","commit")
const save=async(id,name)=>{
const [dl]=await Promise.all([p.waitForEvent("download"),require("./menu.cjs").press(p,id)])
await dl.saveAs(path.join(dir,name))
}
await p.route("**/songs/save",async route=>{
const bytes=route.request().postDataBuffer()
await require("node:fs/promises").writeFile(path.join(dir,"timbre.theo"),bytes.subarray(bytes.indexOf(10)+1))
await route.fulfill({body:JSON.stringify({id:"mock",name:"timbre.theo",path:"timbre.theo",version:"1"})+"\n"})
})
await Promise.all([p.waitForResponse("**/songs/save"),p.click("#save")])
await p.waitForFunction(()=>!saving)
await require("./menu.cjs").press(p,"fresh")
await p.setInputFiles("#file",path.join(dir,"timbre.theo"))
await p.waitForFunction(n=>model.plan.notes.length===n,short.notes.length)
await p.click("#openSoundList")
assert.equal(await p.textContent("#soundNow"),"今の音　Drums")
await p.click("#soundClose")
assert.equal(await p.evaluate(async()=>contentId(await request("midi",model.plan))),first)
await save("midi","timbre.mid")
songs.verifyMidi(path.join(dir,"timbre.mid"),short,960)
console.log("timbre and MIDI separation OK")
}finally{await b.close()}
})()

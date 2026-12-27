if (require("./app.cjs").standalone(module)) return;
// D16-D substitution check on the supplied CC0 performance. No note or tempo edits.
const {chromium}=require("playwright"),assert=require("node:assert/strict"),path=require("node:path")
const root=path.join(process.env.THEORENONE_FIXTURES)
;(async()=>{
const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await b.newPage()
await p.goto(require("./app.cjs").url)
await p.setInputFiles("#file",path.join(root,"Op126-timing.mid"))
await p.waitForFunction(()=>model.plan.notes.length===2076)
const first=await p.evaluate(async()=>contentId(await request("midi",model.plan)))
await require("./sound-steps.cjs").choose(p,"Drums","commit")
const save=async(id,name)=>{
const [dl]=await Promise.all([p.waitForEvent("download"),p.click("#"+id)])
await dl.saveAs(path.join(root,name))
}
await p.route("**/songs/save",async route=>{
const bytes=route.request().postDataBuffer()
await require("node:fs/promises").writeFile(path.join(root,"timbre.theo"),bytes.subarray(bytes.indexOf(10)+1))
await route.fulfill({body:JSON.stringify({id:"mock",name:"timbre.theo",path:"timbre.theo",version:"1"})+"\n"})
})
await Promise.all([p.waitForResponse("**/songs/save"),p.click("#save")])
await p.waitForFunction(()=>!saving)
await p.click("#fresh")
await p.setInputFiles("#file",path.join(root,"timbre.theo"))
await p.waitForFunction(()=>model.plan.notes.length===2076)
await p.click("#openSoundList")
assert.equal(await p.textContent("#soundNow"),"今の音　Drums")
await p.click("#soundClose")
assert.equal(await p.evaluate(async()=>contentId(await request("midi",model.plan))),first)
await save("midi","timbre.mid")
console.log("timbre and MIDI separation OK")
}finally{await b.close()}
})()

if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await b.newPage()
p.setDefaultTimeout(15000)
await p.goto(require("./app.cjs").url)
await p.evaluate(()=>{
update(blank+"\n"+trackText("Strings"))
const changes=amount=>model.tracks.map(t=>({line:t.mix+1,before:[model.lines[t.mix]],after:[model.lines[t.mix].replace("80",String(amount))],group:t.name,purpose:"mix"}))
automatic=true
const response=operate({method:"propose",base:revision,changes:changes(50),alternatives:[{name:"second",changes:changes(60)}]})
if(!response.pending)throw Error("no comparison")
})
await p.click("#control")
await p.selectOption("#variant","1",{force:true})
await p.click("#partialUse > summary");await p.locator("#changes input").first().uncheck()
const gains=()=>p.evaluate(()=>model.tracks.map(t=>t.gain))
assert.deepEqual(await gains(),[80,60])
await p.selectOption("#variant","0",{force:true})
assert.deepEqual(await gains(),[50,50])
await p.selectOption("#variant","1",{force:true})
assert.deepEqual(await gains(),[80,60])
await p.click("#comparison #accept")
assert.equal(await p.isVisible("#comparison"),false)
assert.deepEqual(await gains(),[80,60])
await p.click("#undo")
assert.deepEqual(await gains(),[80,80])
console.log("variants OK")
}finally{await b.close()}
})()

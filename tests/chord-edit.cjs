const {chromium}=require("playwright"),fs=require("node:fs"),assert=require("node:assert/strict")
;(async()=>{
const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await b.newPage()
p.setDefaultTimeout(12000)
await p.goto("http://127.0.0.1:17846")
const spec=fs.readFileSync("Theorenone-Implementation-Kit/Language-Spec.md","utf8")
const def=spec.match(/chords harmony \{ Cm \| Ab \| Eb \| Bb \| \}/)[0]
const before=await p.evaluate(def=>{
const lines=blank.replace("4/4","6/8").replace("mix 80","follow harmony // track comment\n  mix 80")
update(lines+"\n"+def.replace("{ ","{\n  ").replace("Ab","\n    Ab /* Ab */").replace("Eb","\n Eb").replace("}","\n} // Ab"))
if(!tr.follow)throw Error($("status").textContent);return src
},def)
await p.click("#harmony")
await p.selectOption("#chordIndex","1")
await p.fill("#singleChord","Ab:3/4")
await p.click("#swapChord")
await p.click("#follow")
const after=await p.evaluate(()=>src)
assert.equal(after,before.replace("    Ab","    Ab:3/4"))
assert(after.includes("follow harmony // track comment"))
await p.click("#undo")
assert.equal(await p.evaluate(()=>src),before)
console.log("chord token edit OK")
}finally{await b.close()}
})()

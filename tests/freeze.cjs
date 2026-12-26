if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await b.newPage()
p.setDefaultTimeout(10000)
await p.goto(require("./app.cjs").url)
const result=await p.evaluate(async()=>{
const state="1".repeat(32)
const originalScore=blank.replace("bars 4","bars 4\n    C4").replace("mix 80","vst mock.vst3 "+state+" -\n  mix 80")
update(originalScore)
let release;plugin=()=>new Promise(resolve=>release=()=>resolve({id:"2".repeat(32),result:{}}))
const run=method=>operate({method,track:"Track_01",base:revision})
let blocked=false
try{run("freeze")}catch{blocked=true}
enableInstrument(tr.vst)
automatic=true
run("freeze")
update(src+"\n// newer");release()
await new Promise(resolve=>setTimeout(resolve,20))
const stale=run("freeze_status").state
instrumentCache.clear()
run("freeze")
approvalEpoch++;automatic=false
release()
await new Promise(resolve=>setTimeout(resolve,20))
const pending=run("freeze_status").pending
finish(true)
const frozen=tr.vst.freeze
automatic=true
run("unfreeze")
const live=tr.vst.freeze
$("undo").click()
return [blocked,stale,pending,frozen,live,tr.vst.freeze]
})
assert.deepEqual(result,[true,"failed",true,"2".repeat(32),"-","2".repeat(32)])
console.log("freeze revisions and approval OK")
}finally{await b.close()}
})()

if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await b.newPage()
p.setDefaultTimeout(12000)
await p.goto(require("./app.cjs").url)
await require("./menu.cjs").press(p,"render");await p.click("#outputOptions summary");await p.check("#monitorBounce")
await p.selectOption("#exportWhere",{label:"小節で指定"});await p.click("#frameOptions summary");
await p.fill("#fromFrame","0");await p.fill("#toFrame","44100")
const start=Date.now()
let downloads=0;p.on("download",()=>downloads++)
await p.click("#bounce")
await p.waitForFunction(()=>lastBounce?.state==="done")
assert(Date.now()-start>=900)
await p.click("#bounce")
await p.waitForFunction(()=>lastBounce?.monitoredSeconds>0)
await p.click("#stopOutput")
await p.waitForFunction(()=>lastBounce?.state==="cancelled")
assert.equal(downloads,1)
console.log("monitor OK")
}finally{await b.close()}
})()

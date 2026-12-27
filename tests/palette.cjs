if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const page=await browser.newPage()
page.on("pageerror",e=>console.error(e.message));page.setDefaultTimeout(20000)

await page.goto(require("./app.cjs").url)
const source=await page.evaluate(()=>{update(blank.replace("bars 4","bars 4\n    unit 1/8\n    C4 |"));return src})
await page.click("#openSoundList")
await page.click("#soundDetails")
await page.click('[data-sound="3"]')

await page.click("#voicePalette summary")
await page.fill("#soundName","favorite")
await page.click("#saveSound")
await page.selectOption("#soundChoice","1")
for(const button of ["soundOriginal","soundCandidate"]){
await page.click("#"+button)
await page.waitForFunction(()=>$("notice").textContent.includes("試聴中"))
await page.click("#stopSound")
assert.equal(await page.evaluate(()=>src),source)
}
for(const mode of ["gain","pitch"]){
await page.selectOption("#testFactor",mode)
await page.click("#soundCandidate")
await page.waitForFunction(()=>$("notice").textContent.includes("試聴中"))
await page.click("#stopSound")
assert.equal(await page.evaluate(()=>src),source)
}
await page.selectOption("#testFactor","voice")
await page.click("#chooseSound")
assert.equal(await page.evaluate(()=>tr.voice),1)
await page.keyboard.press("Escape")
await page.click("#undo")
assert.equal(await page.evaluate(()=>src),source)
console.log("palette OK")
}finally{await browser.close()}
})()

if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const context=await b.newContext({viewport:{width:1280,height:720},deviceScaleFactor:1.5})
const p=await context.newPage(),peer=await context.newPage()
await Promise.all([p,peer].map(t=>t.goto(require("./app.cjs").url)))
const state=()=>p.evaluate(()=>[src,selected,past.length,playing])
const before=await state()
for(const theme of ["indigo","fire","moon"]){
await require("./menu.cjs").press(p,"appearance");await p.selectOption("#themeChoice",theme)
assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),theme)
await p.click("#applyTheme")
await peer.waitForFunction(t=>document.documentElement.dataset.theme===t,theme)
assert.deepEqual(await state(),before)
}
await require("./menu.cjs").press(p,"appearance");await p.click("#resetTheme");await p.click("#cancelTheme")
await p.reload()
assert.equal(await p.evaluate(()=>document.documentElement.dataset.theme),"moon")
await require("./menu.cjs").press(p,"appearance");await p.click("#resetTheme");await p.click("#applyTheme")
await peer.waitForFunction(()=>!document.documentElement.dataset.theme)
console.log("themes OK")
}finally{await b.close()}
})()

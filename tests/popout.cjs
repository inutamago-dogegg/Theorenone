if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await browser.newPage()
p.setDefaultTimeout(12000)
const errors=[]
p.on("pageerror",e=>errors.push(e.message))
await p.goto(require("./app.cjs").url)
await require("./menu.cjs").press(p,"sound")
assert.equal(await p.getAttribute('#workspace','data-active'),'Sound')
await p.click("#dualCode")
const [popup]=await Promise.all([p.waitForEvent("popup"),p.click("#editor .windowButton")])
popup.setDefaultTimeout(10000)
await popup.fill("#source",await popup.inputValue("#source")+"\n// note")
await require("./menu.cjs").press(p,"appearance")
await p.selectOption("#themeChoice","fire")
assert.equal(await popup.evaluate(()=>document.documentElement.dataset.theme),"fire")
await p.click("#recoverPanels")
await p.click("#closeSettings")
assert.match(await p.inputValue("#source"),/\/\/ note/)
const [sound]=await Promise.all([p.waitForEvent("popup"),p.click("#studio .windowButton")])
await sound.close()
await p.waitForSelector("#studio[open]")
assert.deepEqual(errors,[])
console.log("popout OK")
}finally{await browser.close()}
})()

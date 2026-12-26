if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(15000)
 await p.goto(require("./app.cjs").url)
 const ok=await p.evaluate(()=>{
 const declaration="fn identity(root: Pitch) -> Pitch {\n return root\n}\n"
 const test=declaration+blank.replace(/clip part1 \{[^}]*\}/,"clip part1 = identity(C4)")
 return update(test)||$('status').textContent
 })
 assert.equal(ok,true)
 await p.locator('.note').first().click()
 await p.fill('#vel','42')
 await p.press('#vel','Tab')
 assert.deepEqual(await p.evaluate(()=>[c.origin,c.notes[0].vel]),['identity(C4)',42])
 await p.click('#undo')
 assert.equal(await p.evaluate(()=>c.generated),'identity(C4)')
 await p.click('#redo')
 await p.click('#resync')
 assert.equal(await p.evaluate(()=>c.notes[0].vel),96)
 await p.click('#cancel')
 assert.equal(await p.evaluate(()=>c.notes[0].vel),42)
 await p.click('#independent')
 assert.equal(await p.evaluate(()=>c.origin),undefined)
 console.log('functions OK')
 }finally{await browser.close()}
})()

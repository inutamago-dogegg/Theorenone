const {chromium}=require('playwright'),assert=require('node:assert/strict')
;(async()=>{
let browser=await chromium.launch({channel:'msedge'})
try{
let p=await browser.newPage()
p.setDefaultTimeout(20000)
p.on('pageerror',e=>console.error(e))
await p.goto('http://127.0.0.1:17846')
let click=id=>p.click('#'+id)
await click('control');await click('bridge')
let token=await p.textContent('#token')
await p.keyboard.press('Escape')
const run=async data=>{
 let res=await fetch('http://127.0.0.1:17846/control/run',{method:'POST',headers:{'X-Theorenone':'1'},body:JSON.stringify({token,data})})
 if(!res.ok)throw Error(await res.text())
 return res.json()
}
let {revision:base}=await run({method:'inspect'})
let edit={method:'propose',base,changes:[{line:1,before:['tempo 120'],after:['tempo 95'],purpose:'tempo'},{line:2,before:['meter 4/4'],after:['meter 3/4'],purpose:'meter'}]}
assert((await run({...edit,base:'old'})).error)
assert((await run({method:'approve',base})).error)
assert((await run(edit)).pending)
assert.equal(await p.inputValue('#tempo'),'95')
await click('control');await p.locator('#changes input').last().uncheck();await p.keyboard.press('Escape')
assert.equal(await p.inputValue('#meter'),'4')
await click('accept')
assert((await run(edit)).error)
await click('undo')
assert.equal(await p.inputValue('#tempo'),'120')
await click('control');await click('mode');await p.keyboard.press('Escape')
edit.base=(await run({method:'inspect'})).revision
assert.equal((await run(edit)).pending,false)
assert.equal(await p.inputValue('#meter'),'3')
console.log('control OK')
}finally{await browser.close()}
})()

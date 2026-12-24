const {chromium}=require('playwright'),path=require('node:path'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
  const p=await browser.newPage()
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto('http://127.0.0.1:17846')
  await p.setInputFiles('#file',path.join(process.env.LOCALAPPDATA,'Theorenone','validation','roundtrip.theo'))
  await p.waitForFunction(()=>model.plan.notes.length===2076)
  await p.selectOption('#workspace','Mix')
  await p.evaluate(()=>seek(Math.min(...model.plan.notes.map(n=>n.start))))
  await p.click('#play')
  await p.waitForFunction(()=>Array.from(document.querySelectorAll('.stripMeters meter')).some(x=>x.value>-50))
  await p.evaluate(()=>stop())
  await p.waitForFunction(()=>Array.from(document.querySelectorAll('.stripMeters meter')).every(x=>x.value===-60))
  assert.deepEqual(errors,[])
  console.log('meters OK')
 }finally{await browser.close()}
})()

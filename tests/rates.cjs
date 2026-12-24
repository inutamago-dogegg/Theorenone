const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs')
;(async()=>{
 const b=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
 const p=await b.newPage()
 p.setDefaultTimeout(20000)
 await p.goto('http://127.0.0.1:17846')
 await p.click('#render')
 for(const rate of [48000,88200,96000,44100]){
   await p.selectOption('#exportRate',String(rate))
   await p.fill('#fromFrame','107')
   await p.fill('#toFrame',String(rate+107))
   const save=async k=>{const [d]=await Promise.all([p.waitForEvent('download'),p.click(k)]);return fs.readFileSync(await d.path())}
   const wave=await save('#bounce')
   assert.equal(wave.readUInt32LE(24),rate)
   assert.equal(wave.length,44+rate*4)
   const meta=JSON.parse(await save('#markers'))
   assert.equal(meta.sampleRate,rate)
   assert.equal(meta.end-meta.start,rate)
 }
 console.log('rates OK')
 }finally{await b.close()}
})()

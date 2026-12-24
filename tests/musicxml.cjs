const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(45000)
 await p.goto('http://127.0.0.1:17846')
 await p.setInputFiles('#file',path.join(process.env.LOCALAPPDATA,'Theorenone','validation','roundtrip.theo'))
 await p.waitForFunction(()=>model.plan.notes.length===2076)
 const check=await p.evaluate(async()=>{
   let xml=writeMusicXML(model),next=parse(await readMusicXML(new Blob([xml])))
   const signature=n=>[n.start,n.len,n.vel,n.pitch,n.track].join("/")
   const notes=s=>s.plan.notes.map(signature).sort()
   const tempos=s=>s.plan.tempos.map(t=>[t.tick,t.us])
   return [JSON.stringify(notes(model))===JSON.stringify(notes(next)),next.plan.end===model.plan.end,JSON.stringify(tempos(model))===JSON.stringify(tempos(next))]
 })
 console.log(check)
 assert.deepEqual(check,[true,true,true])
 await p.click('#fresh');await p.click('#render')
 await p.fill('#toFrame','44100')
 for(const fmt of ['aac','m4a']){
   await p.selectOption('#format',fmt)
   const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#bounce')])
   await dl.saveAs(path.join(process.env.TEMP,'theotest','test.'+fmt))
 }
 }finally{await browser.close()}
})()

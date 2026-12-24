const {chromium}=require('playwright')
const assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(15000)
 await p.goto('http://127.0.0.1:17846')
 const size=await p.evaluate(async()=>{
   const key=await storeAudio(new AudioBuffer({numberOfChannels:2,length:44100,sampleRate:44100}))
   if(!edit(lines=>lines.splice(tr.end,0,'  region '+key+' 0 0 44100 0 0 1 80 150 2')))throw Error($('status').textContent)
   const wav=await request('wav',model.plan)
   seek(960)
   return wav.byteLength
 })
 assert(size>44100*4)
 await p.click('#sound')
 await p.getByText('再生位置で分割',{exact:true}).click()
 assert.deepEqual(await p.evaluate(()=>tr.regions.map(r=>[r.start,r.offset,r.length,r.clip_gain,r.shift])),[[0,29400,14700,80,2],[960,0,29400,80,2]])
 await p.evaluate(()=>{let r=tr.regions[1];replace(r.row,regionText({...r,start:480}));soundPanel()})
 await p.getByText('次とクロスフェード',{exact:true}).first().click()
 assert.deepEqual(await p.evaluate(()=>[tr.regions[0].fade_out,tr.regions[1].fade_in]),[11025,11025])
 console.log("regions OK")
 }finally{await browser.close()}
})()

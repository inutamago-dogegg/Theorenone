if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(15000)
 await p.goto(require("./app.cjs").url)
 const size=await p.evaluate(async()=>{
   const key=await storeAudio(new AudioBuffer({numberOfChannels:2,length:44100,sampleRate:44100}))
   if(!edit(lines=>lines.splice(tr.end,0,'  region '+key+' 0 0 44100 0 0 1 80 150 2')))throw Error($('status').textContent)
   const wav=await request('wav',model.plan)
   seek(960)
   return wav.byteLength
 })
 assert(size>44100*4)
 await p.click('#sound')
await p.click('[data-sound="2"]')

 await p.getByText('再生位置で分割',{exact:true}).click()
 assert.deepEqual(await p.evaluate(()=>tr.regions.map(r=>[r.start,r.offset,r.length,r.clip_gain,r.shift])),[[0,29400,14700,80,2],[960,0,29400,80,2]])
 await p.evaluate(()=>{let r=tr.regions[1];replace(r.row,regionText({...r,start:480}));soundPanel()})
 await p.getByText('次とクロスフェード',{exact:true}).first().click()
 assert.deepEqual(await p.evaluate(()=>[tr.regions[0].fade_out,tr.regions[1].fade_in]),[11025,11025])
 await p.evaluate(async()=>{
  const wav=await request('asset/'+tr.regions[0].id,{});
  const dt=new DataTransfer()
  for(let i=0;i<2;i++)dt.items.add(new File([wav],i+'.wav',{type:'audio/wav'}))
  seek(720)
  window.dispatchEvent(new DragEvent('drop',{dataTransfer:dt}))
 })
 await p.waitForFunction(()=>tr.regions.length===4)
 assert.deepEqual(await p.evaluate(()=>tr.regions.slice(-2).map(r=>r.start)),[720,720])
 await p.keyboard.press('Escape'); await p.click('#undo')
 await p.waitForFunction(()=>tr.regions.length===2)
 await p.click('#sound')
await p.click('[data-sound="2"]')

 async function select(){
  await p.getByText("波形で範囲選択",{exact:true}).first().click()
  const rect=await p.locator('#regions canvas').boundingBox()
  await p.mouse.move(rect.x+rect.width*.1,rect.y+14)
  await p.mouse.down()
  await p.mouse.move(rect.x+rect.width*.6,rect.y+14)
  await p.mouse.up()
 }
 await select()
 await p.getByText("選択部分を残す",{exact:true}).click()
 const r=await p.evaluate(()=>tr.regions[0])
 assert(Math.abs(r.length-7350)<60)
 assert(Math.abs(r.offset-35280)<60)
 await select()
 await p.getByText("原音を鍵盤へ",{exact:true}).click()
 await p.waitForFunction(()=>tr.zones?.length===1)
 const z=await p.evaluate(()=>tr.zones[0])
 assert.equal(z.root,60)
 assert(Math.abs(z.length-r.length*.5)<50)
 console.log("regions OK")
 }finally{await browser.close()}
})()

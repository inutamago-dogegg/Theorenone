if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),path=require('node:path'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
  const p=await browser.newPage()
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(require("./app.cjs").url)
  await p.setInputFiles('#file',path.join(process.env.THEORENONE_FIXTURES,'roundtrip.theo'))
  await p.waitForFunction(()=>model.plan.notes.length===2076)
  await p.evaluate(()=>update(src+'\n'+trackText('Test2')+'\n'+trackText('Test3')))
  await p.click('[data-view="Mix"]')
  await p.evaluate(()=>seek(Math.min(...model.plan.notes.map(n=>n.start))))
  await p.evaluate(()=>{
 model.plan.end=model.plan.notes[0].start+7680;model.plan.notes=model.plan.notes.filter(n=>n.start<model.plan.end);
 model.plan.notes=model.plan.notes.map(n=>({...n,track:2}))
 model.plan.outputFx={0:[{native:true,plugin:"gain",state:-3,bypass:false}]}
 plugin=async data=>({id:data.source,result:{frames:((await request("asset/"+data.source,{})).byteLength-44)/4}})
 })
 await p.click('#play')
  await p.waitForFunction(()=>Array.from(document.querySelectorAll('.stripMeters')[2].children).some(x=>x.value>-50))
  await p.evaluate(()=>stop())
  await p.waitForFunction(()=>Array.from(document.querySelectorAll('.stripMeters meter')).every(x=>x.value===-60))
  assert.deepEqual(errors,[])
  console.log('meters OK')
 }finally{await browser.close()}
})()

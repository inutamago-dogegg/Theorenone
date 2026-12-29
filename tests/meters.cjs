if (require("./app.cjs").standalone(module)) return;
const songs=require('./own-songs.cjs'), {short}=songs.create();
const {chromium}=require('playwright'),path=require('node:path'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
  const p=await browser.newPage()
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(require("./app.cjs").url)
  await songs.open(p,short);
  await p.evaluate(()=>update(src+'\n'+trackText('Test2')+'\n'+trackText('Test3')))
  await p.click('[data-view="Mix"]')
  await p.evaluate(()=>seek(Math.min(...model.plan.notes.map(n=>n.start))))
  await p.evaluate(()=>{
 model.plan.end=model.plan.notes[0].start+7680;model.plan.notes=model.plan.notes.filter(n=>n.start<model.plan.end);
 model.plan.notes=model.plan.notes.map(n=>({...n,track:2}))
 model.plan.outputFx={0:[{native:true,plugin:"gain",state:-3,bypass:false}]}
 plugin=async data=>({id:data.source,result:{frames:((await request("asset/"+data.source,{})).byteLength-44)/4}})
 })
  const before = await p.evaluate(()=>tick)
  await p.click('#play')
  await p.waitForFunction(start=>tick>start, before)
  await p.waitForFunction(()=>Array.from(document.querySelectorAll('.stripMeters')[2].children).some(x=>x.value>-50))
  await p.evaluate(()=>stop())
  await p.waitForFunction(()=>Array.from(document.querySelectorAll('.stripMeters meter')).every(x=>x.value===-60))
  const stopped = await p.evaluate(()=>tick)
  await p.waitForTimeout(300)
  assert.equal(await p.evaluate(()=>tick), stopped)
  const target = await p.evaluate(()=>{
    const old = $("pos").textContent
    seek(tick < 960 ? 1920 : 0)
    const {bar,beat,tick:sub} = model.grid.position(tick)
    const label = [bar,beat,sub].map((v,i)=>String(Math.floor(v)).padStart(i===1?2:3,"0")).join(".")
    return {old,label,x:trackWidth+tick/model.bar*barWidth}
  })
  assert.notEqual(target.old,target.label)
  await p.waitForFunction(({label,x})=>$("pos").textContent===label &&
    Math.abs(parseFloat($("songHead").style.left)-x)<0.1, target)
  await p.waitForTimeout(400)
  const calls = await p.evaluate(async()=>{
    const original = drawLevels
    let count = 0
    drawLevels = ()=>{ count++; return original() }
    try { await new Promise(resolve=>setTimeout(resolve,2000)) }
    finally { drawLevels = original }
    return count
  })
  assert.ok(calls<=12, "idle clock calls: "+calls)
  assert.deepEqual(errors,[])
  console.log('meters OK')
 }finally{await browser.close()}
})()

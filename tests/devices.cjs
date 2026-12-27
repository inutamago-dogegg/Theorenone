if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(15000)
 await p.goto(require("./app.cjs").url)
 await p.evaluate(()=>{
   const input={id:"fake",name:"Test",state:"connected",open:async()=>{},close:async()=>{}}
   Object.defineProperty(navigator,"requestMIDIAccess",{value:async()=>({inputs:new Map([[input.id,input]])})})
   preview=async()=>{}
 })
 await p.uncheck('#playIn')
 await p.click('#console')
 await p.click("#showDevices");
 assert.equal(await p.isChecked('#keyboardPlayIn'),false)
 assert.equal(await p.textContent('#keyboardMode'),'音だけ鳴ります')
 await p.check('#keyboardPlayIn')
 assert(await p.isChecked('#playIn'))
 assert.equal(await p.textContent('#keyboardMode'),'曲に入ります')
 await p.evaluate(()=>$('playIn').click())
 assert.equal(await p.isChecked('#keyboardPlayIn'),false)
 assert.match(await p.textContent("#bufferTime"),/5\.33 ms/)
 await p.click("#showLog");
 await p.evaluate(()=>logStatus("mock error","Error"))
 await p.selectOption('#logLevel','Error')
 assert.match(await p.textContent('#logEntries'),/mock error/)
 await p.selectOption('#logLevel','Info')
 assert.doesNotMatch(await p.textContent('#logEntries'),/mock error/)
 await p.click("#showDevices");
 await p.click('#scanKeyboard')
 await p.selectOption('#keyboardInput','fake')
 assert.deepEqual(await p.evaluate(()=>{
   const input=keyboardInput
   const send=(...data)=>input.onmidimessage({data})
   send(144,60,100)
   let a=liveKeys.size
   send(144,60,0)
   let b=liveKeys.size
   send(144,60,100);input.state="disconnected";keyboardAccess.onstatechange()
   return [a,b,liveKeys.size,keyboardInput,model.plan.notes.length]
 }),[1,0,0,null,0])
 await p.evaluate(()=>{
   navigator.mediaDevices.enumerateDevices=async()=>[{kind:"audiooutput",deviceId:"test",label:"Output"}]
   AudioContext.prototype.setSinkId=async function(id){this.selectedOutput=id}
   speakerPanel()
 })
 await p.selectOption('#speaker','test')
 await p.selectOption('#playRate','44100')
 await p.click('#reconnect')
 await p.waitForFunction(()=>ctx?.selectedOutput==='test')
 await p.selectOption('#speaker','')
 await p.selectOption('#speaker','test')
 assert.equal(await p.inputValue('#playRate'),'44100')
 await p.evaluate(async()=>{navigator.mediaDevices.enumerateDevices=async()=>[];await checkSpeakers()})
 assert.equal(await p.evaluate(()=>ctx.state),'suspended')
 const stats=await p.evaluate(async()=>{
 const ops=[]
 hardwareRequest=async(action,data,wav)=>{
  ops.push([action,data.bytes,wav?.byteLength])
  if(action==='list')return {devices:[{api:'Windows WASAPI',index:23,name:'mock',rate:44100}]}
  if(action==='open')return {id:'test'}
  return {status:"playing"}
 }
 $('scanOutputs').click()
 await new Promise(resolve=>setTimeout(resolve,10))
 $('nativePlay').click()
 for(let i=0;!hardware?.id&&i<100;i++)await new Promise(resolve=>setTimeout(resolve,50))
 stop()
 return ops
 })
 assert.deepEqual(stats.map(x=>x[0]),['list','open','pulse','stop'])
 assert.equal(stats[1][1],stats[1][2])
 console.log('devices OK')
 }finally{await browser.close()}
})()

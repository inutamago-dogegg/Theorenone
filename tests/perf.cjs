if (require("./app.cjs").standalone(module)) return;
const { chromium }=require('playwright')
const path=require('path')
;(async()=>{
 let browser=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
 let p=await browser.newPage({viewport:{width:1440,height:900}})
 await p.goto(require("./app.cjs").url)
 await p.screenshot({path:path.join(process.env.TEMP,'theotest','screen.png')})
 console.log(await p.evaluate(async()=>{
 let fixture='tempo 120\nmeter 4/4\n'+Array.from({length:40},(_,i)=>trackText('Lane_'+i).replace('bars 4','bars 150')).join('\n')
 let before=performance.now()
 update(fixture)
 let initial=performance.now()-before
 let samples=[]
 for(let i=0;i<40;i++){
 await new Promise(requestAnimationFrame)
 let at=performance.now()
 select(i,0);$('grid').getBoundingClientRect()
 samples.push(performance.now()-at)
 }
 samples.sort((a,b)=>a-b)
 return {tracks:model.tracks.length,bars:model.plan.end/model.bar,initial,median:samples[20],max:samples[39]}
 }))
 }finally{await browser.close()}
})()

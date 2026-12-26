if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),assert=require('node:assert/strict')
;(async()=>{
 let browser=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
 let p=await browser.newPage()
 await p.goto(require("./app.cjs").url)
 if(!await p.evaluate(()=>typeof exportDAW==='function')){
 await p.addScriptTag({path:'src/vendor/fflate.js'})
 await p.addScriptTag({path:'src/exchange.js'})
 }
 let {xml,tracks,start}=await p.evaluate(async()=>{
 let song=parse('tempo_at 100 600000\n'+blank.replace('bars 4','bars 4\n    at 1/4 C4:1/8'))
 let bytes=await exportDAW(song,true)
 let xml=fflate.strFromU8(fflate.unzipSync(bytes)['project.xml'])
 let copy=parse(await importDAW(new Blob([bytes])))
 return {xml,tracks:copy.tracks.length,start:copy.plan.notes[0].start}
 })
 require('node:fs').writeFileSync(process.env.TEMP+'/theotest/example.xml',xml)
 assert.equal(tracks,2);assert.equal(start,960);console.log('exchange OK')
 }finally{await browser.close()}
})()

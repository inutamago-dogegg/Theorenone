if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs')
;(async()=>{
 const b=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
 const p=await b.newPage()
 p.setDefaultTimeout(20000)
 await p.goto(require("./app.cjs").url)
 await require("./menu.cjs").press(p,"render")
 await p.selectOption("#exportWhere",{label:"小節で指定"});await p.click("#frameOptions summary");
 await p.click("#outputOptions summary");
 for(const rate of [48000,88200,96000,44100]){
   await p.selectOption('#format','wav')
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
   await p.selectOption('#format','game')
   await p.check('#gameIntro');await p.setChecked('#gameMaster',rate<=48000)
   const packed=await save('#bounce')
   const manifest=await p.evaluate(bytes=>{
     const z=fflate.unzipSync(Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)))
     const m=JSON.parse(fflate.strFromU8(z['loop.json']))
     if(m.bpm!==120||m.meter!=="4/4"||m.beat!=="1/4"||m.layers[0].midiChannel!==1)throw Error("incomplete metadata")
     if(m.sampleRate<=48000&&(z[m.master].length!==m.sampleRate*8*4+44||z[m.preview].length<1000))throw Error("missing full song")
     return [m.intro.end,z[m.intro.mix].length,z[m.intro.layers[0]].length,m.seamDelta,m.sourceStart,m.sourceEnd,m.end,m.sampleRate,z[m.mix].length,z[m.layers[0].file].length,fflate.strFromU8(z[m.midi].slice(0,4))]
   },packed.toString('base64'))
   assert.deepEqual(manifest,[107,472,472,[0,0],107,rate+107,rate,rate,44+rate*4,44+rate*4,'MThd'])
 }
 console.log('rates OK')
 }finally{await b.close()}
})()

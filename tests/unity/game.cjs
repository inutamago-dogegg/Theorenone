if (require("../app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),path=require('node:path'),fs=require("node:fs"),assert=require('node:assert/strict')
;(async()=>{
 const b=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
 const p=await b.newPage()
 p.setDefaultTimeout(240000)
 const dir=process.argv[2]
 await p.goto(require("../app.cjs").url)
 const {short}=require("../own-songs.cjs").create()
 await require("../own-layers.cjs")(p,short)
 const file=await require("../save-request.cjs")(p)
 await p.click("#fresh")
 await p.setInputFiles("#file",{name:"layers.theo",mimeType:"text/plain",buffer:file})
 await p.waitForFunction(()=>model.tracks.length===16)
 await p.click('#render')
 await p.selectOption('#exportRate','48000')
 await p.click("#frameOptions summary");
 await p.click("#gameOptions summary");
 await p.fill('#fromFrame','96000')
 await p.fill('#toFrame','576000')
 await p.check('#gameIntro')
 const [d]=await Promise.all([p.waitForEvent('download'),p.click('#gameZip')])
 await d.saveAs(path.join(dir,"game.zip"))
 await p.fill('#fromFrame','0')
 const [full]=await Promise.all([p.waitForEvent("download"),p.click("#bounce")])
 await full.saveAs(path.join(dir,"reference.wav"))
 assert.equal(fs.statSync(path.join(dir,'reference.wav')).size,44+576000*4)
 console.log('game export OK')
 }finally{await b.close()}
})()

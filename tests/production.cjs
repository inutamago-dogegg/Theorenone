if (require("./app.cjs").standalone(module)) return;
const songs=require('./own-songs.cjs'), {dir,short}=songs.create();
const {chromium}=require("playwright"),assert=require("node:assert/strict"),path=require("node:path")
;(async()=>{
 const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await b.newPage()
 p.setDefaultTimeout(180000)
 await p.goto(require("./app.cjs").url)
 const state=await require('./own-layers.cjs')(p,short)
 const save=async(k,file)=>{
   const [dl]=await Promise.all([p.waitForEvent("download"),require("./menu.cjs").press(p,k.slice(1))])
   await dl.saveAs(path.join(dir,file))
 }
 require('node:fs').writeFileSync(path.join(dir,'layers.theo'),await require('./save-request.cjs')(p))
 await require("./menu.cjs").press(p,"fresh")
 await p.setInputFiles('#file',path.join(dir,'layers.theo'))
 await p.waitForFunction(()=>model.tracks.length===16)
 await save('#wav','layers.wav')
 await save('#midi','layers.mid')
 console.log('production OK',state)
 }finally{await b.close()}
})()

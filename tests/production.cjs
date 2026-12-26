if (require("./app.cjs").standalone(module)) return;
// Structural load regression using only the CC0 performance, unchanged pitch and elapsed timing.
const {chromium}=require("playwright"),assert=require("node:assert/strict"),path=require("node:path")
const root=path.join(process.env.THEORENONE_FIXTURES)
;(async()=>{
 const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await b.newPage()
 p.setDefaultTimeout(180000)
 await p.goto(require("./app.cjs").url)
 await p.setInputFiles('#file',path.join(root,'roundtrip.theo'))
 await p.waitForFunction(()=>model.plan.notes.length===2076)
 const state=await p.evaluate(()=>{
    const first=model.plan
    const lines=model.lines.slice(0,model.tracks[0].row)
    lines[1]="meter 6/8"
    for(let i=0;i<16;i++){
       const notes=first.notes.filter(n=>n.pitch%16===i)
       const clip=trackText('Layer_'+(i+1)).replace("bars 4",["bars "+Math.ceil(first.end/2880),"span "+first.end,...notes.map(noteText)].join("\n    "))
       lines.push(clip.replace("  mix","  midi_channel 1\n  route "+(1+i%4)+" - 0\n  mix"))
    }
    for(let i=1;i<=4;i++)lines.push("bus "+i+" 100 0")
    const events=plan=>plan.notes.map(n=>[n.start,n.pitch,n.len,n.vel].join(",")).sort()
    if(!update(lines.join("\n")))throw Error($("status").textContent)
    return [model.tracks.length,model.plan.beats,model.plan.denominator,model.plan.tempos.length,model.plan.end,JSON.stringify(events(first))===JSON.stringify(events(model.plan))]
 })
 assert.deepEqual(state,[16,6,8,3,474240,true])
 const save=async(k,file)=>{
   const [dl]=await Promise.all([p.waitForEvent("download"),p.click(k)])
   await dl.saveAs(path.join(root,file))
 }
 require('node:fs').writeFileSync(path.join(root,'layers.theo'),await require('./save-request.cjs')(p))
 await p.click('#fresh')
 await p.setInputFiles('#file',path.join(root,'layers.theo'))
 await p.waitForFunction(()=>model.tracks.length===16)
 await save('#wav','layers.wav')
 await save('#midi','layers.mid')
 console.log('production OK',state)
 }finally{await b.close()}
})()

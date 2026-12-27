const assert=require('node:assert/strict'),songs=require('./own-songs.cjs')
module.exports=async function layers(p,short){
 await songs.open(p,short);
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
 assert.deepEqual(state,[16,6,8,short.tempos.length,short.end,true])
 return state
}

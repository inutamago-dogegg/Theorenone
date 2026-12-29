if (require("./app.cjs").standalone(module)) return;
const songs=require('./own-songs.cjs'), {short}=songs.create();
const {chromium}=require("playwright"),path=require("node:path"),assert=require("node:assert/strict")
;(async()=>{
const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await b.newPage()
p.setDefaultTimeout(20000)
await p.goto(require("./app.cjs").url)
await require("./menu.cjs").press(p,"sound")
await p.click('[data-sound="4"]')

await p.click("#midiEvents summary")
await p.fill("#ctlParam","11")
await p.fill("#ctlValue","0")
await p.click("#ctlSave")
assert.deepEqual(await p.evaluate(()=>model.plan.controls),[[0,0,0,11,0]])
await p.selectOption("#controlPick","0")
await p.click("#ctlDelete")
assert.deepEqual(await p.evaluate(()=>model.plan.controls),[])
// 位置は、再生位置と同じ小節.拍.細かい位置で書ける。
await p.fill("#ctlTime","2.3.120")
await p.click("#ctlSave")
assert.equal(await p.evaluate(()=>model.plan.controls[0][0]),3840+2*960+120)
await p.selectOption("#controlPick","0")
assert.equal(await p.inputValue("#ctlTime"),"2.3.120")
await p.click("#ctlDelete")
await p.fill("#pitchHz","442")
await p.press("#pitchHz","Enter")
assert.equal(await p.evaluate(()=>model.tuning),442)
await p.keyboard.press("Escape")
await songs.open(p,short);
const result=await p.evaluate(async()=>{
const plan=model.plan
const bytes=await request("midi",plan)
const all=await importMidiFile(new Blob([bytes]))
const events=plan.controls
const note=plan.notes[0],end=note.start+note.len,ch=plan.midi_channels[note.track]
const test=pedalPlayback({...plan,notes:[note],controls:[[end-1,ch,0,64,127],[end+300,ch,0,64,0]]})
return [all.controls.length===events.length,test.notes[0].len===note.len+300,note.start+note.len===end]
})
assert.deepEqual(result,[true,true,true])
console.log("MIDI controls and pedal OK")
}finally{await b.close()}
})()

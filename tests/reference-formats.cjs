if (require("./app.cjs").standalone(module)) return;
const songs=require('./own-songs.cjs'), {short}=songs.create();
const {chromium}=require("playwright"),path=require("node:path"),assert=require("node:assert/strict")
;(async()=>{
const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await browser.newPage()
p.setDefaultTimeout(30000)
await p.goto(require("./app.cjs").url)
await songs.open(p,short);
const mp3=songs.ffmpeg("MP3")
const source=await p.evaluate(async mp3=>{
const wav=await request("audio/0/16000",model.plan)
window.clips=[wav]
if(mp3){
const response=await fetch("/encode/mp3",{method:"POST",body:wav})
if(!response.ok)throw Error(await response.text())
clips.push(await response.arrayBuffer())
}
return contentId(wav)
},mp3)
for(const [i,ext] of (mp3?["wav","mp3"]:["wav"]).entries()){
await require("./menu.cjs").press(p,"library")
await p.evaluate(({i,ext})=>{
// 前の音の推定が残っている間に、次へ進まない。
$("estimates").textContent=""
const dt=new DataTransfer()
dt.items.add(new File([clips[i]],"reference."+ext,{type:i?"audio/mpeg":"audio/wav"}))
$("refFile").files=dt.files;$("refFile").dispatchEvent(new Event("change"))
},{i,ext})
await p.waitForFunction(()=>$("estimates").textContent.includes("flux-autocorrelation"))
await p.evaluate(()=>{$("refFine").open=true});await p.fill("#beatOffset","0.125")
await p.fill("#refBeats","3")
await p.fill("#refAccent","1")
await p.selectOption("#analysisMode","transient")
await p.waitForFunction(()=>$("estimates").textContent.includes("differenced-flux"))
assert.equal(await p.inputValue("#beatOffset"),"0.125")
assert.equal(await p.inputValue("#refBeats"),"3")
assert.equal(await p.inputValue("#refAccent"),"1")
await p.keyboard.press("Escape")
assert.equal(await p.evaluate(async()=>contentId(await request("audio/0/16000",model.plan))),source)
}
console.log(mp3?"reference WAV, MP3 OK":"reference WAV OK")
}finally{await browser.close()}
})()

if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict"),path=require("node:path"),fs=require("node:fs")
const dir=path.join(process.env.THEORENONE_FIXTURES)
const bytes=(...items)=>Buffer.concat(items.map(x=>Buffer.isBuffer(x)?x:Buffer.from(x)))
function word(...values){const b=Buffer.alloc(2*values.length);values.forEach((v,i)=>b.writeUInt16LE(v,i*2));return b}
const dword=x=>word(x&65535,x>>>16)
function chunk(name,...items){const payload=bytes(...items);return bytes(name,dword(payload.length),payload,Buffer.alloc(payload.length%2))}
const name=text=>{const b=Buffer.alloc(20);b.write(text);return b}
// Wrap one existing mono channel from the CC0 performance in a minimal sample bank.
const source=fs.readFileSync(path.join(dir,"roundtrip.wav"))
const sample=Buffer.alloc(44100*2)
for(let i=0;i<44100;i++)sample.writeInt16LE(source.readInt16LE(44+4*(i+44100*8)),i*2)
const bag=bytes(word(0,0,1,0)),end=Buffer.alloc(4)
const bank=chunk("RIFF","sfbk",chunk("LIST","INFO",chunk("ifil",word(2,1)),chunk("isng","EMU8000\0"),chunk("INAM","Fixture\0")),chunk("LIST","sdta",chunk("smpl",sample,Buffer.alloc(92))),chunk("LIST","pdta",
chunk("phdr",name("Fixture"),word(0,0,0),Buffer.alloc(12),name("EOP"),word(0,0,1),Buffer.alloc(12)),
chunk("pbag",bag),chunk("pmod",Buffer.alloc(10)),chunk("pgen",word(41,0),end),
chunk("inst",name("Fixture"),word(0),name("EOI"),word(1)),chunk("ibag",bag),chunk("imod",Buffer.alloc(10)),chunk("igen",word(53,0),end),
chunk("shdr",name("Fixture"),dword(0),dword(44100),dword(64),dword(44000),dword(44100),word(60,0,1),name("EOS"),Buffer.alloc(26))))
;(async()=>{
const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await b.newPage()
await p.goto(require("./app.cjs").url)
await p.setInputFiles("#file",path.join(dir,"roundtrip.theo"))
await p.waitForFunction(()=>model.plan.notes.length===2076)
await p.click("#sound")
await p.getByText("SoundFont 2",{exact:true}).click()
await p.setInputFiles("#fontFile",{name:"fixture.sf2",mimeType:"application/octet-stream",buffer:bank})
await p.waitForFunction(()=>$("notice").textContent!=="SoundFont 読込中…"&&$("notice").textContent.length)
assert.equal(await p.locator("#program option").count(),1,await p.textContent("#notice"))
await p.evaluate(()=>{model.plan.notes[0].detune=12.5})
await p.click("#renderSF")
await p.waitForFunction(()=>tr.vst?.plugin==="sf2:0:0")
assert(await p.evaluate(async()=>new Int16Array(await request("asset/"+tr.vst.freeze,{}),44).some(x=>x!==0)))
assert(await p.evaluate(async()=>{
const file=await pack(model,false,true)
const recovered=parse(await unpack(file)).tracks[0].vst
return recovered.state!==tr.vst.state&&recovered.freeze!==tr.vst.freeze&&await contentId(await request("sf2/"+tr.vst.state,{}))===await contentId(await request("sf2/"+recovered.state,{}))
}))
console.log("soundfont OK")
}finally{await b.close()}
})()

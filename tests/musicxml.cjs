if (require("./app.cjs").standalone(module)) return;
const songs=require('./own-songs.cjs'), {dir,short}=songs.create();
const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',args:['--mute-audio']})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(45000)
 await p.goto(require("./app.cjs").url)
 await songs.open(p,short);
 const check=await p.evaluate(async()=>{
   for(const drum of [true,false]){
     const sample=parse(blank.replace("Piano",drum?"Drums":"Keys").replace("bars 4","bars 4\n F##4(+15c)"));
     const data=writeMusicXML(sample), restored=parse(await readMusicXML(new Blob([data])));
     if(restored.plan.notes[0].pitch!==67||(drum?voices[restored.tracks[0].voice]!=="Drum Kit":restored.plan.notes[0].cents!==15))throw Error("XML pitch or percussion");
   }
   const piano=writeMusicXML(parse(blank.replace("bars 4","bars 4\n C4")));
   const programmed=piano.replace("</score-part>",'<midi-instrument id="P1-I1"><midi-program>34</midi-program></midi-instrument></score-part>');
   for(const [data,voice] of [[piano,13],[programmed,46]])
     if(parse(await readMusicXML(new Blob([data]))).tracks[0].voice!==voice)throw Error("XML program");
   let xml=writeMusicXML(model),next=parse(await readMusicXML(new Blob([xml])))
   const signature=n=>[n.start,n.len,n.vel,n.pitch,n.track].join("/")
   const notes=s=>s.plan.notes.map(signature).sort()
   const tempos=s=>s.plan.tempos.map(t=>[t.tick,t.us])
   const changed=parse(model.lines.join("\n").replace("meter 4/4","meter 4/4\nmeter_at 3840 6/8\nmeter_at 7170 3/4"))
   const restored=parse(await readMusicXML(new Blob([writeMusicXML(changed)])))
   if(changed.plan.meters.length!==2||JSON.stringify(restored.plan.meters)!==JSON.stringify(changed.plan.meters)||JSON.stringify(notes(restored))!==JSON.stringify(notes(changed)))throw Error("meter round trip")
   return [JSON.stringify(notes(model))===JSON.stringify(notes(next)),next.plan.end===model.plan.end,JSON.stringify(tempos(model))===JSON.stringify(tempos(next))]
 })
 console.log(check)
 assert.deepEqual(check,[true,true,true])
 await require("./menu.cjs").press(p,"render")
 for(const [format,end] of [["midi",/\.mid$/],["midi0",/smf0\.mid$/],["mpe",/mpe\.mid$/],["musicxml",/\.musicxml$/],["daw",/\.dawproject$/]]){
   await p.selectOption("#format",format)
   const [file]=await Promise.all([p.waitForEvent("download"),p.click("#bounce")])
   assert.match(file.suggestedFilename(),end)
 }
 await p.keyboard.press("Escape")
 if(!songs.ffmpeg('AAC/M4A')) return
 await require("./menu.cjs").press(p,"fresh");await require("./menu.cjs").press(p,"render")
 await p.selectOption("#exportWhere",{label:"小節で指定"});await p.click("#frameOptions summary");
 await p.fill('#toFrame','44100')
 for(const fmt of ['aac','m4a']){
   await p.selectOption('#format',fmt)
   const [dl]=await Promise.all([p.waitForEvent('download'),p.click('#bounce')])
   await dl.saveAs(path.join(dir,'test.'+fmt))
 }
 }finally{await browser.close()}
})()

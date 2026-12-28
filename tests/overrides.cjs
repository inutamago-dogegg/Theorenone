if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
 const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await b.newPage()
 p.setDefaultTimeout(15000)
 await p.goto(require("./app.cjs").url)
 await p.evaluate(()=>update(blank.replace("bars 4","bars 4\n    C4")))
 await require("./menu.cjs").press(p,"link");await p.click("#onlyHere")
 await p.locator(".note").click()
 await p.fill("#vel","54");await p.press("#vel","Tab")
 const state=()=>p.evaluate(()=>model.plan.notes.map(n=>n.vel))
 assert.deepEqual(await state(),[96,54])
 await p.reload()
 assert.deepEqual(await state(),[96,54])
 await p.evaluate(()=>{select(0,0);reviseNote(c.notes[0],null)})
 assert.deepEqual(await state(),[54]);await p.evaluate(()=>select(0,1));assert.match(await p.textContent("#lostLinks"),/共有元/);await p.click("#lostLinks button");assert.equal(await p.locator("#lostLinks").count(),0);await p.click("#undo")
 await p.click("#undo")
 await p.evaluate(()=>select(0,1))
 await p.getByText("共有元を更新",{exact:true}).click()
 assert.deepEqual(await state(),[54,54])
 await p.click("#undo")
 assert.deepEqual(await state(),[96,54])
 await p.click("#onlyHere")
 assert.deepEqual(await state(),[96,96])
 const spec=require("node:fs").readFileSync("Theorenone-Implementation-Kit/Language-Spec.md","utf8").replaceAll("\r","")
 const clip=spec.slice(spec.indexOf("chords harmony { Cm | Ab | Eb | Bb | }")).split("~~~")[0]
 await p.evaluate(source=>{setSong(source,"L16");select(0,1)},"tempo 120\nmeter 6/8\n"+clip)
 assert.equal(await p.evaluate(()=>model.plan.notes[46].len),960)
 await p.click("#onlyHere")
 assert.deepEqual(await p.evaluate(()=>[model.plan.notes[22].len,model.plan.notes[46].len,model.plan.notes[47].start]),[480,480,22560])
 await p.click("#undo")
 assert.equal(await p.evaluate(()=>model.plan.notes[46].len),960)
 const checked=await p.evaluate(()=>{
   const lines=directArrangement(tr,p,"移調 1")
   const change=compileChanges(src,lines)
   const duplicate=src+"\ntrack other {\n  bar 1 use picking\n}"
   let blocked=false
   try{enforceScope(parse(duplicate),parse(duplicate.replace("unit 1/8","unit 1/8\n    velocity 65")),{track:"piano",clip:"picking"})}catch(e){blocked=e.message.includes("許可範囲外")}
   return [parse(change.result).plan.notes[46].len,blocked]
 })
 assert.deepEqual(checked,[960,true])
 console.log("overrides OK")
 }finally{await b.close()}
})()

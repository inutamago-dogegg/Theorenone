const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
 const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await b.newPage()
 p.setDefaultTimeout(15000)
 await p.goto('http://127.0.0.1:17846')
 const before=await p.evaluate(()=>{
   const base=blank+"\narrangement {\n  section intro 4bars\n  section last 8bars\n}"
   update(base)
   seek(5*3840+30)
   const line=model.lines.findIndex(x=>x.includes("section last"))+1
   operate({method:"propose",base:revision,changes:[{line,before:[],after:["  section bridge 8bars"],purpose:"insert",group:"bridge"}]})
   return tick
 })
 assert.equal(before,13*3840+30)
 await p.click('#control')
 await p.getByText('全画面',{exact:true}).click()
 await p.getByText("A 原案",{exact:true}).click()
 assert.equal(await p.evaluate(()=>tick),5*3840+30)
 await p.getByText("B 選択案",{exact:true}).click()
 assert.equal(await p.evaluate(()=>tick),before)
 await p.getByText('すべて除外',{exact:true}).click()
 assert.equal(await p.evaluate(()=>tick),5*3840+30)
 await p.getByText('すべて含める',{exact:true}).click()
 assert.equal(await p.evaluate(()=>tick),before)
 await p.getByText('選択案を採用',{exact:true}).click()
 await p.click('#undo')
 assert.equal(await p.evaluate(()=>tick),5*3840+30)
 console.log("review OK")
 }finally{await b.close()}
})()

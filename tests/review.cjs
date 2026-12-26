if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
 const b=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await b.newPage()
 p.setDefaultTimeout(15000)
 await p.goto(require("./app.cjs").url)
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
 assert(await p.isVisible('#aiRail.reviewWide #changes'))
 await p.click('#comparison #a')
 assert.equal(await p.evaluate(()=>tick),5*3840+30)
 await p.click('#comparison #b')
 assert.equal(await p.evaluate(()=>tick),before)
 await p.getByText('すべて除外',{exact:true}).click()
 assert.equal(await p.evaluate(()=>tick),5*3840+30)
 await p.getByText('すべて含める',{exact:true}).click()
 assert.equal(await p.evaluate(()=>tick),before)
 await p.click('#comparison #accept')
 assert.equal(await p.isVisible('#comparison'),false)
 assert.equal(await p.evaluate(()=>tick),before)
 await p.click('#undo')
 assert.equal(await p.evaluate(()=>tick),5*3840+30)
 console.log("review OK")
 }finally{await b.close()}
})()

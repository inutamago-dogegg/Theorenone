if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(15000)
 await p.goto(require("./app.cjs").url)
 await p.click('#tempoMap')
 await p.fill('#atBar','2');await p.fill('#meterN','6');await p.selectOption('#meterD','8')
 await p.click('#setMeter')
 // 2小節目から1小節かけて遅くする。始めの速さは変えず、行き先だけに変わり方が付く。
 await p.fill('#newBpm','90');await p.selectOption('#tempoShape','linear')
 assert.equal(await p.locator('#tempoSpan').isVisible(),true)
 await p.click('#setTempo')
 const points=()=>p.evaluate(()=>model.tempoPoints.map(t=>[t.tick,t.shape??"",Math.round(60000000/t.us)]))
 assert.deepEqual(await points(),[[3840,"",120],[6720,"linear",90]])
 assert.deepEqual(await p.locator('#points > div').evaluateAll(d=>d.map(e=>e.firstChild.textContent)),
  ["2小節目から 6/8","2小節目から 120 BPM","2小節目の頭から3小節目の頭まで、少しずつ 90 BPM へ"])
 // 同じ場所をもう一度変えると、置き換わる。範囲外の速さは理由を出す。
 await p.fill('#newBpm','80');await p.click('#setTempo')
 assert.deepEqual(await points(),[[3840,"",120],[6720,"linear",80]])
 await p.fill('#newBpm','900');await p.click('#setTempo')
 assert.match(await p.textContent('#mapNote'),/30から300/)
 assert.equal((await points()).length,2)
 // 曲の頭なら、曲の速さそのものを変える。その小節の今の速さと拍子が欄に出る。
 await p.fill('#atBar','1');await p.locator('#atBar').press('Tab')
 assert.deepEqual([await p.inputValue('#newBpm'),await p.inputValue('#meterN')],['120','4'])
 await p.selectOption('#tempoShape','');await p.fill('#newBpm','100');await p.click('#setTempo')
 assert.equal(await p.evaluate(()=>model.displayBpm),100)
 assert.equal((await points()).length,2)
 await p.fill('#atBar','4');await p.selectOption('#tempoShape','linear');await p.fill('#tempoBars','3');await p.fill('#newBpm','60');await p.click('#setTempo')
 assert.equal((await points()).length,4)
 await p.keyboard.press('Escape')
 await p.reload()
 assert.equal(await p.evaluate(()=>model.grid.at(3)),6720)
 assert(await p.evaluate(async()=> (await request("midi0",model.plan)).byteLength>1200))
 console.log("time OK")
 }finally{await browser.close()}
})()

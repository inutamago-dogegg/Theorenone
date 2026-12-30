if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
try{
const p=await browser.newPage()
await p.goto(require("./app.cjs").url)
const beats=await p.evaluate(()=>{
const grid=meterGrid(4,4,[[3840,6,8]])
return [...grid.beatsBetween(1,3840),...grid.beatsBetween(3840,5280)]
})
assert.deepEqual(beats,[[960,false],[1920,false],[2880,false],[3840,true],[4320,false],[4800,false]])
assert.equal(await p.getAttribute("#metronome","aria-pressed"),"false")
const wav=()=>p.evaluate(async()=>contentId(await request("wav",model.plan)))
const before=await wav()
await p.click("#metronome")
await p.click("#play")
await p.waitForFunction(()=>clickNodes.size>0)
await p.click("#stop")
assert.equal(await p.evaluate(()=>clickNodes.size),0)
assert.equal(await wav(),before)
await p.reload()
assert.equal(await p.getAttribute("#metronome","aria-pressed"),"true")
// 1小節数えてから始まる。拍を消している間は選べない。
await p.click("#metronome")
assert.equal(await p.locator("#countIn").isVisible(),false)
await p.click("#metronome")
await p.click("#countIn")
await p.evaluate(()=>{speed=timeline(model.plan)})
const near=bar=>bar.beats.map(([at,strong])=>[+at.toFixed(6),strong])
const bar=await p.evaluate(()=>countBar(0))
assert.equal(bar.seconds,2)
assert.deepEqual(near(bar),[[0,true],[.5,false],[1,false],[1.5,false]])
assert.deepEqual(near(await p.evaluate(()=>countBar(960))).sort((a,b)=>a[0]-b[0]),[[0,false],[.5,false],[1,false],[1.5,true]])
await p.click("#play")
await p.waitForFunction(()=>anchor!=null)
assert.ok(await p.evaluate(()=>anchor-ctx.currentTime)>1.5)
const hit=()=>p.evaluate(()=>$("listening").playIn(60,96,false,false,performance.now()))
await hit()
assert.equal(await p.evaluate(()=>model.plan.notes.length),0)
// 頭より少しだけ早く弾いた音は、最初の目盛りに入る。
await p.evaluate(()=>new Promise(done=>{const wait=()=>{
 if(anchor-ctx.currentTime>.02) return setTimeout(wait,2)
 $("listening").playIn(60,96,false,false,performance.now());done()
};wait()}))
assert.deepEqual(await p.evaluate(()=>model.plan.notes.map(n=>n.start)),[0])
await p.waitForFunction(()=>tick>100)
// 再生中の編集では数え直さない。
await p.evaluate(()=>refresh())
await p.waitForFunction(()=>anchor!=null)
assert.ok(await p.evaluate(()=>anchor-ctx.currentTime)<.5)
await p.click("#stop")
assert.equal(await p.evaluate(()=>clickNodes.size),0)
// 頭の前から始まる旋律は、数えている間に弾いた音も入る。拍を確かめただけの早い音は入れない。
const phrase=(text,at,early)=>p.evaluate(async([text,at,early])=>{
 stop();if(!update(text))throw Error("曲を開けない");select(0,0);seek(model.grid.at(at))
 start(null,false,null,true)
 while(anchor==null) await new Promise(ok=>setTimeout(ok,5))
 const beat=.5, first=anchor
 for(const [n,pitch] of early.concat([[0,67],[1,69]])) {
  while(ctx.currentTime<first+n*beat) await new Promise(ok=>setTimeout(ok,2))
  const up=$("listening").playIn(pitch,96,false,true,performance.now())
  setTimeout(()=>up?.(),60)
 }
 await new Promise(ok=>setTimeout(ok,120));stopSong();await new Promise(ok=>setTimeout(ok,30))
 return {notes:model.plan.notes.filter(n=>n.track===0).map(n=>[n.start,n.pitch]).sort((a,b)=>a[0]-b[0]),others:model.plan.notes.filter(n=>n.track===1).map(n=>n.start),src}
},[text,at,early])
const part=(name,bar,note="")=>`track ${name} {\n  instrument "Piano"\n  mix 80 0 0 0\n  clip x {\n    bars 4\n${note}  }\n  at bar ${bar} use x\n}\n`
const drums=part("Beat",1,"    at 0/1 C2:1/4\n"), song="tempo 120\nmeter 4/4\n"+part("Lead",1)+drums
let got=await phrase(song,1,[[-3.5,60],[-1,62],[-.5,64]])
assert.deepEqual(got.notes,[[2880,62],[3360,64],[3840,67],[4800,69]])
assert.deepEqual(got.others,[3840])
await p.keyboard.press("ControlOrMeta+z")
assert.deepEqual(await p.evaluate(()=>model.plan.notes.map(n=>[n.start,n.track]).sort((a,b)=>a[0]-b[0]||a[1]-b[1])),[[0,0],[0,1],[960,0]])
got=await phrase(song,1,[[-3,60]])
assert.deepEqual(got.notes,[[0,67],[960,69]])
// 途中の小節から始まるクリップなら、曲はずらさず、すぐ前の小節へ入れる。
got=await phrase("tempo 120\nmeter 4/4\n"+part("Lead",3)+drums,3,[[-1,62],[-.5,64]])
assert.deepEqual(got.notes,[[6720,62],[7200,64],[7680,67],[8640,69]])
assert.deepEqual(got.others,[0])
// 弾いた音は、選んでいるクリップではなく、今鳴っている所へ入る。
const playing2=(text,place,at,keys,wait=0)=>p.evaluate(async([text,place,at,keys,wait])=>{
 stop();if(!update(text))throw Error("曲を開けない");select(0,place);seek(at==="end"?model.plan.end:model.grid.at(at))
 $("play").click()
 while(anchor==null) await new Promise(ok=>setTimeout(ok,5))
 const first=anchor
 for(const [n,pitch,len=.1] of keys) {
  while(ctx.currentTime<first+n*.5) await new Promise(ok=>setTimeout(ok,2))
  const up=$("listening").playIn(pitch,96,false,true,performance.now())
  setTimeout(()=>up?.(),len*500)
 }
 await new Promise(ok=>setTimeout(ok,150+wait));$("play").click();await new Promise(ok=>setTimeout(ok,40))
 return {notes:model.plan.notes.filter(n=>n.track===0).map(n=>[n.start,n.pitch]).sort((a,b)=>a[0]-b[0]),places:tr.places.map(q=>[q.start,q.stop]),pi,src}
},[text,place,at,keys,wait])
const verse=(name,bar)=>`  clip ${name} {\n    bars 1\n    at 0/1 C4:1/4\n  }\n  at bar ${bar} use ${name}\n`
const two="tempo 120\nmeter 4/4\ntrack Lead {\n  instrument \"Piano\"\n  mix 80 0 0 0\n"+verse("a",1)+verse("b",2)+"}"
// 曲の終わりから弾き始めたら、新しいクリップができる。前の音には重ならない。
got=await playing2(two,0,"end",[[-1,62],[0,64],[1,65]])
assert.deepEqual(got.notes,[[0,60],[3840,60],[6720,62],[7680,64],[8640,65]])
assert.deepEqual(got.places,[[0,3840],[3840,7680],[7680,23040]])
// 何も弾かなければ、曲は元のまま。
got=await playing2(two,0,"end",[],300)
assert.equal(got.src,two)
// 選んでいない二つ目のクリップの所で弾いても、押したまま次のクリップへ移っても、その場所に入る。
got=await playing2(two,0,2,[[1,64]])
assert.deepEqual([got.notes,got.pi],[[[0,60],[3840,60],[4800,64]],1])
got=await playing2(two,0,1,[[3,64,1.3],[4,65]],600)
assert.deepEqual(got.notes.filter(n=>n[1]!==60),[[2880,64],[3840,65]])
assert.deepEqual(got.places,[[0,3840],[3840,7680]])
console.log("metronome OK")
}finally{await browser.close()}
})()

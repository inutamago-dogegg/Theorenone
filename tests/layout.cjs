if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2})
 await p.goto(require("./app.cjs").url)
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 for(const [width,height] of [[1440,900],[1280,720]]){
  await p.setViewportSize({width,height})
  async function checkLayout(name,...panels){
   const view=await p.evaluate(selectors=>{
    const dialogs=[...document.querySelectorAll('dialog.docked[open]'),...selectors.map(s=>document.querySelector(s))].map(el=>el.getBoundingClientRect())
    const rect=$("workspace").getBoundingClientRect()
    return [innerWidth,document.body.scrollWidth,rect.x>=0&&rect.right<innerWidth,dialogs.every(d=>d.top>=0&&d.bottom<=innerHeight&&d.left>=0&&d.right<=innerWidth&&d.width>0&&d.height>100),$("workspace").value,devicePixelRatio]
   },panels)
   assert.deepEqual(view,[width,width,true,true,name,2],name)
  }
  for(const [button,name] of [["#harmony","Compose"],["#sound","Sound"]]){
   await require("./menu.cjs").press(p,button.slice(1))
   await require("./menu.cjs").press(p,"dualCode")
   assert(await p.isVisible(".splitDock #editor"))
   assert(await p.isVisible(".splitDock #studio"))
   await checkLayout(name)
   await require("./menu.cjs").home(p)
  }
  await p.click('[data-view="Mix"]')
  await checkLayout("Mix")
  await p.click('[data-view="Arrange"]')
  await checkLayout("Arrange")
  await require("./menu.cjs").press(p,"code")
  assert(await p.isVisible("#editor"))
  await checkLayout("Code")
  await require("./menu.cjs").press(p,"library")
  assert(await p.isVisible("#refLane.expanded .nrQuery"))
  assert(await p.isVisible('.nrSearch [title="パソコンの曲を開く"]'))
  await checkLayout("Code","#refLane.expanded")
  await require("./menu.cjs").press(p,"library")
  await p.click("#control")
  assert(!await p.isVisible("#waveform"))
  assert(await p.isVisible("#editor"))
  assert(await p.locator("#prompt").evaluate(el=>el===document.activeElement))
  await checkLayout("Code","#aiRail")
  await p.click('[data-view="Arrange"]')
 }
 await require("./menu.cjs").press(p,"sound")
 await require("./menu.cjs").press(p,"dualCode")
 await require("./menu.cjs").dock(p,"studio");await p.click("#studio .floatToggle")
 await p.waitForSelector("#studio.floating")
 const before=await p.locator("#studio").boundingBox()
 await p.reload()
 await p.waitForSelector("#studio.floating")
 assert.equal(await p.getAttribute("#workspace","data-active"),"Sound")
 assert(await p.isVisible(".splitDock #editor"))
 const after=await p.locator("#studio").boundingBox()
 assert(Math.abs(after.x-before.x)<2&&Math.abs(after.y-before.y)<2)
 await require("./menu.cjs").dock(p,"studio");await p.click("#studio .floatToggle")
 assert.equal(await p.locator("dialog.floating").count(),0)
 assert.deepEqual(errors,[])
 console.log("high DPI workspace layouts OK")
 }finally{await browser.close()}
})()

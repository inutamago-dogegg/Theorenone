const {chromium}=require('playwright'),assert=require('node:assert/strict')
;(async()=>{
 const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]})
 try{
 const p=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:2})
 await p.goto("http://127.0.0.1:17846")
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 for(const [width,height] of [[1440,900],[1280,720]]){
  await p.setViewportSize({width,height})
  for(const name of ["Compose","Reference","Sound","Mix","AI","Code","Arrange"]){
   await p.selectOption("#workspace",name)
   if(["Compose","Reference","Sound","AI"].includes(name))await p.click("#dualCode")
   const view=await p.evaluate(()=>{
    const dialogs=[...document.querySelectorAll('dialog.docked[open]')].map(el=>el.getBoundingClientRect())
    const rect=$("workspace").getBoundingClientRect()
    return [innerWidth,document.body.scrollWidth,rect.x>0&&rect.right<innerWidth,dialogs.every(d=>d.top>=0&&d.bottom<=innerHeight&&d.left>=0&&d.right<=innerWidth&&d.height>100),$("workspace").value,devicePixelRatio]
   })
   assert.deepEqual(view,[width,width,true,true,name,2])
  }
 }
 assert.deepEqual(errors,[])
 console.log("high DPI workspace layouts OK")
 }finally{await browser.close()}
})()

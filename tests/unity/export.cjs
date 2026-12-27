if (require("../app.cjs").standalone(module)) return;
const {chromium}=require("playwright")
const path=require('path')
;(async()=>{
const browser=await chromium.launch({channel:'msedge'})
try{
const p=await browser.newPage({viewport:{width:1280,height:720}})
await p.goto(require("../app.cjs").url)
await p.click('#newtrack')
await p.click('#render')
await p.click("#frameOptions summary");
await p.fill('#fromFrame','113');await p.fill('#toFrame','44213')
async function save(id,file){
 let [dl]=await Promise.all([p.waitForEvent('download'),p.click('#'+id)])
 await dl.saveAs(path.join(process.argv[2],file))
}
for(let i=0;i<2;i++){
 await p.selectOption('#stem',String(i))
 await save('bounce','layer'+i+'.wav')
}
await save('markers','loop.json')
await p.keyboard.press('Escape')
for(let name of ['Compose','Reference','Sound','Mix','Code','AI','Arrange']){
 await p.click('[data-view="'+name+'"]')
 await p.waitForTimeout(150)
 require('node:assert/strict').equal(await p.getAttribute("#workspace","data-active"),name);console.log(name,await p.evaluate(()=>[$('workspace').value,document.querySelector('dialog[open]')?.id,$('roll').clientWidth,document.body.scrollWidth]))
}
}finally{await browser.close()}
})()

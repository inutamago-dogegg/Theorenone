if (require("./app.cjs").standalone(module)) return;
const {chromium}=require('playwright'),assert=require('node:assert/strict')
;(async()=>{
let browser=await chromium.launch({channel:'msedge'})
try{
let p=await browser.newPage()
p.setDefaultTimeout(20000)
p.on('pageerror',e=>console.error(e))
await p.goto(require("./app.cjs").url)
let click=id=>require('./menu.cjs').press(p,id)
await p.evaluate(()=>$("aiMore").open=true);
await click('control');await p.click('#external > summary');await click('bridge')
let token=await p.textContent('#token')
await p.keyboard.press('Escape')
const run=async data=>{
 let res=await fetch(require("./app.cjs").url + "/control/run",{method:'POST',headers:{'X-Theorenone':'1'},body:JSON.stringify({token,data})})
 if(!res.ok)throw Error(await res.text())
 return res.json()
}
const limits=await p.evaluate(()=>{
 const score=blank.replace("bars 4","bars 4\n    at 0/3840 C4:480/3840(vel=90)")
 const project=parse(score)
 const row=project.tracks[0].clips[0].notes[0].row+1
 const test=(scope,text,base=project)=>{
  try{enforceScope(base,parse(text),{track:"Track_01",...scope});return true}catch(e){return false}
 }
 const change=score.replace("vel=90","vel=80"), clip="part1"
 const repeated=score.replace("at bar 1 use part1","at bar 1 use part1\n  at bar 5 use part1")
 const scoped={clip,range:[0,960],noteField:"velocity"}
 return [
 test(scoped,change),test(scoped,change.replace("C4:","D4:")),test({...scoped,noteField:"pitch"},change),test({...scoped,noteField:"length"},score.replace(":480/",":500/")),test({...scoped,noteField:"start"},score.replace("at 0/","at 10/")),
 test({field:"gain"},score.replace("mix 80","mix 55")),
 test({field:"pan"},score.replace("mix 80","mix 55")),
 test({clip,rows:[row]},change),test({clip,rows:[row+1]},change),
 test({clip,range:[0,480]},change),test({clip,range:[0,470]},change),
 test({clip,range:[0,480]},repeated.replace("vel=90","vel=80"),parse(repeated))]
})
assert.deepEqual(limits,[true,false,false,true,true,true,false,true,false,true,false,false])
let {revision:base}=await run({method:'inspect'})
const fs=require("node:fs"),os=require("node:os"),path=require("node:path")
const input=path.join(os.tmpdir(),require("node:crypto").randomUUID()+".theo")
if(process.env.THEORENONE_TEST_PYTHON){
 const cmd=require("node:util").promisify(require("node:child_process").execFile)
 const execute=file=>cmd(process.env.THEORENONE_TEST_PYTHON,['tools/theorenone.py',...(file?[file]:[])],{env:{...process.env,THEORENONE_SESSION:token}})
 try{
  assert.equal(JSON.parse((await execute()).stdout).revision,base)
  fs.writeFileSync(input,JSON.stringify({method:'validate',base,changes:[{line:1,before:['tempo 120'],after:['tempo 110'],purpose:'検証'}]}))
  assert.equal(JSON.parse((await execute(input)).stdout).valid,true)
 }finally{if(fs.existsSync(input))fs.unlinkSync(input)}
}
const {Client}=await import("@modelcontextprotocol/sdk/client/index.js")
const {StdioClientTransport}=await import("@modelcontextprotocol/sdk/client/stdio.js")
const client=new Client({name:"Theorenone-tests",version:"1"})
try{
 await client.connect(new StdioClientTransport({command:process.execPath,args:["tools/control.mjs","--mcp"],env:{THEORENONE_SESSION:token,THEORENONE_PORT:process.env.THEORENONE_PORT}}))
 const tools=(await client.listTools()).tools.map(t=>t.name)
 assert(!tools.includes('theorenone_approve'))
 const inspect=await client.callTool({name:"theorenone_inspect",arguments:{}})
 assert.equal(JSON.parse(inspect.content[0].text).revision,base)
 const invalid=await client.callTool({name:"theorenone_validate",arguments:{base:"stale",changes:[]}})
 assert.equal(invalid.isError,true)
}finally{await client.close()}
const cli=(flag,version)=>require("node:util").promisify(require("node:child_process").execFile)(process.execPath,["tools/control.mjs",flag,input,version],{env:{...process.env,THEORENONE_SESSION:token}})
try {
 fs.writeFileSync(input,(await run({method:'inspect'})).source.replace('tempo 120','tempo 117').replaceAll('\n','\r\n'))
 await assert.rejects(cli('--propose-file','old'))
 await cli('--check-file',base)
 assert.equal(await p.inputValue('#tempo'),'120')
 assert(JSON.parse((await cli('--propose-file',base)).stdout).pending)
 assert.equal(await p.inputValue('#tempo'),'117')
 await click('cancel')
 base=(await run({method:'inspect'})).revision
} finally {fs.unlinkSync(input)}
assert((await run({method:"export",base,formats:["bad"]})).error)
assert((await run({method:'export',base,game:true,dry:true})).error)
const [zip,job]=await Promise.all([p.waitForEvent("download"),run({method:"export",base,formats:["wav","flac"],to:4410})])
assert.equal(job.total,2)
assert.match(zip.suggestedFilename(),/zip$/)
assert.equal((await run({method:"export_status"})).state,"done")
let edit={method:'propose',base,changes:[{line:1,before:['tempo 120'],after:['tempo 95'],purpose:'tempo'},{line:2,before:['meter 4/4'],after:['meter 3/4'],purpose:'meter'}]}
await click('control');await p.selectOption('#editScope','track');await p.keyboard.press('Escape')
edit.base=(await run({method:'inspect'})).revision
assert.match((await run(edit)).error,/許可範囲外/)
await click('control');await p.selectOption('#editScope','all');await p.keyboard.press('Escape')
edit.base=(await run({method:'inspect'})).revision
assert((await run({...edit,base:'old'})).error)
assert((await run({...edit,changes:edit.changes.map(c=>({...c,group:'both'}))})).pending)
await click('control');await p.locator('#changes input').last().uncheck()
assert.equal(await p.locator('#changes input:checked').count(),0)
await p.keyboard.press('Escape');await click('cancel')
assert((await run({method:'approve',base})).error)
assert((await run(edit)).pending)
assert.equal(await p.inputValue('#tempo'),'95')
await click('control');await p.locator('#changes input').last().uncheck();await p.keyboard.press('Escape')
assert.equal(await p.inputValue('#meter'),'4')
await click('accept')
assert((await run(edit)).error)
await click('undo')
assert.equal(await p.inputValue('#tempo'),'120')
await click('control');await click('mode');await p.keyboard.press('Escape')
edit.base=(await run({method:'inspect'})).revision
assert.equal((await run(edit)).pending,false)
assert.equal(await p.inputValue('#meter'),'3')
await click('control')
await p.evaluate(()=>$("aiMore").open=true);
await p.selectOption("#engine",{index:0});
await p.fill('#prompt','音量を65、残響を10')
await click('explain')
assert.equal(await p.evaluate(()=>tr.gain),80)
await click('execute')
assert.equal(await p.evaluate(()=>tr.gain),65)
assert.equal(await p.evaluate(()=>tr.fx.send),10)
await click('undo')
assert.equal(await p.evaluate(()=>tr.gain),80)
await p.evaluate(()=>{protection={name:tr.name}})
assert((await run({...edit,base:(await run({method:'inspect'})).revision,changes:[{line:1,before:['tempo 95'],after:['tempo 120']}]})).error)
await p.evaluate(()=>{protection=null})
const request=require("node:crypto").randomUUID(),time=Date.now()
const numbered={method:"propose",request,time,preview:true,base:(await run({method:"inspect"})).revision,
 changes:[{line:1,before:["tempo 95"],after:["tempo 100"],purpose:"tempo"}]}
const first=await run(numbered)
assert.equal(first.pending,true)
assert.deepEqual(await run(numbered),first)
assert((await run({...numbered,preview:false})).error)
await click("cancel")
assert.deepEqual(await run(numbered),first)
assert.equal((await run({method:"inspect"})).comparing,false)
const status=await fetch(require("./app.cjs").url+"/control/status",{method:"POST",headers:{"X-Theorenone":"1"},body:JSON.stringify({token,request,time})})
assert.deepEqual(await status.json(),{status:"applied",stamp:first.revision,result:first})
await p.evaluate(()=>disconnectControl())
await assert.rejects(run({method:"inspect"}),/接続キー/)
console.log('control OK')
}finally{await browser.close()}
})()

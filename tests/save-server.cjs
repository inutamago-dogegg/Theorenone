if (require("./app.cjs").standalone(module)) return;
const read=f=>fs.readFileSync(f,"utf8"),write=(f,s)=>fs.writeFileSync(f,s);
const fs=require("node:fs");
const assert=require('node:assert/strict'),path=require('node:path');
const url=require("./app.cjs").url;
(async()=>{
const file=path.join(process.env.LOCALAPPDATA,'round.theo');
const headers={'X-Theorenone':'1',Origin:url},send=(action,meta,body='',h=headers)=>fetch(url+'/songs/'+action,{method:'POST',headers:h,body:JSON.stringify(meta)+'\n'+body});
for(const h of [{},{Origin:url},{'X-Theorenone':'1'},{...headers,Origin:'http://example.invalid'}])assert.equal((await send('list',{},'',h)).status,403);
const wrongHost = await new Promise((resolve,reject) => {
  require("node:http").get(url+"/health",{headers:{Host:"invalid.local"}},res=>{
    res.resume();
    resolve(res.statusCode);
  }).on("error",reject);
});
assert.equal(wrongHost,403);
const [entry]=await (await send('list',{})).json();assert.equal(entry.path,file);
const opened=await (await send('open',{id:entry.id})).text();const meta=JSON.parse(opened.split('\n')[0]);assert.equal(opened.split('\n')[1],'before');
let key={id:entry.id,version:meta.version};
assert.equal((await send('save',{path:file},'unsafe')).status,400);
assert.equal((await send('save',{id:file},'unsafe')).status,400);
const saved=await send('save',key,'new');assert.equal(saved.status,200);assert.equal(read(file),'new');key.version=(await saved.json()).version;
write(file,'external');assert.equal((await send('save',key,'overwritten')).status,400);assert.equal(read(file),'external');
console.log("Auth, origin, path, recent, open, overwrite, conflict passed");
})().catch(e=>{console.error(e);process.exitCode=1})
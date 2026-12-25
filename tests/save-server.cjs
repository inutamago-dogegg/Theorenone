// In the shared suite only check the HTTP boundary. Standalone writes use an isolated profile.
const read=f=>fs.readFileSync(f,"utf8"),write=(f,s)=>fs.writeFileSync(f,s);
const fs=require("node:fs");
const assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const url="http://127.0.0.1:17846";
(async()=>{
const shared=process.argv.includes('--shared');
if(!shared && await fetch(url+'/health').catch(()=>null))throw Error('existing server');
let dir, root, file;
if (!shared) {
  dir=fs.mkdtempSync(path.join(os.tmpdir(),'theo-http-'));
  root=path.join(dir,process.platform==='darwin'?'Library/Application Support':'','Theorenone');
  file=path.join(dir,'round.theo');
  fs.mkdirSync(root,{recursive:true});
  write(file,'before');
  write(path.join(root,'recent-songs.json'),JSON.stringify([file]));
}
const server=shared ? null : cp.spawn(process.platform==='win32'?'target/release/theorenone.exe':'target/release/theorenone',['--headless'],{env:{...process.env,LOCALAPPDATA:dir,HOME:dir,XDG_DATA_HOME:dir},windowsHide:true});
try{
for(let i=0;i<40;i++){if(await fetch(url+'/health').catch(()=>null))break;await new Promise(r=>setTimeout(r,100))}
const headers={'X-Theorenone':'1',Origin:url},send=(action,meta,body='',h=headers)=>fetch(url+'/songs/'+action,{method:'POST',headers:h,body:JSON.stringify(meta)+'\n'+body});
for(const h of [{},{Origin:url},{'X-Theorenone':'1'},{...headers,Origin:'http://example.invalid'}])assert.equal((await send('list',{},'',h)).status,403);
if(shared){
  assert.equal((await send('list',{})).status,200);
  console.log('Song request header and origin checks passed');
  return;
}
const [entry]=await (await send('list',{})).json();assert.equal(entry.path,file);
const opened=await (await send('open',{id:entry.id})).text();const meta=JSON.parse(opened.split('\n')[0]);assert.equal(opened.split('\n')[1],'before');
let key={id:entry.id,version:meta.version};
assert.equal((await send('save',{path:file},'unsafe')).status,400);
assert.equal((await send('save',{id:file},'unsafe')).status,400);
const saved=await send('save',key,'new');assert.equal(saved.status,200);assert.equal(read(file),'new');key.version=(await saved.json()).version;
write(file,'external');assert.equal((await send('save',key,'overwritten')).status,400);assert.equal(read(file),'external');
console.log("Auth, origin, path, recent, open, overwrite, conflict passed");
}finally{
  if (server) {
    server.kill();
    fs.unlinkSync(file);
    fs.unlinkSync(path.join(root,'recent-songs.json'));
  }
}
})().catch(e=>{console.error(e);process.exitCode=1})
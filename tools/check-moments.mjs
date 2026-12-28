import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {fileURLToPath} from "node:url";
import {setTimeout as wait} from "node:timers/promises";
import {isDeepStrictEqual as equal} from "node:util";


const args=process.argv.slice(2);
const app=args.includes("--app") ? args[args.indexOf("--app")+1] :
  fileURLToPath(new URL("../target/release/theorenone"+(process.platform==="win32"?".exe":""),import.meta.url));
const origin="http://127.0.0.1:17846";
const validKey=k=>typeof k==="string" && /^[a-f0-9]{32}$/i.test(k);
const known=new Set("key name a b rangeName impression bpm root parts songBeat corrections method estimates estimated profile rms width".split(" "));

async function profile(copy,tmp) {
  const dest=path.join(tmp,"profile");
  const local=path.join("Default","Local Storage","leveldb");
  const src=path.join(copy,"Desktop","EBWebView",local);
  fs.mkdirSync(path.join(dest,local),{recursive:true});
  for (const file of fs.readdirSync(src,{withFileTypes:true})) {
    if (file.isFile() && file.name!=="LOCK")
      fs.copyFileSync(path.join(src,file.name),path.join(dest,local,file.name));
  }
  const {chromium}=await import("playwright");
  const context=await chromium.launchPersistentContext(dest,{channel:"msedge",serviceWorkers:"block",
    args:["--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    await context.route("**/*",route=>route.fulfill({contentType:"text/html",body:"<html></html>"}));
    const page=await context.newPage();
    await page.goto(origin);
    return {context,read:()=>page.evaluate(()=>localStorage.getItem("references"))};
  } catch(e) {await context.close(); throw e;}
}

async function launch(tmp) {
  const server=net.createServer();
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const port=String(server.address().port);
  server.close();
  await once(server,"close");
  if (port==="17846") throw Error();
  const url="http://127.0.0.1:"+port;
  const child=spawn(app,["--headless"],{stdio:["pipe","ignore","ignore"],windowsHide:true,
    env:{...process.env,THEORENONE_PORT:port,THEORENONE_TEST_DIR:tmp,HOME:tmp,LOCALAPPDATA:tmp,XDG_DATA_HOME:tmp}});
  let failed=false;
  child.on("error",()=>{failed=true;});
  async function stop(){
    if (!child.pid || child.exitCode!==null || child.signalCode) return;
    const done=once(child,"exit");
    child.stdin.end();
    const timer=setTimeout(()=>child.kill(),3000);
    try {await done;} finally {clearTimeout(timer);}
  }
  for(let i=0;i<100 && !failed && child.exitCode===null;i++){
    const res=await fetch(url+"/health",{redirect:"error",signal:AbortSignal.timeout(400)}).catch(()=>null);
    if(res?.headers.get("X-Theorenone-Pid")===String(child.pid)) {
      return {stop,async call(action,data){
        const r=await fetch(url+"/moments/"+action,{method:"POST",headers:{Origin:url,"X-Theorenone":"1"},
          body:JSON.stringify(data),redirect:"error"});
        if(!r.ok) throw Error();
        return action==="audio"?Buffer.from(await r.arrayBuffer()):r.json();
      }};
    }
    await wait(100);
  }
  await stop();
  throw Error();
}

function wave(file) {
  const fd=fs.openSync(file,"r");
  try {
    const read=(at,n)=>{
      const bytes=Buffer.alloc(n);
      if(fs.readSync(fd,bytes,0,n,at)!==n) throw Error();
      return bytes;
    };
    const limit=read(4,4).readUInt32LE()+8;
    let fmt,data,size;
    for(let i=12;i<limit;) {
      const h=read(i,8),len=h.readUInt32LE(4);
      if(h.toString("ascii",0,4)==="fmt " && len<=65554) fmt=read(i+8,len);
      if(h.toString("ascii",0,4)==="data"){data=i+8;size=len;}
      i+=8+len+len%2;
    }
    return {fmt,data,size};
  } finally {fs.closeSync(fd);}
}
function sameAudio(asset,clip,row,excerpt) {
  const src=wave(asset), out=wave(clip), rate=src.fmt.readUInt32LE(4), block=src.fmt.readUInt16LE(12);
  const a=Math.floor(row.a*rate/44100), b=Math.min(src.size/block,a+60*rate,Math.ceil(row.b*rate/44100));
  if (!src.fmt.equals(out.fmt) || out.size!==(b-a)*block || excerpt.a!==row.a ||
      excerpt.b!==Math.min(row.b,row.a+60*44100,Math.ceil(b*44100/rate))) return false;
  const fd=fs.openSync(asset,"r");
  try {
    const buf=Buffer.alloc(out.size);
    return fs.readSync(fd,buf,0,buf.length,src.data+a*block)===buf.length &&
      buf.equals(fs.readFileSync(clip).subarray(out.data,out.data+out.size));
  } finally {fs.closeSync(fd);}
}
async function check(copy,tmp) {
  const {context,read}=await profile(copy,tmp);
  let proc;
  try {
    const raw=await read();
    if(raw===null) throw Error();
    const rows=JSON.parse(raw);
    const assets=path.join(tmp,process.platform==="darwin"?"Library/Application Support":"","Theorenone","assets");
    fs.mkdirSync(assets,{recursive:true});
    for(const key of new Set(rows.map(r=>r?.key).filter(validKey))) {
      const name=key+".wav", src=path.join(copy,"assets",name);
      if(fs.existsSync(src) && fs.lstatSync(src).isFile()) fs.copyFileSync(src,path.join(assets,name));
    }
    proc=await launch(tmp);
    const before=await proc.call("list",{raw});
    if(before.problem || before.items.length!==rows.length) throw Error();
    const result=await proc.call("move",{raw,ids:before.pending});
    const after=await proc.call("list",{raw});
    let same=0,sound=0;
    const moved=after.items.filter(r=>r.mark).length;
    for(const [i,row] of rows.entries()) {
      const id=before.legacy[i], item=await proc.call("open",{raw,id});
      const expected=row && typeof row==="object" && !Array.isArray(row)?{...row}:{original:row};
      if (typeof expected.rangeName==="string" && !expected.rangeName) delete expected.rangeName;
      expected.uuid=id;
      const {mark,excerpt,...actual}=item;
      if(equal(actual,expected)) same++;
      else for(const key of new Set([...Object.keys(expected),...Object.keys(actual)]))
        if(!equal(expected[key],actual[key])) console.log(i+1,"件目",known.has(key)?key:"その他");
      if(mark) {
        const clip=path.join(tmp,"Theo Clips",id,"original.wav");
        if(sameAudio(path.join(assets,row.key+".wav"),clip,row,excerpt)) sound++;
        else console.log(i+1,"件目 音声");
      }
    }
    await proc.stop();
    proc=await launch(tmp);
    await proc.call("move",{raw,ids:before.pending});
    const again=await proc.call("list",{raw});
    const unchanged=raw===await read();
    const stable=equal(after.items,again.items) && after.items.length===rows.length;
    console.log("元の記録",rows.length,"棚",moved,"元のまま",rows.length-moved,"全項目一致",same,"音声一致",sound);
    console.log("元の文字列一致",unchanged,"再起動後の件数と一覧一致",stable);
    if(!stable || !unchanged || result.full || moved!==sound || same!==rows.length ||
       after.unreadable || after.problem || result.moved.length!==moved) process.exitCode=1;
  } finally {try{await proc?.stop();} finally {await context.close();}}
}
async function main(){
  if(!args[0] || args[0]==="--app") throw Error();
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"theo-check-"));
  try {await check(path.resolve(args[0]),tmp);}
  finally {fs.rmSync(tmp,{force:true,recursive:true,maxRetries:8});}
}
main().catch(()=>{console.log("一致を確認できませんでした");process.exitCode=1;});

const {chromium}=require("playwright"), http=require("http");
(async()=>{
 const s=http.createServer((q,r)=>{r.setHeader("content-type","text/html");r.end("<button id=b>x</button>");}).listen(17999);
 for(let i=0;i<8;i++){
  const b=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  const p=await b.newPage(); await p.goto("http://127.0.0.1:17999/");
  await p.evaluate(()=>{ b.onclick=()=>{const t=performance.now();const a=new AudioContext({sampleRate:48000,latencyHint:"interactive"});const u=performance.now();const r=a.resume();const v=performance.now();
    window.out=r.then(()=>({make:u-t,resume:v-u,running:performance.now()-v,second:(()=>{const x=performance.now();new AudioContext();return performance.now()-x;})()}));}; });
  const t=Date.now(); await p.click("#b"); const c=Date.now()-t;
  console.log(i,c,JSON.stringify(await p.evaluate(()=>window.out))); await b.close();
 }
 s.close();
})();

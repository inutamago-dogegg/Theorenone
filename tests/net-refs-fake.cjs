const titles = ["静かなピアノ","遠い岬","午後の窓","木陰の椅子","夕方の渡し船","白い灯台","小さな坂","雨の庭","青い便り","雲の間",
  "夜の散歩","夏の終わり","銀の糸","朝の支度","川沿いの道","薄明かり","水面の月","雪の駅","北の森","風の通り道"];
const names = ["淡野 澄","空井 岳","汐路 凪","水庭 透"];
const ratio = id=>[2,1,.6][Number(id)%3];
function row(i,saved=false) {
  const medium = ["song","video","picture","comic","page"][i%5], id = String(i+1);
  const title = titles[i%20]+(i>=20 ? "　"+titles[Math.floor(i/20)%20] : "");
  return {id,title,author:names[i%4],site:"水辺文庫",tool:i%2 ? "色箱" : "音箱",medium,cover:"/beside/"+id,length:145,at:0,
    near:i===5 ? "雨の音、右手だけ" : "",kept:saved,here:false,url:"https://example.com/"+id,
    embed:i%5<2 ? "https://player.vimeo.com/video/"+id : ""};
}
module.exports = async function fake(page,options={}) {
  const state = {count:20,own:0,batch:4,hold:false,fit:null,broken:[],empty:[],problem:null,found:false,deny:false,delay:0,calls:[],...options};
  const library = new Map(), jobs = [], hidden = new Set(), details = new Map();
  for (let i=0;i<state.own;i++) {
    const r = row(i,true);
    if (i===1 || i===2) r.embed = r.url = "";
    library.set(r.id,r);
  }
  state.library = library;
  state.hidden = hidden;
  state.details = details;
  state.browsers = [];
  await page.route("**/*",async route=>{
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    const json = data=>route.fulfill({json:data});
    if (url.origin === "https://player.vimeo.com") return route.fulfill({contentType:"text/html;charset=utf-8",body:`
      <style>body{background:#284655;color:white;display:grid;place-items:center}button{font-size:20px}</style>
      <button>▶</button><script>
      let at=12.5;
      const b=document.querySelector("button");
      function report(){parent.postMessage({event:"timeupdate",data:{seconds:at}},"*")}
      function play(on){b.textContent=on ? "Ⅱ" : "▶";parent.postMessage({event:on ? "play" : "pause"},"*");report()}
      b.onclick=()=>play(true);
      if (location.search.includes("autoplay=1")) play(true);
      onmessage=e=>{
        const m=JSON.parse(e.data);
        if(m.method==="pause") play(false);
        if(m.method==="setCurrentTime") at=m.value;
        if(m.method==="play") play(true);
        report();
      };
      </script>`});
    if (url.hostname === "localhost") return route.continue();
    if (url.origin === "https://embed.nicovideo.jp") return route.fulfill({contentType:"text/html;charset=utf-8",body:`<button>▶</button><script>
      const b=document.querySelector("button"), tell=(eventName,data)=>parent.postMessage({eventName,data},"*");
      onmessage=e=>{
        if(!["play","pause"].includes(e.data.eventName)) return;
        const on=e.data.eventName==="play";
        b.textContent=on ? "Ⅱ" : "▶";
        tell("playerStatusChange",{playerStatus:on ? 2 : 3});
        tell("playerMetadataChange",{currentTime:7000,duration:60000});
      };
      setTimeout(()=>tell("loadComplete",{videoInfo:{lengthInSeconds:60}}),50);
      </script>`});
    if (url.origin === "https://w.soundcloud.com") return route.fulfill({contentType:"text/html;charset=utf-8",body:`<button>頭</button><script>
      const tell=method=>parent.postMessage(JSON.stringify({method}),"*");
      onmessage=e=>{
        const m=JSON.parse(e.data);
        if(m.method==="seekTo") document.querySelector("button").textContent=m.value;
        if(m.value==="play") setTimeout(()=>tell("play"),50);
      };
      setTimeout(()=>tell("ready"),location.search.includes("slow") ? 600 : 0);
      </script>`});
    // 試聴が終わった所。止まったとは知らせない。鳴り出すまで飛べず、resumeは頭から鳴らす。
    if (url.origin === "https://open.spotify.com") return route.fulfill({contentType:"text/html;charset=utf-8",body:`<button>終わり</button><script>
      let at=30, on=false;
      const tell=()=>parent.postMessage({type:"playback_update",payload:{position:at*1000,isPaused:!on && at<30}},"*");
      setInterval(()=>{ if(on) at+=.1; tell(); document.querySelector("button").textContent=(on ? "鳴る " : "止まる ")+Math.floor(at); },100);
      onmessage=e=>{
        const {command,timestamp}=e.data;
        if(command==="seek" && on) at=timestamp;
        if(command==="resume" || command==="play") { at=0; setTimeout(()=>on=true,200); }
        if(command==="pause") on=false;
      };
      </script>`});
    // 保存だけの入口は番地が違う。
    if (url.hostname === "127.0.0.1" && path.match(/^\/(songs\/draft|records|keys|control)/)) return route.continue();
    if (url.origin !== require("./app.cjs").url) return route.abort();
    if (path === "/beside/list") return json([...library.values()].map(r=>({...r,kind:r.medium==="picture" ? "image" : r.medium})));
    if (path==="/beside/900" && state.audio) return route.fulfill({contentType:"audio/wav",body:state.audio});
    if (/^\/beside\/\d+$/.test(path)) {
      const n = Number(path.slice(8));
      if (state.broken.includes(n-1)) return route.fulfill({status:404,body:""});
      return route.fulfill({contentType:"image/svg+xml",body:`<svg xmlns="http://www.w3.org/2000/svg" width="${80*ratio(n)}" height="80">
        <rect width="100%" height="80" fill="hsl(${n*37%360},24%,42%)"/><circle cx="${20+n%40}" cy="32" r="17" fill="#efdfbb"/>
        <path d="M0 60L45 43L80 55V80H0" fill="#355060"/></svg>`});
    }
    if (!path.startsWith("/refs/")) return route.fallback();
    const name = path.startsWith("/refs/file/") ? "file" : path.slice(6), data = name==="file" ? {} : req.postDataJSON();
    state.calls.push({name,...data});
    if (req.method()!=="POST" || req.headers()["x-theorenone"]!=="1") return route.abort();
    const job = jobs.find(j=>j.find===data.find);
    switch (name) {
      case "own": {
        const ids = new Set(data.ids);
        const all = [...library.values()].reverse().filter(r=>!hidden.has(r.id));
        const choices = key=>{
          const counts = new Map();
          for (const r of all) if (r[key]) counts.set(r[key],(counts.get(r[key]) || 0)+1);
          return [...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a));
        };
        const rows = all.filter(r=>(!ids.size || ids.has(r.id)) &&
          (!data.media.length || data.media.includes(r.medium)) && (!data.site || r.site===data.site) &&
          (!data.tool || r.tool===data.tool) && data.text.split(/\s+/).every(w=>
            [r.title,r.author,r.site,...(details.get(r.id)?.tags || [])].join(" ").includes(w)));
        if (ids.size) rows.sort((a,b)=>data.ids.indexOf(a.id)-data.ids.indexOf(b.id));
        return json({rows:rows.slice(data.from,data.from+data.count),total:rows.length,loading:false,
          ratios:data.ratios ? rows.map(r=>ratio(r.id)) : undefined,sites:choices("site"),tools:choices("tool")});
      }
      case "browser":
        if (data.do==="install") state.folder = "extension";
        if (data.do==="remove") { state.folder = ""; state.browsers = []; }
        return json({folder:state.folder || "",browsers:state.browsers});
      case "find":
        jobs.unshift({find:jobs.length+1,...data,rows:[],start:Date.now(),offset:(state.offset || 0)+jobs.length*20});
        return json({find:jobs[0].find});
      case "more": {
        if (state.delay) await new Promise(resolve=>setTimeout(resolve,state.delay));
        const failed = state.problem && !state.found;
        const count = failed || job.stop ? 0 : Math.min(state.count-data.seen,state.hold && data.seen ? 0 : state.batch);
        const result = i=>{
          const r = row(job.offset+i);
          if (state.empty.includes(job.offset+i)) r.cover = "";
          if (state.deny) r.embed = "";
          return library.get(r.id) || {...r,id:undefined};
        };
        const rows = Array.from({length:count},(_,i)=>result(data.seen+i));
        job.rows.push(...rows);
        let fit;
        if (!failed && !job.stop) {
          const indices = (typeof state.fit==="function" ? state.fit(data,job) : state.fit)?.slice(data.fit || 0);
          if (indices?.length) {
            fit = indices.map(result);
            job.fit = [...(job.fit || []).slice(0,data.fit || 0),...fit];
          }
        }
        return json({rows,fit,words:state.words || [],changed:state.changed || [],seconds:(Date.now()-job.start)/1000,doing:{state:"search",host:"水辺文庫"},
          problem:state.problem,done:!!failed || !!job.stop || job.rows.length>=state.count});
      }
      case "stop": job.stop = true; return json({});
      case "past": return json(jobs.slice(0,50).map(({fit,rows,...job})=>({...job,
        rows:fit ? [...fit,...rows.filter(r=>!fit.some(f=>f.url===r.url))] : rows})));
      case "look": return json({row:{...row(90),url:data.url,embed:state.deny ? "" : state.embed || row(90).embed}});
      case "file":
      case "keep": {
        if (name==="file") state.audio = req.postDataBuffer();
        const r = name==="file" ? {id:"900",medium:"audio",title:decodeURIComponent(path.slice("/refs/file/".length)),kept:true} : {...data.row,kept:true};
        if (!r.id) r.id = (r.cover || r.url).split("/").pop();
        const already = library.has(r.id);
        library.set(r.id,r);
        hidden.delete(r.id);
        return json({row:r,already});
      }
      case "item": return json({row:library.get(data.id),moments:[],memo:"",tags:[],seen:0,...details.get(data.id)});
      case "change": {
        const old = details.get(data.id) || {seen:0};
        if (old.seen!==data.seen) return json({row:library.get(data.id),moments:[],memo:"",tags:[],...old});
        details.set(data.id,{...old,...data,seen:data.seen+1});
        return json({seen:data.seen+1});
      }
      case "hide": case "show":
        data.ids.forEach(id=>name==="hide" ? hidden.add(id) : hidden.delete(id));
        return json({});
      case "site": return json({});
      default: return route.abort();
    }
  });
  return state;
};
// 欄を開いた直後は道具の列が組み直され、狭い窓では折り返しが一段増える。落ち着いた位置を返す。
module.exports.settled = async (page,read)=>{
  let last = await read();
  for (let calm=0;calm<8;) {
    await page.waitForTimeout(100);
    const now = await read();
    calm = JSON.stringify(now)===JSON.stringify(last) ? calm+1 : 0;
    last = now;
  }
  return last;
};

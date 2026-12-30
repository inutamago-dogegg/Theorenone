if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const {randomUUID} = require("node:crypto");
const root = require("./app.cjs").url;
const base = process.env.THEORENONE_TEST_DIR;
const shelf = path.join(base,"Theo Clips");
const get = (id,range,extra={}) => fetch(root+"/beside/"+id,{
  headers:{Origin:root,...(range ? {Range:"bytes="+range} : {}),...extra}
});
const listing = async () => (await fetch(root+"/beside/list",{
  method:"POST",headers:{"X-Theorenone":"1"}
})).json();

(async () => {
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  const prior = path.join(base,randomUUID());
  if (fs.existsSync(shelf)) fs.renameSync(shelf,prior);
  try {
    assert.deepEqual(await listing(),[]);
    assert(!fs.existsSync(shelf));
    const page = await browser.newPage({viewport:{width:1366,height:768}});
    page.setDefaultTimeout(12000);
    const file = {id:randomUUID(),name:"映像.theo",time:1234567890000,version:"1"};
    let score;
    await page.route("**/songs/**",async route=>{
      const action = new URL(route.request().url()).pathname;
      if (action === "/songs/save") {
        const data = route.request().postDataBuffer();
        score = data.subarray(data.indexOf(10)+1).toString();
        return route.fulfill({body:JSON.stringify(file)+"\n"});
      }
      if (action === "/songs/open") return route.fulfill({body:JSON.stringify(file)+"\n"+score});
      if (action === "/songs/list") return route.fulfill({json:[]});
      return route.continue();
    });
    await page.goto(root);
    const add = () => require("./menu.cjs").press(page,"addBeside");
    await add();
    await page.waitForSelector("#netRefsWide");
    await page.waitForFunction(()=>document.querySelector(".nwBar select").value === "picture,video");
    await page.keyboard.press("Escape");
    const png = await page.evaluate(()=>["red","blue"].map(color=>{
      const c = document.createElement("canvas");
      c.width = c.height = 8;
      const ctx = c.getContext("2d");
      ctx.fillStyle = color;
      ctx.fillRect(0,0,8,8);
      return c.toDataURL().split(",")[1];
    })).then(rows=>rows.map(s=>Buffer.from(s,"base64")));
    function clip(title,ext,size,extra={}) {
      const id = randomUUID(), dir = path.join(shelf,id);
      fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(path.join(dir,"clip.json"),JSON.stringify({
        version:1,id,title,ext,size,tool:"test",created:1,...extra
      }));
      return id;
    }
    const seq = clip("二色","png",png[0].length,{created:3,memo:"朝",frames:[
      {name:"original.png",size:png[0].length,duration:0.4},
      {name:"frames/000001.png",size:png[1].length}
    ]});
    fs.mkdirSync(path.join(shelf,seq,"frames"));
    fs.writeFileSync(path.join(shelf,seq,"original.png"),png[0]);
    fs.writeFileSync(path.join(shelf,seq,"frames/000001.png"),png[1]);
    const webm = Buffer.from(await page.evaluate(async()=>{
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 48;
      const stream = canvas.captureStream(12), chunks = [];
      const recorder = new MediaRecorder(stream,{mimeType:"video/webm"});
      recorder.ondataavailable = e=>chunks.push(e.data);
      const done = new Promise(resolve=>recorder.onstop=resolve);
      recorder.start(50);
      const ctx = canvas.getContext("2d");
      // 混んだ機械では、絵が一枚も入らない見出しだけの動画ができる。絵が書き込まれるまで描く。
      for (let i=0; i<3 || i<100 && chunks.reduce((n,c)=>n+c.size,0)<400; i++) {
        ctx.fillStyle = ["green","yellow","blue"][i%3];
        ctx.fillRect(0,0,48,48);
        await new Promise(resolve=>setTimeout(resolve,120));
      }
      recorder.stop();
      await done;
      stream.getTracks().forEach(t=>t.stop());
      return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
    }));
    assert(webm.length>400,"動画の見本を作れない "+webm.length);
    const video = clip("三色","webm",webm.length,{created:2});
    fs.writeFileSync(path.join(shelf,video,"original.webm"),webm);
    clip("欠落","png",10);
    const size = 2**31+321, big = clip("長い動画","webm",size);
    const movie = path.join(shelf,big,"original.webm");
    fs.writeFileSync(movie,"");
    if (process.platform === "win32") require("node:child_process").execFileSync("fsutil",
      ["sparse","setflag",movie],{windowsHide:true});
    const fd = fs.openSync(movie,"r+");
    try { fs.writeSync(fd,Buffer.from("tail"),0,4,size-4); } finally { fs.closeSync(fd); }
    function snapshot() {
      return fs.readdirSync(shelf,{recursive:true}).sort().map(name=>{
        const p = path.join(shelf,name), stat = fs.statSync(p);
        if (stat.isDirectory()) return name;
        if (p === movie) {
          const hash = require("node:crypto").createHash("sha256");
          const f = fs.openSync(p,"r"), block = Buffer.alloc(1024*1024);
          try {
            let n;
            while ((n=fs.readSync(f,block))) hash.update(block.subarray(0,n));
          } finally { fs.closeSync(f); }
          return [name,stat.size,hash.digest("hex")];
        }
        return [name,fs.readFileSync(p)];
      });
    }
    const outside = randomUUID();
    fs.mkdirSync(path.join(base,outside));
    fs.writeFileSync(path.join(base,outside,"clip.json"),JSON.stringify({
      id:outside,version:1,ext:"png",size:png[0].length
    }));
    fs.writeFileSync(path.join(base,outside,"original.png"),png[0]);
    assert.equal((await get("..%2F"+outside)).status,404);
    const before = snapshot(), rows = await listing();
    assert.equal(rows[0].id,seq);
    assert.deepEqual(rows[0].durations,[0.4,1/24]);
    assert.deepEqual(rows.find(r=>r.title==="欠落"),{title:"欠落"});
    for (const range of [size-4+"-"+(size-1),size-4+"-","-4"]) {
      const r = await get(big,range);
      assert.equal(r.status,206);
      assert.equal(r.headers.get("content-range"),"bytes "+(size-4)+"-"+(size-1)+"/"+size);
      assert.equal(r.headers.get("x-content-type-options"),"nosniff");
      assert.equal(await r.text(),"tail");
    }
    for (const range of [size+"-","6-2"]) {
      const r = await get(big,range);
      assert.equal(r.status,416);
      assert.equal(r.headers.get("content-range"),"bytes */"+size);
    }
    for (const id of ["abc","..%2Foutside",seq+"/-1",seq+"/2",seq+"/original.png"])
      assert.equal((await get(id)).status,404);
    assert.equal((await get(seq,null,{Origin:"https://example.org"})).status,403);
    assert.equal((await get(seq,null,{"Sec-Fetch-Site":"cross-site"})).status,403);
    assert.deepEqual(Buffer.from(await (await get(seq+"/1")).arrayBuffer()),png[1]);
    const bounds = id=>page.locator("#"+id).boundingBox();
    const areas = ()=>Promise.all(["timeline","roll","grid"].map(bounds));
    const wide = await areas();
    await add();
    await page.locator(".nwCard .nwView:disabled",{hasText:"欠落"}).waitFor();
    await page.fill(".nwBar .nrQuery","朝");
    await page.getByRole("button",{name:"二色"}).click();
    await page.waitForFunction(()=>document.querySelector("#beside img")?.naturalWidth===8);
    assert.deepEqual(await areas(),wide);
    await page.evaluate(()=>update(blank.replace("bars 4","bars 4\n    C4:1/4")));
    await page.click("#beside img");
    await page.waitForSelector("#beside.large");
    await page.keyboard.press("Escape");
    await page.click("#beside .besideBody button");
    await page.keyboard.press("Space");
    await page.waitForFunction(()=>playing);
    await page.keyboard.press("Space");
    await page.waitForFunction(()=>!playing);
    // 一覧の見本がまだ読み込み中でも、選んだ動画はそれを待たずに開く。
    await page.route(url=>url.pathname.endsWith(video) && url.search,()=>{});
    await page.click("#beside .besideTitle");
    // 前に絞った言葉は、開き直しても残る。
    assert.equal(await page.inputValue(".nwBar .nrQuery"),"朝");
    await page.fill(".nwBar .nrQuery","");
    await page.waitForFunction(()=>document.querySelector(".nwCard video[src]"));
    const sample = page.waitForEvent("requestfailed",{predicate:r=>new URL(r.url()).pathname.endsWith(video)});
    await page.locator(".nwCard .nwView",{hasText:"三色"}).click();
    await sample;
    await page.waitForFunction(()=>document.querySelector("#beside video")?.readyState>=1).catch(async e=>{
      // 開かない時に、どこで止まったかを残す。
      console.log(await page.evaluate(async id=>{
        const answer = await fetch("/beside/"+id), data = await answer.blob(), v = document.createElement("video");
        const opens = new Promise(done=>{ v.onloadedmetadata = ()=>done("開く"); v.onerror = ()=>done(v.error.message); setTimeout(()=>done("返事なし"),4000); });
        v.src = URL.createObjectURL(data);
        return JSON.stringify([document.querySelector("#beside").innerText,answer.status,data.size,await opens,
          [...document.querySelectorAll("video")].map(v=>[v.currentSrc,v.networkState,v.readyState,v.error?.message])]);
      },video));
      throw e;
    });
    await page.focus("#beside video");
    await page.keyboard.press("Space");
    await page.waitForFunction(()=>playing);
    assert(await page.locator("#beside video").evaluate(v=>v.muted && v.paused));
    await page.keyboard.press("Space");
    await page.waitForFunction(()=>!playing);
    await page.click("#beside .besideTitle");
    await page.locator(".nwCard .nwView",{hasText:"二色"}).click();
    const position = await bounds("beside");
    await page.evaluate(()=>saveSong(false));
    assert(score.includes("C4:1/4") && !score.includes(seq) && !score.includes("beside"));
    await page.evaluate(()=>setSong(blank,"Untitled"));
    assert.equal(await bounds("beside"),null);
    await page.evaluate(id=>loadSong(id),file.id);
    await page.waitForSelector("#beside img");
    assert.equal(await page.evaluate(()=>src),score);
    assert.deepEqual(await bounds("beside"),position);
    await page.setViewportSize({width:980,height:768});
    await page.waitForFunction(()=>document.querySelector("#beside").getBoundingClientRect().right<=980);
    const pic = await bounds("beside");
    for (const id of ["timeline","rollArea","roll","transport"]) {
      const b = await bounds(id);
      assert(pic.y+pic.height<=b.y || b.y+b.height<=pic.y || pic.x+pic.width<=b.x || b.x+b.width<=pic.x,id);
    }
    assert.deepEqual(snapshot(),before);
    await page.evaluate(()=>setSong(blank,"Untitled"));
    fs.renameSync(path.join(shelf,seq),path.join(shelf,"gone"));
    const loaded = page.waitForResponse(root+"/beside/list");
    await page.evaluate(id=>loadSong(id),file.id);
    await (await loaded).finished();
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    assert.equal(await bounds("beside"),null);
  } finally {
    await browser.close();
    fs.rmSync(shelf,{recursive:true,force:true});
    if (fs.existsSync(prior)) fs.renameSync(prior,shelf);
  }
})().catch(e=>{console.error(e);process.exitCode=1;});

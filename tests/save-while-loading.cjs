// 大きな音や絵をいくつも読み込んでいる最中に編集しても、画面が止まらず、編集が残る。
if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), {randomUUID, randomBytes} = require("node:crypto");
const zlib = require("node:zlib"), root = require("./app.cjs").url;
const shelf = path.join(process.env.THEORENONE_TEST_DIR,"Theo Clips");

function picture() {
  const side = 1400, rows = Buffer.alloc((side*3+1)*side);
  randomBytes(rows.length).copy(rows);
  for (let y=0;y<side;y++) rows[y*(side*3+1)] = 0;
  const part = (type,data)=>{
    const body = Buffer.concat([Buffer.from(type),data]), out = Buffer.alloc(body.length+8);
    out.writeUInt32BE(data.length);
    body.copy(out,4);
    out.writeUInt32BE(zlib.crc32(body),body.length+4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side);
  head.writeUInt32BE(side,4);
  head.set([8,2,0,0,0],8);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),part("IHDR",head),part("IDAT",zlib.deflateSync(rows,{level:0})),part("IEND",Buffer.alloc(0))]);
}

(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  const made = [];
  try {
    const png = picture();
    for (let i=0;i<8;i++) {
      const id = randomUUID(), dir = path.join(shelf,id);
      fs.mkdirSync(dir,{recursive:true});
      made.push(dir);
      fs.writeFileSync(path.join(dir,"clip.json"),JSON.stringify({version:1,id,title:"大きな絵"+i,ext:"png",size:png.length,tool:"test",created:i+1}));
      fs.writeFileSync(path.join(dir,"original.png"),png);
    }
    const ids = made.map(d=>path.basename(d));
    for (const kind of ["音","絵"]) {
      const page = await browser.newPage({viewport:{width:1366,height:768}});
      page.setDefaultTimeout(20000);
      await page.goto(root);
      await page.evaluate(()=>setSong(blank,"途中"));
      const done = page.evaluate(async({kind,ids})=>{
        // 音は約20MB、絵は約6MB。接続は6本なので、8つで使い切る。
        const long = parse(blank+"\n"+trackText("後ろ").replace("bar 1","bar 55")).plan;
        window.arrived = 0;
        const load = kind==="音" ? ()=>request("wav",long).then(b=>b.byteLength) : id=>new Promise((resolve,reject)=>{
          const img = new Image();
          img.onload = ()=>resolve(img.naturalWidth);
          img.onerror = ()=>reject(Error("絵を読めない"));
          img.src = "/beside/"+id;
        });
        window.loading = ids.map(id=>load(id).then(n=>{ window.arrived++; return n; }));
        // 読み込みが始まってから終わるまで、弾いた音を入れ続ける。
        let slowest = 0, edits = 0, during = 0;
        while (window.arrived<ids.length || edits<20) {
          const began = performance.now();
          pasteNotes([{pitch:40+edits%40,vel:90,start:edits%16*240,len:200}],0,0);
          slowest = Math.max(slowest,performance.now()-began);
          if (window.arrived<ids.length) during++;
          edits++;
          await new Promise(resolve=>setTimeout(resolve,15));
        }
        return {slowest,edits,during,sizes:await Promise.all(window.loading),score:src};
      },{kind,ids});
      let timer;
      const stuck = new Promise((_,reject)=>timer=setTimeout(()=>reject(Error(kind+"の読み込み中に編集すると止まる")),40000));
      const result = await Promise.race([done,stuck]);
      clearTimeout(timer);
      assert(result.during>0,"読み込み中に編集していない");
      assert.equal(result.sizes.length,8);
      assert(result.sizes.every(n=>n>=1400));
      const draft = await (await fetch(root+"/songs/draft",{method:"POST",headers:{"X-Theorenone":"1",Origin:root}})).json();
      assert.equal(draft.score,result.score,"最後の編集が残っていない");
      console.log(kind,{slowest:Math.round(result.slowest),edits:result.edits,during:result.during});
      if (kind==="絵") {
        // 保存の入口は、この画面から来た保存だけを受け取る。
        const door = await page.getAttribute('meta[name="save-door"]',"content");
        assert.match(door,/^http:\/\/127\.0\.0\.1:\d+$/);
        const ask = async(url,origin,method="POST")=>(await fetch(door+url,{method,headers:origin ? {Origin:origin} : {}})).status;
        assert.equal(await ask("/songs/draft",root),200);
        assert.equal(await ask("/songs/draft"),403);
        assert.equal(await ask("/songs/draft","https://example.com"),403);
        assert.equal(await ask("/songs/draft",root,"GET"),403);
        assert.equal(await ask("/songs/list",root),403);
      }
      await page.close();
    }
    console.log("save while loading OK");
  } finally {
    await browser.close();
    for (const dir of made) fs.rmSync(dir,{recursive:true,force:true});
  }
})().catch(e=>{ console.error(e); process.exit(1); });

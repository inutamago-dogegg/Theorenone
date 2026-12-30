if (require("./app.cjs").standalone(module)) return;
// 写しの返事を使わず、本体の入口を通す。試験の本体は外へつながない。
const {chromium} = require("playwright"), assert = require("node:assert/strict");
const url = require("./app.cjs").url;

(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    for (const headers of [{},{"X-Theorenone":"1",Origin:"https://example.org"}])
      assert.equal((await fetch(url+"/refs/own",{method:"POST",headers,body:"{}"})).status,403);
    const page = await browser.newPage({viewport:{width:1366,height:768}});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(url);
    await page.evaluate(()=>{ setSong(blank,"小径"); ViewMenu.showReference(); });
    const query = page.locator(".nrQuery"), rows = page.locator(".nrRow");
    const ask = (name,data)=>page.evaluate(([name,data])=>netRefs.request(name,data),[name,data]);
    // リンクを貼ると、残って、この曲に入る。
    await query.fill("https://example.invalid/sky");
    await query.press("Enter");
    await page.waitForSelector('.nrRow .nrKeep[aria-pressed="true"]');
    const [{id}] = (await ask("own",{text:"",media:[],ids:[],from:0,count:9})).rows;
    const {seen} = await ask("item",{id});
    await ask("change",{id,seen,title:"霧の岬",memo:"しずかな 出だし",tags:["海"]});
    assert.equal((await ask("change",{id,seen,memo:"古い画面から"})).memo,"しずかな 出だし");
    // うろ覚えの言葉でも出る。
    await query.fill("静かな しずかな");
    await rows.filter({hasText:"霧の岬"}).waitFor();
    // 手元の音は中身ごと残る。
    const sound = await page.evaluate(async()=>{
      const wav = new Uint8Array(await request("wav",model.plan));
      const {row} = await netRefs.request("file",new File([wav],"波の音.wav",{type:"audio/wav"}));
      const res = await fetch("/beside/"+row.id);
      return {row,size:wav.length,back:(await res.arrayBuffer()).byteLength,type:res.headers.get("content-type")};
    });
    assert.equal(sound.row.title,"波の音");
    assert.equal(sound.row.medium,"audio");
    assert.equal(sound.back,sound.size);
    assert.equal(sound.type,"audio/wav");
    // 残した絵は元のまま。並べる時だけ小さい。
    const photo = await page.evaluate(async()=>{
      const canvas = document.createElement("canvas"), at = canvas.getContext("2d");
      [canvas.width,canvas.height] = [2400,1200];
      const noise = at.createImageData(2400,1200);
      for (let i=0;i<noise.data.length;i+=65536) crypto.getRandomValues(noise.data.subarray(i,i+65536));
      for (let i=3;i<noise.data.length;i+=4) noise.data[i] = 255;
      at.putImageData(noise,0,0);
      const file = await new Promise(ok=>canvas.toBlob(ok,"image/jpeg"));
      const {row} = await netRefs.request("file",new File([file],"砂.jpg",{type:"image/jpeg"}));
      const read = async address=>(await (await fetch(address)).blob()).size;
      return {size:file.size,whole:await read(row.cover),small:await read(netRefs.thumb(row))};
    });
    assert.equal(photo.whole,photo.size);
    assert(photo.whole>1e6 && photo.small<2e5);
    await query.fill("");
    await page.waitForFunction(()=>[...document.querySelectorAll(".nrRow img")].some(i=>i.naturalWidth===480));
    // 消して戻す。
    const line = rows.filter({hasText:"霧の岬"});
    await line.locator(".nrView").click({button:"right"});
    await page.click("#callout button");
    await line.waitFor({state:"detached"});
    await page.click("#callout button:text('戻す')");
    await line.waitFor();
    // ブラウザーで残して窓へ戻ると、見ている一覧に出る。
    const outside = async(address,title)=>{
      const {row} = await ask("look",{url:address});
      const kept = row.id || (await ask("keep",{row})).row.id;
      const {seen} = await ask("item",{id:kept});
      await ask("change",{id:kept,seen,title});
      await page.waitForTimeout(1200);
      await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
    };
    await query.fill("");
    await line.waitFor();
    await outside("https://example.invalid/lamp","灯りの坂");
    await rows.filter({hasText:"灯りの坂"}).waitFor();
    await page.click(`#netRefs [title="一覧を開く"]`);
    await page.waitForSelector("#netRefsWide .nwCard");
    await outside("https://example.invalid/rail","錆びた線路");
    await page.locator("#netRefsWide .nwCard").filter({hasText:"錆びた線路"}).waitFor();
    await page.keyboard.press("Escape");
    // つながらない時も、題は残した物から出る。
    await query.fill("雨の夜に合う静かなピアノ");
    await query.press("Enter");
    await page.waitForSelector(".nrProgress:has-text('つながりません')");
    assert.deepEqual(errors,[]);
    console.log("net references entry OK");
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });

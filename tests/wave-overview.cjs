// 参考曲の一か所を拡大した後も、曲全体が細く見えていて、そこから別の所を選び直せる。再生ボタンと波形は動かない。
if (require("./app.cjs").standalone(module)) return;
const assert = require("node:assert/strict"), {wave} = require("./own-songs.cjs").create();
(async()=>{
  const browser = await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:768}});
    await page.goto(require("./app.cjs").url);
    await page.setInputFiles("#refFile",wave.file);
    await page.waitForFunction(()=>$("metrics").textContent.includes("RMS"));
    const strip = page.locator("#waveWhole"), box = await strip.boundingBox();
    const places = ()=>page.evaluate(()=>["listen","waveform","waveWhole"].map(id=>{ const r = $(id).getBoundingClientRect(); return [r.x,r.y,r.width,r.height]; }));
    const range = ()=>page.evaluate(()=>[+$("refStart").value,+$("refEnd").value]);
    const total = (await range())[1], x = part=>box.x+box.width*part, y = box.y+box.height/2;
    const drag = async(from,to)=>{
      await page.mouse.move(x(from),y);
      await page.mouse.down();
      await page.mouse.move(x(to),y,{steps:5});
      await page.mouse.up();
    };
    const near = (a,b,what)=>assert(Math.abs(a-b)<total*.08,what+" "+a+" / "+b);
    const still = await places();
    await drag(.5,.75);
    const [a,b] = await range();
    near(a,total*.5,"始まり"); near(b,total*.75,"終わり");
    assert.deepEqual(await places(),still);
    // 別の所を押すと、同じ長さのままそこへ移る。聴いている時は止まらずに続く。
    await page.click("#listen");
    await page.waitForFunction(()=>audition?.loop);
    await page.mouse.click(x(.2),y);
    const [c,d] = await range();
    assert(Math.abs((d-c)-(b-a))<.01,"長さは同じ");
    assert(c<=total*.2 && d>=total*.2,"押した所が入る");
    await page.waitForFunction(()=>audition?.loop && $("refLane").classList.contains("listening"));
    // 帯を押した後のSpaceは、参考曲を止めて鳴らす。自分の曲は鳴らない。
    await page.keyboard.press("Space");
    await page.waitForFunction(()=>!$("refLane").classList.contains("listening"));
    assert.equal(await page.evaluate(()=>playing),false);
    // 端を引くと、その端だけが動く。
    await drag(d/total,.6);
    const [e,f] = await range();
    assert(Math.abs(e-c)<.01,"始まりは同じ");
    near(f,total*.6,"伸ばした終わり");
    // 囲みの中を引くと、長さを変えずに動く。
    await drag((e+f)/2/total,(e+f)/2/total+.2);
    const [g,h] = await range();
    assert(Math.abs((h-g)-(f-e))<.01 && g>e,"長さを変えずに動く");
    // 囲みの中を押すと、そこから聴く。範囲は変わらない。
    await page.mouse.click(x((g+h)/2/total),y);
    assert.deepEqual(await range(),[g,h]);
    assert.deepEqual(await places(),still);
    // 短い範囲のすぐ外を押すと、伸びずに、同じ長さで移る。
    await drag(.5,.53);
    const [k,l] = await range();
    await page.mouse.click(x(l/total)+4,y);
    const [m,n] = await range();
    assert(Math.abs((n-m)-(l-k))<.01 && m>k,"伸びずに移る");
    await page.click("#refFull");
    assert.deepEqual(await range(),[0,total]);
    assert.deepEqual(await places(),still);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

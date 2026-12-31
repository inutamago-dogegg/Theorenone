// サビの手前で一瞬止める。目盛りを右クリックした拍から小節の終わりまで、全部のパートの音が止まり、ほかの所は変わらない。
const assert = require("node:assert/strict");
(async()=>{
  const browser = await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}});
    await page.goto(require("./app.cjs").url);
    const load = ()=>page.evaluate(()=>{
      const part = (name,notes,voice)=>trackText(name).replace("bars 4","bars 4\n"+notes).replace("Piano",voice);
      update("tempo 120\nmeter 4/4\n"+[
        part("Pad","    at 0/1 C4:4/1","Piano"),
        part("Line",Array.from({length:32},(_,i)=>"    at "+i+"/8 E4:1/8").join("\n"),"Piano"),
        part("Kit",Array.from({length:16},(_,i)=>"    at "+i+"/4 C2:1/8").join("\n"),"Drums"),
      ].join("\n").replaceAll("at bar 1 use part1","at bar 1 use part1\n  at bar 5 use part1"));
      select(1,0);
      repeatSelection.clear();
      $("timeline").scrollLeft = 0;
      return src;
    });
    const heard = ()=>page.evaluate(()=>model.plan.notes.map(n=>[n.track,n.start/960,(n.start+n.len)/960,n.pitch]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]));
    const menu = async(bar,beat)=>{
      const spot = await page.evaluate(([bar,beat])=>{
        const r = document.querySelector("#arr .ruler").getBoundingClientRect();
        return [r.left+trackWidth+(bar-1+(beat-.5)/4)*barWidth,r.top+14];
      },[bar,beat]);
      await page.mouse.click(...spot,{button:"right"});
      return page.locator("#restBeats");
    };
    const base = await load(), before = await heard();
    let rest = await menu(2,4);
    assert.equal(await rest.innerText(),"全部のパートを、4拍目から次の小節まで止める");
    await rest.hover();
    const mark = await page.evaluate(()=>(parseFloat($("rangeDrop").style.left)-trackWidth)/barWidth);
    assert(Math.abs(mark-1.75)<.01,"止まり始める所に線が出る");
    await rest.click();
    const a = 7, b = 8, after = await heard();
    assert.deepEqual(after.filter(n=>n[1]<b && n[2]>a),[],"4拍目には何も鳴らない");
    // 手前で切れた音と、次の小節から鳴り直す音のほかは、繰り返した先も含めて変わらない。
    assert.deepEqual(after.filter(n=>n[0]===0),[[0,0,7,60],[0,8,16,60],[0,16,32,60]]);
    assert.deepEqual(after.filter(n=>n[0]>0),before.filter(n=>n[0]>0 && (n[2]<=a || n[1]>=b)));
    assert.equal(await page.evaluate(()=>model.plan.end),await page.evaluate(s=>parse(s).plan.end,base));
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>src),base,"一度で戻る");
    // 1拍目を押せば、その小節。パートを絞ってあれば、そのパートだけ。
    assert.equal(await (await menu(3,1)).innerText(),"全部のパートを、この小節だけ止める");
    await page.keyboard.press("Escape");
    await page.evaluate(()=>repeatSelection.choose(3,4,1));
    rest = await menu(3,3);
    assert.equal(await rest.innerText(),"Lineを、3拍目から次の小節まで止める");
    await rest.click();
    const one = await heard();
    assert.deepEqual(one.filter(n=>n[0]!==1),before.filter(n=>n[0]!==1));
    assert.deepEqual(one.filter(n=>n[0]===1),before.filter(n=>n[0]===1 && (n[2]<=10 || n[1]>=12)));
    // 音のない所では、何も変えずに知らせる。
    const now = await page.evaluate(()=>src);
    await (await menu(3,3)).click();
    assert.equal(await page.evaluate(()=>src),now);
    assert.match(await page.innerText("#status"),/止める音がありません/);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

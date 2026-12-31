if (require("./app.cjs").standalone(module)) return;
// 小節を選んでからパート名を押すと、そのパートだけを写す、消す、移す、上げる。ほかのパートは変わらない。
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(8000);
    await page.goto(require("./app.cjs").url);
    const base=await page.evaluate(()=>{
      const track=(name,vel)=>trackText(name).replace("bars 4","bars 8\n"+
        Array.from({length:8},(_,i)=>"    at "+i+"/1 C4:1/4(vel="+(vel+i)+")").join("\n"));
      update(["tempo 120","meter 4/4",track("Lead",10),track("Bass",30).replace("Piano","Bass"),
        track("Kit",50).replace("Piano","Drums")].join("\n"));
      select(0,0);
      return src;
    });
    const score=()=>page.evaluate(()=>src);
    // パートごとに、[小節, 強さ] を並べる。
    const bars=()=>page.evaluate(()=>model.tracks.map((_,i)=>model.plan.notes.filter(n=>n.track===i)
      .map(n=>[model.grid.number(n.start),n.vel]).sort((a,b)=>a[0]-b[0])));
    const line=(vel,skip=[])=>Array.from({length:8},(_,i)=>[i+1,vel+i]).filter(([bar])=>!skip.includes(bar));
    const point=bar=>page.evaluate(bar=>{
      const r=$("arr").querySelector(".ruler").getBoundingClientRect(), t=$("timeline").getBoundingClientRect();
      return [t.left+trackWidth+(bar-1)*barWidth-$("timeline").scrollLeft,r.top+12];
    },bar);
    const choose=async(first,last)=>{
      await page.evaluate(()=>$("timeline").scrollLeft=0);
      const [a,y]=await point(first+.1), [b]=await point(last+.9);
      await page.mouse.move(a,y); await page.mouse.down(); await page.mouse.move(b,y,{steps:4}); await page.mouse.up();
    };
    const name=i=>page.locator("#arr .lane").nth(i).locator(".row b");
    const undo=async()=>{ await page.keyboard.press("ControlOrMeta+z"); assert.equal(await score(),base); };
    const said=text=>page.waitForFunction(text=>$("callout")?.textContent.includes(text) || $("status").textContent.includes(text),text);

    await choose(3,4);
    await name(1).click();
    // 色はベースの段だけ。押した後も小節は選ばれたまま。
    const shape=await page.evaluate(()=>{
      const band=$("barRange").getBoundingClientRect(), lane=$("arr").querySelectorAll(".lane")[1].getBoundingClientRect();
      return [Math.abs(band.top-lane.top)<=1,Math.abs(band.height-lane.height)<=1,ti,repeatSelection.range().slice()];
    });
    assert.deepEqual(shape,[true,true,1,[3,5]]);
    assert.equal(await page.innerText("#deleteRange"),"消す");
    for (const id of ["nameBars","spaceBars"]) assert(await page.locator("#"+id).isHidden());
    await page.keyboard.press("Delete");
    assert.deepEqual(await bars(),[line(10),line(30,[3,4]),line(50)]);
    await said("を消しました");
    // 消した後も、下のマス目は同じ小節を開いたまま。続けてそこへ打ち直せる。
    const open=()=>page.evaluate(()=>[ti,model.grid.number(p.start),model.grid.number(p.stop),repeatSelection.range().slice()]);
    assert.deepEqual(await open(),[1,3,5,[3,5]]);
    const cleared=await score();
    await page.keyboard.press("Delete");
    assert.equal(await score(),cleared);
    // 空になった小節で、後ろの音を消してしまわない。
    assert(await page.locator("#repeatRange").isHidden());
    await page.keyboard.press("ControlOrMeta+d");
    await said("このパートの音がありません");
    assert.equal(await score(),cleared);
    // 音のない所へ写す時は、複製と書く。
    await choose(1,2); await name(1).click();
    assert.equal(await page.innerText("#repeatRange"),"この2小節を複製");
    await page.click("#repeatRange");
    await said("3〜4小節へ写しました");
    for (let i=0;i<2;i++) await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await score(),base);
    // 端の小節を消した時も同じ。
    await choose(7,8); await name(1).click(); await page.click("#deleteRange");
    assert.deepEqual(await open(),[1,7,9,[7,9]]);
    assert.equal(await page.evaluate(()=>tr.places.length),2);
    await undo();

    // 写す。前の音は入れ替わり、曲の長さは変わらない。
    await choose(1,2); await name(1).click();
    assert.equal(await page.innerText("#repeatRange"),"3〜4小節を置き換える");
    await page.click("#repeatRange");
    await said("1〜2小節で、3〜4小節を置き換えました");
    assert.deepEqual(await bars(),[line(10),[[1,30],[2,31],[3,30],[4,31],...line(30).slice(4)],line(50)]);
    assert.equal(await page.evaluate(()=>model.grid.number(model.plan.end)),9);
    // 続けて押すと、その後ろへ続く。
    await page.click("#repeatRange");
    assert.deepEqual((await bars())[1],[[1,30],[2,31],[3,30],[4,31],[5,30],[6,31],[7,36],[8,37]]);
    await page.keyboard.press("ControlOrMeta+z"); await undo();

    // コピーして、離れた小節へ貼る。
    await choose(7,8); await name(2).click();
    await page.keyboard.press("ControlOrMeta+c");
    await page.mouse.click(...await point(1.1));
    await page.keyboard.press("ControlOrMeta+v");
    assert.deepEqual(await bars(),[line(10),line(30),[[1,56],[2,57],...line(50).slice(2)]]);
    // コピーした後に元を消しても、コピーした時の音が入る。
    await choose(7,8); await name(2).click(); await page.keyboard.press("Delete");
    await page.mouse.click(...await point(3.1));
    await page.keyboard.press("ControlOrMeta+v");
    assert.deepEqual((await bars())[2],[[1,56],[2,57],[3,56],[4,57],[5,54],[6,55]]);
    for (let i=0;i<2;i++) await page.keyboard.press("ControlOrMeta+z");
    await undo();

    // 移す。元の小節は空く。
    await choose(1,2); await name(0).click();
    {
      const [a,y]=await point(1.5), [b]=await point(5.05);
      await page.mouse.move(a,await page.evaluate(()=>{const r=$("rangeHandle").getBoundingClientRect();return r.top+r.height/2}));
      void y;
      await page.mouse.down(); await page.mouse.move(b,y,{steps:6}); await page.mouse.up();
    }
    assert.deepEqual(await bars(),[[[3,12],[4,13],[5,10],[6,11],[7,16],[8,17]],line(30),line(50)]);
    await undo();

    // 頼む範囲にも、絞ったパートの名前が出る。
    await choose(3,4); await name(1).click();
    await page.evaluate(()=>{ workspace("Arrange"); $("engine").selectedIndex=1; $("engine").onchange?.(); });
    assert.match(await page.locator("#requestSelection").textContent(),/^Bassの3〜4小節だけ/);
    await name(1).click();
    assert.match(await page.locator("#requestSelection").textContent(),/^3〜4小節だけ/);
    // 強さはそのパートだけ。もう一度名前を押すと、全部のパートに戻る。
    await choose(1,2); await name(1).click(); await page.click("#louder");
    assert.deepEqual([(await bars())[0],(await bars())[2]],[line(10),line(50)]);
    assert((await bars())[1][0][1]>30);
    assert.equal(await page.evaluate(()=>repeatSelection.range().part),1);
    await undo();
    await choose(3,3); await name(1).click(); await name(1).click();
    assert.equal(await page.innerText("#deleteRange"),"消して詰める");
    await page.keyboard.press("Delete");
    assert((await bars()).every(notes=>notes.length===7 && notes.at(-1)[0]===7));
    await undo();
    // 選んだ小節の前に、同じ数だけ空ける。
    await choose(1,2); await page.click("#spaceBars");
    assert.deepEqual((await bars())[0],line(10).map(([bar,vel])=>[bar+2,vel]));
    assert.deepEqual(await page.evaluate(()=>repeatSelection.range().slice()),[1,3]);
    await undo();
    // ほかのパートがフリーズ中でも、選んだパートの小節は消せて、写せる。フリーズしたパートは一字も変わらない。
    const kept=await page.evaluate(()=>{
      const key="1".repeat(32), at=model.tracks[2].end, lines=src.split("\n");
      lines.splice(at,0,"  vst demo.vst3 "+"2".repeat(32)+" "+key,"  region "+[key,1,0,44100*16].join(" "));
      const text=lines.join("\n"), song=parse(text), block=s=>{ const m=parse(s), t=m.tracks[2]; return m.lines.slice(t.row,t.end+1).join("\n"); };
      const played=s=>parse(s).plan.notes.filter(n=>n.track===1).map(n=>song.grid.number(n.start));
      let own="";
      try { partBars(text,2,"clear",3,4); } catch(e) { own=e.message; }
      return ["clear","copy","move"].map(op=>{ const done=partBars(text,1,op,3,4,op==="clear" ? 3 : 7).source; return [played(done),block(done)===block(text)]; }).concat(own);
    });
    assert.deepEqual(kept,[[[1,2,4,5,6,7,8],true],[[1,2,3,4,5,6,7,8],true],[[1,2,4,5,6,7,8],true],"トラックのフリーズを解除してください"]);
    // 選んでいない時は、これまで通りパートを選ぶだけ。
    await page.keyboard.press("Escape"); await name(2).click();
    assert.deepEqual(await page.evaluate(()=>[ti,repeatSelection.range()]),[2,null]);
    assert.deepEqual(errors,[]);
    console.log("part-bars OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

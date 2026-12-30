if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    await page.goto(require("./app.cjs").url);
    await page.waitForFunction(()=>typeof model!=="undefined" && model);
    const spot=(lane,bar)=>page.evaluate(([lane,bar])=>{
      const r=$("arr").querySelectorAll(".lane")[lane].getBoundingClientRect();
      return [r.left+trackWidth+(model.grid.at(bar)/model.bar+.5)*barWidth,r.top+r.height/2];
    },[lane,bar]);
    const places=lane=>page.evaluate(lane=>model.tracks[lane].places.map(q=>[model.grid.number(q.start),model.grid.number(q.stop)]),lane);
    const at=async(lane,bar)=>page.mouse.dblclick(...await spot(lane,bar));
    // 名前を付けた範囲の終わりまで作り、弾いた音がそこへ入る。
    await page.evaluate(()=>update(barNameChange(src,{first:5,count:2,name:"サビ",action:"bars_name"})));
    const base=await page.evaluate(()=>src);
    await at(0,5);
    assert.deepEqual(await places(0),[[1,5],[5,7]]);
    assert.deepEqual(await page.evaluate(()=>[ti,pi]),[0,1]);
    await page.keyboard.press("KeyA");
    await page.waitForFunction(()=>model.plan.notes.length===1);
    assert.equal(await page.evaluate(()=>model.plan.notes[0].start),4*3840);
    // 既にある所では何も変えない。離れた小節からは4小節。
    const filled=await page.evaluate(()=>src);
    await at(0,2);
    assert.equal(await page.evaluate(()=>src),filled);
    await at(0,8);
    assert.deepEqual((await places(0)).at(-1),[8,12]);
    // 間の1小節だけなら、次のクリップの手前まで。
    await at(0,7);
    assert.deepEqual((await places(0)).at(-1),[7,8]);
    for(let i=0;i<4;i++) await page.keyboard.press("Control+z");
    assert.equal(await page.evaluate(()=>src),base);
    // 右クリックからも、選んでいないパートへ作れる。
    await page.click("#newtrack");
    await page.waitForFunction(()=>model.tracks.length===2);
    await page.mouse.click(...await spot(0,6),{button:"right"});
    // マウスで開いただけのメニューでは、Spaceは項目を実行せず、閉じて再生する。矢印で選べば実行する。
    const unmade=await page.evaluate(()=>src);
    const playsFromMenu=async()=>{
      await page.keyboard.press("Space"); await page.waitForFunction(()=>playing);
      assert.equal(await page.locator("#clipMenu,.menu:popover-open").count(),0);
      await page.keyboard.press("Space"); await page.waitForFunction(()=>!playing);
      assert.equal(await page.evaluate(()=>src),unmade);
    };
    await playsFromMenu();
    for(const id of ["songMenuButton","viewMenuButton"]) {
      await page.click("#"+id);
      await page.waitForFunction(()=>document.activeElement.closest(".menu"));
      await playsFromMenu();
    }
    await page.focus("#songMenuButton"); await page.keyboard.press("Enter");
    await page.waitForFunction(()=>document.activeElement.closest(".menu"));
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("Escape");
    await page.mouse.click(...await spot(0,6),{button:"right"});
    await page.locator("#clipMenu button",{hasText:"ここにクリップを作る"}).click();
    assert.deepEqual((await places(0)).at(-1),[6,7]);
    assert.equal(await page.evaluate(()=>ti),0);
    // 途中で拍子が変わっても、小節の頭から小節の終わりまで。
    await page.evaluate(()=>update(blank.replace("meter 4/4","meter 4/4\nmeter_at 19200 3/4")));
    await at(0,5);
    assert.deepEqual((await places(0)).at(-1),[5,9]);
    // 途中の小節で作っているときに足したトラックは、同じ所から始まる。
    await page.click("#newtrack");
    assert.deepEqual(await places(1),[[5,9]]);
    // 足すと楽器の一覧も開き、押して選んだ後は、続けて弾いた音が全部入る。ほかの所を押すと閉じる。
    await page.locator(".soundRow button:last-child").nth(3).click();
    await page.waitForFunction(()=>tr.voice!==voices.indexOf("Grand Piano") && !$("soundUndo").matches(":enabled"));
    const count=await page.evaluate(()=>model.plan.notes.length);
    for (const key of "asd") { await page.keyboard.press(key); await page.waitForTimeout(60); }
    await page.waitForFunction(n=>model.plan.notes.length===n+3,count);
    await page.locator(".lane .row").first().click({position:{x:50,y:12}});
    assert(await page.isHidden("#soundPicker"));
    // 名前はトラックの頭で書き換える。空白や同じ名前でも付けられ、消すと楽器の名前に戻る。
    const labels=()=>page.evaluate(()=>model.tracks.map(t=>trackLabel(t)));
    const instrument=/^ピアノ/;
    for (const [i,name] of [[0,'サビ "A"'],[1,'サビ "A"'],[1,"低い音"],[0,"低い音"],[0,""]]) {
      await page.locator(".lane .row").nth(i).dblclick({position:{x:50,y:12}});
      await page.keyboard.type(name || "x");
      if (!name) await page.keyboard.press("Backspace");
      await page.keyboard.press("Enter");
      name ? assert.equal((await labels())[i],name) : assert.match((await labels())[i],instrument);
    }
    await page.locator(".lane .row").first().click({button:"right",position:{x:50,y:12}});
    await page.getByRole("menuitem",{name:"複製",exact:true}).click();
    assert.equal(await page.evaluate(()=>model.tracks.length),3);
    // 名前を付けた区間の頭で足したトラックは、区間の終わりまで弾ける長さになる。
    await page.evaluate(()=>{ if (!update(blank+"\narrangement {\n  section A 4bars\n  section B 8bars\n}\n"+trackText("Top").replace("at bar 1 ","at bar 5 "))) throw Error("sections"); select(1,0); });
    await page.click("#newtrack");
    assert.deepEqual(await places(2),[[5,13]]);
    // 同じ小節を繰り返した後に足したトラックは、繰り返しの初めから。違う音の所からは広げない。
    const verse=(name,pitch,at)=>`  clip ${name} {\n    bars 4\n    at 0/1 ${pitch}:1/4\n    at 1/1 E4:1/4\n  }\n  at bar ${at} use ${name}\n`;
    const three="tempo 120\nmeter 4/4\ntrack Lead {\n  instrument \"Piano\"\n  mix 80 0 0 0\n"+verse("a","C4",1)+verse("b","C4",5)+verse("c","G4",9)+"}";
    for (const [at,place] of [[1,[1,9]],[2,[9,13]]]) {
      await page.evaluate(([three,at])=>{ if (!update(three)) throw Error("verses"); select(0,at); },[three,at]);
      await page.click("#newtrack");
      assert.deepEqual(await places(1),[place]);
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

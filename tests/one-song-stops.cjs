// 一曲を通して作る時に、手が止まっていた所を通す。
if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"),assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const p=await browser.newPage({viewport:{width:1366,height:768}}),errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    await p.goto(require("./app.cjs").url);
    await p.waitForFunction(()=>typeof model!=="undefined" && model);
    // 自作の四小節の旋律。
    await p.evaluate(()=>{
      const notes=[64,62,60,62,64,64,64,67,69,67,64,62,60,62,64,60];
      if (!update(blank.replace("bars 4","bars 4"+notes.map((n,i)=>"\n    at "+i+"/4 "+label(n)+":3/16").join("")))) throw Error($("status").textContent);
      select(0,0);
    });

    // 曲を聴き終えて止めた後に開いても、旋律の頭の小節から打てる。打ったコードは見えたまま、曲の並びにも名前が出る。
    await p.evaluate(()=>seek(model.grid.at(4)+480,false));
    await p.click("#play");
    await p.waitForFunction(()=>playing);
    await p.waitForTimeout(300);
    await p.keyboard.press("Space");
    await p.waitForFunction(()=>!playing);
    await p.click("#chordButton");
    await p.fill("#chordType","C Am F G");
    await p.press("#chordType","Enter");
    await p.waitForFunction(()=>model.tracks.length===2);
    const names=()=>p.evaluate(()=>[...document.querySelectorAll(".clipChord")].map(e=>e.textContent));
    assert.deepEqual(await names(),["C","Am","F","G"]);
    assert.deepEqual(await p.evaluate(()=>[1,2,3,4].map(n=>model.plan.notes.some(x=>x.track===1 && x.start===model.grid.at(n)))),[true,true,true,true]);
    assert(await p.evaluate(()=>{
      const r=$("timeline").getBoundingClientRect();
      return [...document.querySelectorAll(".clipChord")].every(e=>{
        const b=e.getBoundingClientRect();
        return b.width>0 && b.left>=r.left && b.right<=r.right && b.top>=r.top && b.bottom<=r.bottom;
      });
    }));
    // そのまま続きを打てる。下の音まで打った時だけ、下の音も名前に出る。
    await p.fill("#chordType","Dm C/E");
    await p.press("#chordType","Enter");
    await p.waitForFunction(()=>model.plan.notes.some(n=>n.track===1 && n.start===model.grid.at(6)));
    assert.deepEqual(await names(),["C","Am","F","G","Dm","C/E"]);
    await p.keyboard.press("Escape");
    // 欄を閉じて旋律の空いた小節を選ぶと、その小節のコードがマス目に目印で出る。
    if (await p.isVisible("#chordPanel")) await p.click("#chordButton");
    await p.evaluate(()=>{ select(0,0); repeatSelection.choose(5,7,0); });
    await p.waitForFunction(()=>$("otherNotes").children.length>=3 && [...$("otherNotes").children].some(e=>e.style.left==="54px"),null,{timeout:5000});
    await p.keyboard.press("Escape");
    await p.evaluate(()=>document.activeElement?.blur());
    await p.keyboard.press("Control+z");
    assert.deepEqual(await names(),["C","Am","F","G"]);

    // 音のない小節を選んでも、そのまま弾き始められる。
    const range=(first,last,part)=>p.evaluate(([a,b,c])=>repeatSelection.choose(a,b,c),[first,last,part]);
    const spot=()=>p.locator("#retakeBars").evaluate(e=>[e.getBoundingClientRect().left,e.getBoundingClientRect().top]);
    const near=(a,b)=>a.every((n,i)=>Math.abs(n-b[i])<3);
    await p.evaluate(()=>select(0,0));
    const before=await p.evaluate(()=>src);
    await range(5,7,0);
    assert.deepEqual(await p.locator("#barActions > :visible").evaluateAll(all=>all.map(e=>e.id)),["retakeBars"]);
    assert.equal(await p.textContent("#retakeBars"),"ここに弾く");
    let place=await spot();
    await p.click("#retakeBars");
    await p.waitForFunction(()=>playing);
    assert(near(place,await spot()),"終えるボタンが動いた");
    assert.equal(await p.locator("#barActions > :visible").count(),1);
    // 何も弾かずにやめたら、空のクリップを残さない。
    await p.click("#retakeBars");
    await p.waitForFunction(()=>!Retake.active() && !playing);
    assert.equal(await p.evaluate(()=>src),before);
    await p.waitForFunction(()=>repeatSelection.range()?.join()==="5,7");
    await p.click("#retakeBars");
    await p.waitForFunction(()=>tick>=model.grid.at(5)+240);
    await p.keyboard.down("a");
    await p.waitForTimeout(200);
    await p.keyboard.up("a");
    await p.waitForTimeout(100);
    assert(near(place,await spot()),"弾いた後に終えるボタンが動いた");
    await p.click("#retakeBars");
    await p.waitForFunction(()=>!Retake.active());
    const added=await p.evaluate(()=>model.plan.notes.filter(n=>n.track===0 && n.start>=model.grid.at(5)).length);
    assert.equal(added,1);
    assert(near(place,await spot()),"もう一度弾くボタンが動いた");
    assert.equal(await p.textContent("#retakeBars"),"弾き直す");
    // 弾いている間に横へ送った後で、ほかのパートの同じ小節を選んだら、ボタンは選んだ小節の下に出る。
    const below=()=>p.evaluate(()=>Math.abs($("retakeBars").getBoundingClientRect().left-$("barRange").getBoundingClientRect().left));
    await p.click("#retakeBars");
    await p.waitForFunction(()=>playing);
    await p.evaluate(()=>{ $("timeline").scrollLeft=3*barWidth; });
    await p.waitForTimeout(100);
    await p.click("#retakeBars");
    await p.waitForFunction(()=>!Retake.active() && !playing);
    await p.evaluate(()=>select(1,0,true));
    await range(5,7,1);
    assert(await below()<6,"ボタンが選んだ小節から離れた");
    await p.evaluate(()=>{ $("timeline").scrollLeft=0; select(0,0,true); });
    // 一度の「元に戻す」で、弾く前へ戻る。
    await p.keyboard.press("Control+z");
    assert.equal(await p.evaluate(()=>src),before);

    // 空いた小節を選んだら、マス目もその小節になる。一つ置けばその小節に入り、前の小節の音は変わらない。
    await p.evaluate(()=>{ select(0,0); $("roll").scrollLeft=200; });
    await range(5,11,0);
    const roll=()=>p.evaluate(()=>[$("grid").querySelector(".ruler span").textContent,$("grid").querySelectorAll(".note").length,$("roll").scrollLeft]);
    assert.deepEqual(await roll(),["5",0,0]);
    assert(await p.isHidden("#bar"));
    const cell=async(bar,button="left")=>{
      const [x,y]=await p.evaluate(bar=>{
        const g=$("grid").getBoundingClientRect(), r=$("roll").getBoundingClientRect(), row=Math.ceil(($("roll").scrollTop+80)/rowHeight);
        return [g.left+54+bar*model.bar*zoom/960+5,g.top+25+row*rowHeight+rowHeight/2];
      },bar);
      await p.mouse.click(x,y,{button});
    };
    await cell(1);
    await p.waitForFunction(old=>src!==old,before);
    assert.deepEqual(await p.evaluate(()=>model.plan.notes.filter(n=>n.track===0 && n.start>=model.grid.at(5)).map(n=>model.grid.number(n.start))),[6]);
    assert.equal(await p.evaluate(()=>p.stop),await p.evaluate(()=>model.grid.at(11)));
    await p.keyboard.press("Control+z");
    assert.equal(await p.evaluate(()=>src),before);
    // 囲んだだけ、右ボタンだけでは何も残らない。
    await range(5,7,0);
    await cell(0,"right");
    assert.equal(await p.evaluate(()=>src),before);
    const box=await p.locator("#roll").boundingBox();
    await p.mouse.move(box.x+90,box.y+60);
    await p.mouse.down();
    await p.mouse.move(box.x+200,box.y+120,{steps:4});
    await p.mouse.up();
    await p.waitForTimeout(50);
    assert.equal(await p.evaluate(()=>src),before);
    assert.deepEqual((await roll()).slice(0,2),["5",0]);
    // コードの欄を開いたままでも、選んだ空の小節を見せ、打ったコードはそこへ入る。
    await p.click("#chordButton");
    assert.deepEqual((await roll()).slice(0,2),["5",0]);
    await p.evaluate(()=>{ select(1,0); repeatSelection.choose(8,10,1); });
    assert.deepEqual((await roll()).slice(0,2),["8",0]);
    await p.fill("#chordType","Dm G");
    await p.press("#chordType","Enter");
    await p.waitForFunction(old=>src!==old,before);
    assert.deepEqual(await p.evaluate(()=>[...new Set(model.plan.notes.filter(n=>n.track===1 && n.start>=model.grid.at(5)).map(n=>model.grid.number(n.start)))]),[8,9]);
    await p.evaluate(()=>document.activeElement?.blur());
    await p.keyboard.press("Control+z");
    assert.equal(await p.evaluate(()=>src),before);
    // 二小節ずつ複製して並べた所へ長い進行を打っても、打った所の頭が見えている。
    const parted=await p.evaluate(()=>{
      const clip=trackText("Chords_x").replace("bars 4","bars 2");
      update(src+"\n"+clip.replace(/(  at bar )1 (.*)/,(_,a,b)=>[1,3,5,7].map(n=>a+n+" "+b).join("\n")));
      select(model.tracks.length-1,0); seek(0);
      return src;
    });
    await p.fill("#chordType","Dm G Am F C G Am F");
    await p.press("#chordType","Enter");
    await p.waitForFunction(old=>src!==old,parted);
    assert.deepEqual([(await roll())[0],(await roll())[2]],["1",0]);
    assert(await p.evaluate(()=>[...$("grid").querySelectorAll(".note")].some(e=>{
      const a=e.getBoundingClientRect(), b=$("roll").getBoundingClientRect();
      return a.right>b.left+54 && a.left<b.right && a.bottom>b.top+25 && a.top<b.bottom;
    })));
    // 名前の付いたクリップでは、名前とコードが重ならない。
    assert(await p.evaluate(()=>[...document.querySelectorAll(".clip:not([data-clip-name='']) .clipChord")]
      .every(e=>e.getBoundingClientRect().top>=e.parentElement.getBoundingClientRect().top+15)));
    assert(await p.locator(".clip:not([data-clip-name='']) .clipChord").count()>0);
    await p.evaluate(()=>document.activeElement?.blur());
    await p.keyboard.press("Control+z");
    assert.equal(await p.evaluate(()=>src),parted);
    await p.keyboard.press("Control+z");
    assert.equal(await p.evaluate(()=>src),before);
    if (await p.isVisible("#chordPanel")) await p.click("#chordButton");
    // ベースが途中で通るだけの音は、コードの名前に付かない。頭から鳴っていれば付く。
    for (const [low,name] of [[["at 0/4 D2:3/4","at 3/4 G1:1/4"],"C"],[["at 0/4 G1:4/4"],"C/G"]]) {
      await p.evaluate(low=>{
        const chord=["G3","C4","E4"].map(n=>"at 0/4 "+n+":4/4"), part=(n,notes)=>trackText(n).replace("bars 4","bars 4"+notes.map(x=>"\n    "+x).join(""));
        update(src+"\n"+part("Chords_x",chord)+"\n"+part("Low_x",low));
      },low);
      assert.equal(await p.evaluate(()=>document.querySelectorAll("#arr .lane")[model.tracks.length-2].querySelector(".clipChord")?.textContent),name);
      await p.keyboard.press("Control+z");
      assert.equal(await p.evaluate(()=>src),before);
    }
    await p.evaluate(()=>{ select(0,0); repeatSelection.choose(5,7,0); });
    // 選択を外せば、前に見ていたクリップへ戻る。
    await p.keyboard.press("Escape");
    assert.deepEqual((await roll()).slice(0,2),["1",16]);

    // 選んだパートの小節だけを、音符と同じキーで1オクターブ動かす。
    const pitches=()=>p.evaluate(()=>model.plan.notes.map(n=>[n.track,n.start,n.pitch]).sort((a,b)=>a[0]-b[0] || a[1]-b[1] || a[2]-b[2]));
    const old=await pitches(), from=await p.evaluate(()=>model.grid.at(3));
    await range(3,5,0);
    await p.keyboard.press("Shift+ArrowUp");
    assert.deepEqual(await pitches(),old.map(([t,s,n])=>[t,s,t===0 && s>=from ? n+12 : n]));
    await p.keyboard.press("ArrowDown");
    assert.deepEqual(await pitches(),old.map(([t,s,n])=>[t,s,t===0 && s>=from ? n+11 : n]));
    await p.keyboard.press("Control+z");
    await p.keyboard.press("Control+z");
    assert.deepEqual(await pitches(),old);

    // 曲の全部の小節を選んでも、ボタンは端で切れない。
    await range(1,5);
    await p.waitForTimeout(100);
    assert(await p.evaluate(()=>{
      const edge=$("timeline").getBoundingClientRect().right;
      return [...$("barActions").children].every(e=>!e.offsetWidth || e.getBoundingClientRect().right<=edge+1);
    }));

    // 楽器の一覧を開いたままでも、「AI編集」「参考」へ一度で移れる。
    for (const [tab,open] of [["#tabReference",()=>document.body.classList.contains("railReference")],
      ["#control",()=>!document.body.classList.contains("railReference")]]) {
      await p.click("#openSoundList");
      await p.waitForSelector("#soundQuery");
      await p.click(tab);
      assert(await p.isHidden("#soundPicker"),tab);
      assert(await p.evaluate(open),tab);
    }
    assert.deepEqual(errors,[]);
    console.log("one song stops OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1)});

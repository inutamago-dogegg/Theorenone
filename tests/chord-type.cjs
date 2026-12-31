const assert = require("node:assert/strict");
const app = require("./app.cjs");
const {press} = require("./menu.cjs");

async function screen() {
  if (app.standalone(module)) return;
  const browser = await require("playwright").chromium.launch({channel:"msedge"});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}});
    await page.goto(app.url);
    await page.evaluate(()=>{
      if (!update(blank)) throw Error("blank");
      select(0,0);
    });
    const state = ()=>page.evaluate(()=>[src,past.length]);
    const before = await state();
    await press(page,"chordButton");
    async function start() {
      await page.evaluate(()=>{ $("roll").scrollLeft=0; });
      await page.locator('#chordStrip button[data-at="0"]').click();
    }
    await start();
    const input = page.locator("#chordType");
    async function enter(text) {
      await input.fill(text);
      await input.press("Enter");
    }
    const names = (count,width=3840)=>page.evaluate(([count,width])=>
      ChordModel.names(model,Array.from({length:count},(_,i)=>({ti,a:i*width,b:(i+1)*width})))
        .map(name=>name.split("/")[0]),[count,width]);
    await enter("C C F C C G7 C C");
    // 一つの和音の刻みを変えたら、後ろの和音にも同じ刻みを付けられる。手で直した小節はそのまま残す。
    const typedSong = await page.evaluate(()=>{
      const n=gridNotes.find(n=>n.start>=11520);
      const next=src.split("\n"); next[n.row]=next[n.row].replace(/:\d+\/3840/,":1000/3840");
      if (!update(next.join("\n"))) throw Error("edit");
      return src;
    });
    const hits = ()=>page.evaluate(()=>Array.from({length:8},(_,i)=>new Set(model.plan.notes
      .filter(n=>n.start>=i*3840 && n.start<(i+1)*3840).map(n=>n.start)).size));
    await start();
    assert(await page.isHidden("#chordTapRest"));
    await page.click('#chordFoot [data-rhythm="eighth"]');
    assert.deepEqual(await hits(),[8,1,1,1,1,1,1,1]);
    await page.click("#chordTapRest");
    assert.deepEqual(await hits(),[8,8,8,1,8,8,8,8]);
    assert(await page.isHidden("#chordTapRest"));
    for (let i=0;i<2;i++) await page.click("#undo");
    assert.equal(await page.evaluate(()=>src),typedSong);
    await page.click("#undo");
    await page.click("#undo");
    assert.deepEqual(await state(),before);
    await start();
    await enter("C C F C C G7 C C");
    assert.deepEqual(await names(8),["C","C","F","C","C","G7","C","C"]);
    assert.equal((await state())[1],before[1]+1);
    assert.equal(await input.inputValue(),"");
    assert(await input.evaluate(el=>el===document.activeElement));
    assert.equal(await page.locator('#chordStrip [aria-pressed="true"]').getAttribute("data-at"),"30720");
    // 4小節のクリップを越えても一つにつながり、選び直さずに頭から叩ける。
    assert.deepEqual(await page.evaluate(()=>tr.places.map(q=>[q.start,q.stop])),[[0,30720]]);
    await page.click("#chordTap");
    await page.waitForFunction(()=>playing);
    assert.equal(await page.locator('#chordStrip [aria-pressed="true"]').getAttribute("data-at"),"0");
    await page.click("#chordTap");
    await page.waitForFunction(()=>!playing);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await state(),before);

    // 前のクリップから離れた空の小節に打っても、一つのクリップになる。
    await start();
    await page.evaluate(()=>repeatSelection.choose(9,13));
    await enter("Am F C G");
    assert.deepEqual(await page.evaluate(()=>tr.places.map(q=>[q.start,q.stop])),[[0,15360],[30720,46080]]);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await state(),before);

    await start();
    await enter("Ｃ　Ｆ、Hm｜Ｇ７");
    assert.deepEqual(await state(),before);
    assert.equal(await input.inputValue(),"Ｃ　Ｆ、Hm｜Ｇ７");
    assert.equal(await input.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),"Hm");
    await enter("C F | G7");
    assert.deepEqual(await names(4,1920),["C","F","G7","G7"]);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await state(),before);

    await start();
    await page.click("#chordMore summary");
    assert.deepEqual(await state(),before);
    assert.equal(await page.inputValue("#chordRoot"),"0");
    assert.equal(await page.inputValue("#chordKind"),"");
    await press(page,"chordAccept");
    assert.deepEqual(await names(1),["C"]);

    // 複製したサビの和音を打ち替えても、刻み、長さ、強さは残る。ベースは一度で同じ和音へ移り、どちらも一度ずつ戻る。
    await page.evaluate(()=>{
      const track=(name,voice,notes)=>trackText(name,voice).replace("bars 4","bars 4\n"+notes.map(([at,pitch,len,vel])=>
        "    at "+at+"/3840 "+pitch+":"+len+"/3840(vel="+vel+")").join("\n"));
      const bars=[0,3840,7680,11520];
      const text=["tempo 120","meter 4/4",
        track("Keys","Piano",bars.flatMap(b=>[[480,400,90],[1920,700,60],[2880,240,110]].flatMap(([at,len,vel])=>
          ["C4","E4","G4"].map(p=>[b+at,p,len,vel])))),
        track("Bass","Finger Bass",bars.flatMap(b=>[[b,"C2",900,100],[b+1440,"E2",400,60],[b+1920,"G2",900,90]])),
        track("Kit","Drums",bars.map(b=>[b,"C2",240,100]))].join("\n");
      if (!update(text)) throw Error("song");
      select(0,0);
    });
    const music=()=>page.evaluate(()=>[0,1,2].map(t=>model.plan.notes.filter(n=>n.track===t)
      .map(n=>[n.start,n.len,n.vel,n.pitch]).sort((a,b)=>a[0]-b[0] || a[3]-b[3])));
    const shape=list=>[...new Set(list.map(n=>n.slice(0,3).join()))];
    const bar=(list,i)=>list.filter(n=>n[0]>=i*3840 && n[0]<(i+1)*3840);
    const old=await music(), first=await state();
    assert(await page.isHidden("#followBass"));
    await page.locator('#chordStrip button[data-at="3840"]').click();
    await enter("F Am7");
    const swapped=await music(), typed=await state();
    assert.deepEqual(await names(4),["C","F","Am7","C"]);
    assert.deepEqual(shape(swapped[0]),shape(old[0]));
    assert.deepEqual([0,3].map(i=>bar(swapped[0],i)),[0,3].map(i=>bar(old[0],i)));
    assert.deepEqual(swapped.slice(1),old.slice(1));
    // 替えた所は、続きを選んでいても頭から見える。
    // 和音の並びは描き直すたびにボタンが入れ替わるので、一度に測る。
    const [from,roll]=await page.evaluate(()=>[document.querySelector('#chordStrip button[data-at="3840"]'),$("roll")]
      .map(el=>el?.getBoundingClientRect().toJSON()));
    assert(from?.width && from.x>=roll.x && from.x+20<roll.x+roll.width);
    assert.match(await page.textContent("#followBass"),/Bass/);
    // 続きを選んで打っても、先に替えた小節のベースも一緒に合わせる。
    await enter("G");
    await page.click("#followBass");
    const moved=await music();
    assert.deepEqual([0,1,2,3].map(i=>bar(moved[1],i).map(n=>n[3])),[[36,40,43],[41,45,48],[33,36,40],[31,35,38]]);
    assert.deepEqual(shape(moved[1]),shape(old[1]));
    assert.deepEqual(moved[2],old[2]);
    assert(await page.isHidden("#followBass"));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+z");
    assert.deepEqual((await music())[1],old[1]);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await state(),typed);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await state(),first);
    // 一音ずつ鳴らす和音も、同じ順で新しい和音の音へ移る。重ねると選べば、前の音は残る。
    await page.evaluate(()=>{ select(1,0); $("roll").scrollLeft=0; });
    await page.locator('#chordStrip button[data-at="0"]').click();
    await page.selectOption("#chordMode","add");
    await enter("F");
    const kept=(await music())[1].map(String);
    for (const n of bar(old[1],0)) assert(kept.includes(String(n)));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+z");
    await page.evaluate(()=>{ select(1,0); $("roll").scrollLeft=0; });
    await page.locator('#chordStrip button[data-at="0"]').click();
    await enter("F");
    assert.deepEqual(bar((await music())[1],0),[[0,900,100,41],[1440,400,60,45],[1920,900,90,48]]);
    // 参考曲から入れたベース(G Em C D)に自分の和音を打つと、刻みのまま自分の和音へ移せる。
    const groove=async(heads,chords)=>{
      await page.keyboard.press("Escape");
      await page.evaluate(heads=>{
        if (!update(["tempo 120","meter 4/4",trackText("Keys"),trackText("Low","Finger Bass").replace("bars 4","bars 4\n"+
          heads.flatMap(([root,third],i)=>["    at "+i+"/1 "+root+":1/8(vel=100)","    at "+(i*8+5)+"/8 "+third+":1/8(vel=70)"]).join("\n"))].join("\n"))) throw Error("song");
        select(0,0); $("roll").scrollLeft=0; $("roll").scrollTop=$("roll").scrollHeight;
      },heads);
      await page.locator('#chordStrip button[data-at="0"]').click();
      await enter(chords);
    };
    const heads=[["G2","B2"],["E2","G2"],["C2","E2"],["D2","F#2"]];
    await groove(heads,"C | Am | F | G");
    const raw=(await music())[1];
    // 低い音を開いていても、打った和音がマス目に見える。
    assert(await page.evaluate(()=>{
      const roll=$("roll").getBoundingClientRect(), keys=54;
      return [...document.querySelectorAll("#grid .note:not(.ghost),#roll .note:not(.ghost)")].some(el=>{
        const r=el.getBoundingClientRect();
        return r.top>=roll.top+25 && r.bottom<=roll.bottom && r.right>roll.left+keys && r.left<roll.right;
      });
    }));
    assert.match(await page.textContent("#followBass"),/Lowも合わせる/);
    await page.click("#followBass");
    const fitted=(await music())[1];
    assert.deepEqual(shape(fitted),shape(raw));
    assert.deepEqual(fitted.map(n=>n[3]%12),[0,4,9,0,5,9,7,11]);
    await page.keyboard.press("Escape"); await page.keyboard.press("Control+z");
    assert.deepEqual((await music())[1],raw);
    // もともと合っているベースと、一か所だけ第三音から入るベースには出ない。
    await groove(heads,"G | Em | C | D");
    assert(await page.isHidden("#followBass"));
    await groove([["B2","D3"],...heads.slice(1)],"G | Em | C | D");
    assert(await page.isHidden("#followBass"));
    // 後ろの空いた小節へ打つと、そのクリップが下に出て、ベースも打った小節へ入る。前の小節は変えない。
    await page.evaluate(()=>{
      const four=name=>"  clip "+name+" {\n    bars 1\n    at 0/1 C4:1/1\n    at 0/1 E4:1/1\n    at 0/1 G4:1/1\n  }\n";
      if (!update("tempo 120\nmeter 4/4\ntrack Pad {\n  instrument \"Piano\"\n  mix 80 0 0 0\n"+four("a")+"  at bar 1 use a\n"+four("b")+"  at bar 2 use b\n}\n"+
        trackText("Low").replace("Piano","Finger Bass").replace("bars 4","bars 2\n    at 0/1 C2:2/1"))) throw Error($("status").innerText);
      select(0,0); seek(7680); repeatSelection.choose(3,5);
    });
    if (await page.isHidden("#chordPanel")) await press(page,"chordButton");
    await enter("F G");
    const low=()=>page.evaluate(()=>model.plan.notes.filter(n=>n.track===1).map(n=>[n.start,n.pitch]));
    assert(await page.evaluate(()=>p.start<=7680 && p.stop>=15360));
    await page.click("#bassButton");
    assert.match(await page.textContent("#bassBars"),/^3〜4小節.*ベースに入れる/);
    await page.evaluate(()=>repeatSelection.choose(3,5));
    await page.keyboard.press("Escape");
    assert.deepEqual(await page.evaluate(()=>[$("bassShortcut").matches(":popover-open"),repeatSelection.range()?.length]),[false,2]);
    await page.click("#bassButton");
    for (const id of ["drive","hold"]) await page.click('#bassShortcut [data-bass="'+id+'"]');
    assert.match(await page.textContent("#bassBars"),/^3〜4小節/);
    assert.deepEqual((await low()).filter(n=>n[0]<7680),[[0,36]]);
    assert((await low()).some(n=>n[0]===7680 && n[1]%12===5));

    // 前奏に空けた小節を選んでコードを打つと、そこへ入る。後ろの小節の音は変わらない。
    await page.keyboard.press("Escape");
    if (await page.isVisible("#chordPanel")) await press(page,"chordButton");
    await page.evaluate(()=>{
      if (!update("tempo 120\nmeter 4/4\ntrack Pad {\n  instrument \"Piano\"\n  mix 80 0 0 0\n  clip a {\n    bars 2\n    at 0/1 C3:1/1\n    at 0/1 E3:1/1\n    at 0/1 G3:1/1\n    at 1/1 C3:1/1\n    at 1/1 F3:1/1\n    at 1/1 A3:1/1\n  }\n  at bar 5 use a\n}\n")) throw Error($("status").innerText);
      select(0,0); seek(0); $("timeline").scrollLeft=0;
    });
    const drag=async(first,last)=>{
      const [x,y,w]=await page.evaluate(()=>{const r=$("arr").querySelector(".ruler").getBoundingClientRect();return [r.left+trackWidth,r.top+12,barWidth]});
      await page.mouse.move(x+w*(first-.9),y); await page.mouse.down();
      await page.mouse.move(x+w*(last-1.1),y,{steps:5}); await page.mouse.up();
    };
    const pad=()=>page.evaluate(()=>model.plan.notes.filter(n=>n.track===0).map(n=>[n.start/3840,n.pitch]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]));
    const alone=await page.evaluate(()=>src), later=await pad();
    await drag(1,3);
    await press(page,"chordButton");
    assert.deepEqual(await page.evaluate(()=>repeatSelection.range()?.slice()),[1,3]);
    // 使わずに閉じれば、何も残らない。
    await press(page,"chordButton");
    assert.equal(await page.evaluate(()=>src),alone);
    await drag(1,3);
    await press(page,"chordButton");
    await enter("Am F");
    let now=await pad();
    assert.deepEqual(now.filter(n=>n[0]>=4),later);
    assert.deepEqual([...new Set(now.filter(n=>n[0]<4).map(n=>n[0]))],[0,1]);
    // 欄を開いたまま別の小節を選んでも、選んだ所へ入る。
    await drag(3,4);
    await enter("G");
    now=await pad();
    assert.deepEqual(now.filter(n=>n[0]>=4),later);
    assert.deepEqual([...new Set(now.filter(n=>n[0]<4).map(n=>n[0]))],[0,1,2]);
    await page.evaluate(()=>document.activeElement.blur());
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>src),alone);
  } finally { await browser.close(); }
}
screen().catch(e=>{console.error(e);process.exitCode=1;});

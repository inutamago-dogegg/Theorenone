if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,
    args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    page.setDefaultTimeout(4000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const key=page.keyboard;
    const notes=()=>page.evaluate(()=>c.notes.map(n=>[n.start,n.pitch]));
    for(const width of [1366,980]) {
      await page.setViewportSize({width,height:800});
      // 窓の大きさを変えた知らせは次の描画で届く。人が見る形になってから測る。
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      const sizes=await page.evaluate(()=>{
        const keys=[...$("soundPads").children], r=i=>keys[i].getBoundingClientRect();
        return [keys.length,r(0).width,r(15).width,$("roll").clientHeight,
          ...[1,2,4,5,6,8,9,11,12,13].map((n,i)=>Math.abs(r(n).left-r(i+15).left-r(i+15).width/2))];
      });
      console.log(width,sizes.slice(0,4));
      // 高さが足りない時に、どの段が増えたかを残す。
      console.log(await page.evaluate(()=>[...document.querySelectorAll("header,footer,section,.tools,#rollDesk>*,#refLane,#aiRail,#timeline")]
        .filter(e=>e.offsetParent).map(e=>(e.id||e.className)+" "+e.offsetHeight).join(", ")));
      assert(sizes[0]===25 && sizes[1]>=22 && sizes[2]>=14 && sizes.slice(4).every(x=>x<1));
      if (process.env.THEORENONE_SHOTS==="1")
        await page.screenshot({path:"docs/images/play-and-extend/keys-"+width+".png"});
    }
    // 音のないうちにベースを選ぶと、鍵盤と同じ低い所がマス目に出る。戻すと元の高さ。
    const shows=name=>page.evaluate(name=>{
      const key=[...document.querySelectorAll("#grid .key")].find(k=>k.textContent===name).getBoundingClientRect();
      const roll=$("roll").getBoundingClientRect();
      return key.top>=roll.top+25 && key.bottom<=roll.bottom;
    },name);
    assert(await shows("C4"));
    await page.click("#openSoundList");
    await page.locator("#soundPicker button",{hasText:"シンセのベース"}).last().click();
    await page.waitForFunction(()=>voices[tr.voice]==="Bass");
    assert(await shows("C2") && await shows("E2"));
    await page.locator("#soundPicker button",{hasText:"閉じる"}).click();
    assert(await shows("C2"));
    await page.click("#undo");
    assert(await shows("C4"));
    // マウスで押したボタンや欄に続くSpaceは再生。Tabで選んだボタンでは、そのボタンを押す。
    const playing=()=>page.evaluate(()=>playing);
    const beat=()=>page.getAttribute("#metronome","aria-pressed");
    const off=await beat();
    await page.click("#metronome");
    const on=await beat();
    assert.notEqual(on,off);
    await key.press("Space");
    await page.waitForFunction(()=>playing);
    assert.equal(await beat(),on);
    await key.press("Space");
    await page.waitForFunction(()=>!playing);
    await page.click("#home");
    await page.click("#metronome");
    await page.click("#stop");
    await page.locator("#feel").focus();
    await key.press("Tab");
    await page.locator("#metronome").focus();
    await key.press("Space");
    assert.equal(await beat(),on);
    assert(!await playing());
    await key.press("Space");
    assert.equal(await beat(),off);
    // 楽器の一覧や設定の窓を閉じた直後のSpaceも再生。開いたボタンをもう一度押さない。
    for (const [open,panel] of [["#openSoundList","#soundPicker"],["#appearance","#themeSettings"]]) {
      await require("./menu.cjs").press(page,open.slice(1));
      await page.locator(panel+" button:visible",{hasText:/閉じる|キャンセル/}).first().click();
      await key.press("Space");
      await page.waitForFunction(()=>playing);
      await key.press("Space");
      await page.waitForFunction(()=>!playing);
    }
    // Shift と一緒に弾いた音だけ強く入る。
    await page.evaluate(()=>window.beforeAccent=src);
    for (const k of ["a","Shift+A","a"]) await key.press(k);
    const levels=await page.evaluate(()=>c.notes.slice().sort((a,b)=>a.start-b.start).map(n=>n.vel));
    assert(levels.length===3 && levels[1]>levels[0] && levels[2]===levels[0],levels.join());
    await page.evaluate(()=>{update(beforeAccent);});
    await page.click("#home");
    await page.click("#tempo");
    await page.fill("#tempo","120");
    await key.press("Enter");
    await page.waitForFunction(()=>document.activeElement===document.body);
    await page.focus("#rest");
    await key.press("Space");
    await key.press("Enter");
    assert(await page.evaluate(()=>!playing && parseFloat($("stepHead").style.left)===54+2*zoom));
    await key.press("Backspace");
    await key.press("Backspace");
    await key.down("a");
    await key.down("a");
    await key.down("w");
    await key.up("a");
    await key.up("w");
    assert.deepEqual(await notes(),[[0,60],[0,61]]);
    await page.evaluate(()=>{
      for(const type of ["keydown","keyup"]) document.activeElement.dispatchEvent(
        new KeyboardEvent(type,{code:"KeyD",key:"Process",isComposing:true,bubbles:true}));
    });
    assert.deepEqual((await notes()).at(-1),[960,64]);
    await page.focus("#prompt");
    await key.press("s");
    assert.equal((await notes()).length,3);
    await page.focus("#rest");
    await key.press("z");
    await key.down("a");
    await key.press("x");
    await key.up("a");
    assert.equal((await notes()).at(-1)[1],48);
    assert(await page.evaluate(()=>!liveKeys.size));
    await key.press("x");
    await page.evaluate(()=>{update(src+"\n"+trackText("Low").replace("Piano","Bass"));select(1,0);});
    assert.equal(await page.getAttribute("#soundPads button","data-pitch"),"36");
    await page.evaluate(()=>select(0,0));
    assert.equal(await page.getAttribute("#soundPads button","data-pitch"),"72");
    await key.down("s");
    await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
    assert(await page.evaluate(()=>!liveKeys.size));
    await key.up("s");
    await key.down("d");
    await page.click("#explore");
    await page.waitForFunction(()=>!liveKeys.size);
    await key.up("d");
    await page.click("#closeTrial");
    await page.evaluate(()=>select(1,0));
    await require("./sound-steps.cjs").choose(page,"Drums");
    await page.focus("#rest");
    await key.press("s");
    assert.equal((await notes())[0][1],38);
    await page.click("#play");
    await page.waitForFunction(()=>playing && tick>0).catch(async e=>{
      console.error(await page.evaluate(()=>JSON.stringify([playing,tick,anchor,ctx?.state,ctx?.currentTime,ctx?.baseLatency,ctx?.outputLatency,
        document.querySelector("footer").innerText])));
      throw e;
    });
    await key.down("a");
    await page.waitForTimeout(120);
    await key.up("a");
    await page.click("#stop");
    assert(await page.evaluate(()=>c.notes.some(n=>n.pitch===36 && n.len>1 && n.len<960)));

    // グリッドや音の長さをマウスで選んだ直後も、そのまま弾ける。値は変わらない。
    for (const id of ["snap","noteLength"]) {
      const box=await page.locator("#"+id).boundingBox();
      await page.evaluate(id=>document.getElementById(id).addEventListener("mousedown",e=>e.preventDefault(),{once:true}),id);
      await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
      await page.locator("#"+id).focus();
      const was=await page.inputValue("#"+id);
      await key.down("d");
      await page.waitForFunction(()=>liveKeys.size);
      await key.up("d");
      assert.equal(await page.inputValue("#"+id),was);
      await key.press("Control+z");
    }

    // つまみは、矢印キーを続けて押せて、そのまま再生と取り消しもできる。
    await page.locator("#workspace [data-view=Mix]").click();
    for (const at of [0,1]) {
      const slider=()=>page.locator("#rack .strip input[type=range]").nth(at);
      await slider().focus();
      const first=+await slider().inputValue();
      for (let i=1;i<=3;i++) {
        await key.press("ArrowLeft");
        await page.waitForFunction(([n,v])=>document.activeElement===document.querySelectorAll("#rack .strip input[type=range]")[n] &&
          +document.activeElement.value===v,[at,first-i]);
      }
      // 遅いパソコンで描き直しが遅れても、焦点は戻る。
      await page.waitForTimeout(300);
      await page.evaluate(()=>mixView());
      await page.waitForFunction(n=>document.activeElement===document.querySelectorAll("#rack .strip input[type=range]")[n],at);
      await key.press("Space");
      await page.waitForFunction(()=>playing);
      await key.press("Space");
      await page.waitForFunction(()=>!playing);
      await key.press("Control+z");
      assert.equal(+await slider().inputValue(),first-2);
    }
    // 並びに収まらない数でも、ミキサーで押したパートが選ばれて、並びでも見える。
    await page.evaluate(()=>{for(let i=0;i<8;i++)document.getElementById("newtrack").click()});
    for (const at of [0,8]) {
      await page.locator("#rack .strip").nth(at).locator("b").click();
      assert.equal(await page.evaluate(()=>ti),at);
      assert(await page.evaluate(()=>{const row=document.querySelector(".row.active").getBoundingClientRect(),list=document.querySelector("#timeline").getBoundingClientRect();return row.top>=list.top&&row.bottom<=list.bottom+1}));
    }
    // 混ぜている間も、つまみから手を離さずに今の音を弾いて確かめられる。曲には入らない。
    for (const view of ["#workspace [data-view=Mix]","#effectsTab"]) {
      await page.locator(view).click();
      await page.locator("#rack input[type=range]:visible, #liveEffects input[type=range]:visible").first().focus();
      const before=await page.evaluate(()=>src);
      await key.down("d");
      await page.waitForFunction(()=>[...liveKeys.values()].some(k=>k.node));
      await key.up("d");
      assert.equal(await page.evaluate(()=>src),before);
      assert.equal(await page.evaluate(()=>liveKeys.size),0);
    }
    // 音のあるパートを開くと、鍵盤はその音を弾ける高さから始まる。弾いている間や、自分で変えた後は動かない。
    const first=()=>page.evaluate(()=>+$("soundPads").querySelector("button").dataset.pitch);
    await page.evaluate(()=>{
      setSong(blank,"高さ");
      pasteNotes([43,47,52].map((pitch,i)=>({pitch,vel:100,start:i*480,len:240})),0,0);
      const low=src;
      setSong(blank,"別"); setSong(low,"低い曲");
    });
    assert.equal(await first(),36);
    await page.evaluate(()=>pasteNotes([96,97,98,99].map((pitch,i)=>({pitch,vel:100,start:i*480+1920,len:240})),1920,0));
    assert.equal(await first(),36);
    await page.click("#workspace [data-view=Arrange]");
    // 旋律が1オクターブを越えても、右のキーで続けて弾ける。
    await page.evaluate(()=>{setSong(blank,"広い旋律");});
    for (const k of ["KeyK","KeyO","KeyL","KeyP","Semicolon","Quote"]) await key.press(k);
    assert.deepEqual((await notes()).map(n=>n[1]),[72,73,74,75,76,77]);
    // 拍に合わせて押すと速さが決まる。入るのは押し終えてからで、一度で戻る。
    {
      const before=await page.evaluate(()=>src);
      await page.evaluate(async()=>{
        let now=1000;
        const real=performance.now.bind(performance);
        performance.now=()=>now;
        for (let i=0;i<5;i++) { $("tapSong").click(); now+=750; }
        performance.now=real;
      });
      assert.equal(await page.inputValue("#tempo"),"80");
      assert.equal(await page.evaluate(()=>src),before);
      await page.waitForFunction(()=>model.displayBpm===80);
      await key.press("ControlOrMeta+z");
      assert.equal(await page.evaluate(()=>src),before);
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

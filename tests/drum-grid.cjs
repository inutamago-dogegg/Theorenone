if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,
    args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    const p=await browser.newPage({viewport:{width:1366,height:800}});
    p.setDefaultTimeout(5000);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    await p.goto(require("./app.cjs").url);
    const point=async(pitch,col)=>p.evaluate(([pitch,col])=>{
      const r=$("grid").getBoundingClientRect();
      return [r.left+54+(col+.5)*step()*zoom/960,r.top+25+(pitchRow(pitch)+.5)*rowHeight];
    },[pitch,col]);
    const tap=async(...args)=>p.mouse.click(...await point(...args));
    const strength=async v=>{ await p.fill("#vel",String(v)); await p.press("#vel","Enter"); };
    const notes=()=>p.evaluate(()=>c.notes.map(n=>[n.start,n.pitch,n.len,n.vel]));
    await p.evaluate(()=>{
      update(blank.replace("Piano","Drums").replace("bars 4","bars 4\n    at 1/1 C2:1/4(vel=70)\n    at 2/1 D#5:1/4"));
      select(0,0);
    });
    assert.deepEqual(await p.locator(".pitch .key").allTextContents(),["D#5 75","ライド","クラッシュ","オープンハット","タム","ハット","手拍子","スネア","キック"]);
    assert(!await p.isVisible("#steps"));
    await tap(36,0);
    assert.deepEqual((await notes()).at(-1),[0,36,240,88]);
    await strength(116);
    assert.equal((await notes()).filter(n=>n[3]===116).length,1);
    await strength(50);
    assert.equal(await p.inputValue("#vel"),"50");
    await tap(36,0);
    assert.equal((await notes()).length,2);
    await p.keyboard.press("ControlOrMeta+z");
    await p.mouse.move(...await point(42,0));
    await p.mouse.down();
    await p.mouse.move(...await point(42,4));
    await p.mouse.up();
    assert.equal((await notes()).length,8);
    await p.keyboard.press("ControlOrMeta+z");
    assert.equal((await notes()).length,3);
    await p.click("#extendDrums");
    assert.deepEqual((await notes()).filter(n=>n[1]===36).map(n=>n[3]),[70,50,50,50]);
    await p.keyboard.press("ControlOrMeta+z");
    assert.equal((await notes()).length,3);
    await p.click("#extendDrums");
    await p.evaluate(()=>$("roll").scrollLeft=850);
    await tap(36,48);
    assert.deepEqual((await notes()).filter(n=>n[1]===36).map(n=>n[0]),[3840,0,7680]);
    // 二小節目から叩いた刻みは、その小節を元にして前の小節へも入る。
    await p.evaluate(()=>{
      update(blank.replace("Piano","Drums"));
      select(0,0);
      const hit=(pitch,start)=>({pitch,start,len:240,vel:88});
      drumEdit([],[hit(36,1920),hit(38,3840),hit(42,5760)]);
      clearNoteSelection();
      draw();
    });
    assert.match(await p.innerText("#extendDrums"),/^1小節目の/);
    await p.evaluate(()=>{ selected=noteKey(gridNotes.find(n=>n.start===3840)); draw(); });
    assert.match(await p.innerText("#extendDrums"),/^2小節目の/);
    await p.click("#extendDrums");
    assert.deepEqual((await notes()).map(n=>n[0]+"/"+n[1]).sort(),
      ["0/38","11520/38","13440/42","1920/36","1920/42","3840/38","5760/42","7680/38","9600/42"].sort());
    assert.match(await p.innerText("#extendDrums"),/^2小節目の/);
    // 何音か選んでいれば、その音だけがほかの小節に入り、今ある音は残る。
    await p.keyboard.press("ControlOrMeta+z");
    await p.evaluate(()=>{ noteGroup.clear(); for (const n of gridNotes.filter(n=>n.start>=3840)) noteGroup.add(noteKey(n)); selected=[...noteGroup].at(-1); draw(); });
    await p.evaluate(()=>{ drumEdit([],[{pitch:46,start:4800,len:240,vel:88}],selectedNotes()); });
    await p.click("#extendDrums");
    assert.deepEqual((await notes()).map(n=>n[0]+"/"+n[1]).sort(),
      ["0/38","11520/38","13440/42","1920/36","1920/42","3840/38","4800/46","5760/42","7680/38","9600/42"].sort());
    await p.keyboard.press("ControlOrMeta+z");
    await p.keyboard.press("ControlOrMeta+z");
    await p.evaluate(()=>{ clearNoteSelection(); selected=noteKey(gridNotes.find(n=>n.start===3840)); draw(); });
    await p.click("#extendDrums");
    // 行の名前をShiftで押すと、その行を全部選べる。強さを続けて変えても選んだまま。
    await p.locator(".pitch .key").filter({hasText:/^スネア$/}).click({modifiers:["Shift"]});
    assert.deepEqual(await p.evaluate(()=>selectedNotes().map(n=>n.pitch)),[38,38,38,38]);
    const kick=p.locator(".pitch .key").filter({hasText:/^キック$/});
    await kick.click({modifiers:["Shift"]});
    assert.equal(await p.evaluate(()=>selectedNotes().length),5);
    await kick.click({modifiers:["Shift"]});
    assert.deepEqual(await p.evaluate(()=>selectedNotes().map(n=>n.pitch)),[38,38,38,38]);
    await strength(50);
    await strength(116);
    assert.deepEqual((await notes()).filter(n=>n[1]===38).map(n=>n[3]),[116,116,116,116]);
    assert.equal((await notes()).filter(n=>n[3]===88).length,(await notes()).length-4);
    await p.keyboard.press("Delete");
    assert.equal((await notes()).filter(n=>n[1]===38).length,0);
    for(let i=0;i<4;i++) await p.keyboard.press("ControlOrMeta+z");
    assert.equal((await notes()).length,3);
    await p.evaluate(()=>{
      update(blank.replace("Piano","Drums").replace("bars 4","bars 1"));
      select(0,0);
      $("loop").click();
      $("play").click();
    });
    await p.waitForFunction(()=>anchor!=null && tick>0);
    await p.evaluate(()=>{window.ticket=generation;window.bus=playbackBus});
    for(const count of [1,0]){
      await tap(38,1);
      assert.equal((await notes()).length,count);
      await p.waitForFunction(()=>nodes.some(n=>n.loopPlan===model.plan));
      assert(await p.evaluate(()=>playing && generation===ticket && playbackBus===bus));
    }
    await p.evaluate(()=>{
      stop();
      $("loop").click();
      const kit=name=>trackText(name).replace("Piano","Drums");
      update("tempo 120\nmeter 4/4\n"+kit("Kit").replace("at bar 1 use part1","at bar 1 use part1\n  at bar 5 use part1")+"\n"+kit("Other").replace("bars 4","bars 4\n    D2:1/4"));
      select(0,0);
    });
    await p.selectOption("#snap","1/8");
    await tap(36,0);
    await tap(38,2);
    await strength(116);
    await tap(42,1);
    await strength(50);
    assert.match(await p.innerText("#extendDrums"),/連動コピー/);
    await p.click("#extendDrums");
    assert.equal(await p.evaluate(()=>tr.places[1].clip.notes.length),12);
    await p.click("#rowMinus");
    await p.click("#minus");
    // The faint notes are painted with the next screen frame.
    await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert(await p.evaluate(()=>{
      const note=$("noteLayer").firstChild;
      return note.offsetWidth===step()*zoom/960 && note.offsetTop===25+pitchRow(36)*rowHeight &&
        $("otherNotes").firstChild.offsetTop===25+pitchRow(38)*rowHeight+Math.floor(rowHeight/5);
    }));
    for(const width of [1366,980]){
      await p.setViewportSize({width,height:800});
      if (process.env.THEORENONE_SHOTS==="1")
        await p.screenshot({path:"docs/images/play-and-extend/drums-"+width+".png"});
    }
    await p.focus("#rest");
    await p.keyboard.press("a");
    await p.locator('#soundPads [data-pitch="38"]').click();
    await p.evaluate(()=>$("listening").playIn(57,95,true)?.());
    assert.deepEqual((await notes()).slice(-3).map(n=>n[1]),[36,38,57]);
    assert(await p.evaluate(()=>[...$("noteLayer").children].every((el,i)=>el.offsetTop===25+pitchRow(c.notes[i].pitch)*rowHeight)));


    assert.deepEqual(errors,[]);
    console.log("drum-grid OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

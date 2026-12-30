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
    const pad=i=>p.locator("#soundPads button").nth(i).click();
    const notes=()=>p.evaluate(()=>c.notes.map(n=>[n.start,n.pitch,n.len]));
    const position=()=>p.evaluate(()=>Math.round((parseFloat($("stepHead").style.left)-54)*960/zoom));
    assert(await p.isChecked("#playIn"));
    assert(await p.isVisible("#stepHead"));
    assert.equal(await p.locator(".inputSwitch.on").count(),1);
    await p.selectOption("#noteLength","480");
    await p.evaluate(()=>{ $("roll").scrollTop=0; });
    await pad(0);
    const visibleTop=await p.evaluate(()=>{
      const roll=$("roll"), note=$("noteLayer").firstChild.getBoundingClientRect();
      const bounds=roll.getBoundingClientRect();
      return note.top>=bounds.top+25 && note.bottom<=bounds.top+roll.clientHeight ? roll.scrollTop : -1;
    });
    assert(visibleTop>0);
    await pad(1);
    assert.equal(await p.evaluate(()=>$("roll").scrollTop),visibleTop);
    assert.deepEqual(await notes(),[[0,60,480],[480,62,480]]);
    assert.equal(await position(),960);
    await p.click("#rest");
    await p.keyboard.press("Backspace");
    assert.equal(await position(),960);
    assert.equal((await notes()).length,2);
    await p.click("#rest");
    await pad(2);
    assert.equal((await notes()).at(-1)[0],1440);
    await p.keyboard.press("Backspace");
    assert.equal(await position(),1440);
    await p.keyboard.press("ControlOrMeta+z");
    assert.equal((await notes()).length,1);
    // 途中まで弾いて、鳴らして確かめて止めても、続きは弾いた後ろから。目盛りを押せばそこへ移る。
    await pad(1);
    await p.keyboard.press("Space");
    await p.waitForFunction(()=>playing && tick>120);
    await p.keyboard.press("Space");
    await p.waitForFunction(()=>!playing);
    assert.equal(await position(),960);
    await p.click("#stop");
    await pad(2);
    assert.deepEqual((await notes()).map(n=>n[0]),[0,480,960]);
    await p.click("#home");
    assert.equal(await position(),0);
    await p.keyboard.press("ControlOrMeta+z");
    await p.keyboard.press("ControlOrMeta+z");
    // 選ぶのをやめたら、数の知らせも残らない。
    await p.locator("#noteLayer .note").first().click({modifiers:["Shift"]});
    await p.waitForFunction(()=>/音を選択/.test($("status").textContent));
    await p.keyboard.press("Escape");
    await p.waitForFunction(()=>!/音を選択/.test($("status").textContent));
    await p.locator("#noteLayer .note").first().click();
    assert.equal(await position(),480);
    // 選んだ音符はBackspaceで消え、一度で戻る。
    await p.keyboard.press("Backspace");
    assert.equal((await notes()).length,0);
    await p.keyboard.press("ControlOrMeta+z");
    assert.equal((await notes()).length,1);
    // 何も選ばずに押しても、クリップは消えない。
    await p.keyboard.press("Escape");
    await p.keyboard.press("Backspace");
    assert.equal((await notes()).length,1);
    await p.locator("#grid .ruler").click({position:{x:134,y:10}});
    assert.equal(await position(),960);
    await p.fill("#prompt","abc");
    await p.press("#prompt","Backspace");
    assert.equal(await p.inputValue("#prompt"),"ab");
    assert.equal((await notes()).length,1);
    await p.locator("#grid").click({position:{x:54+480*(await p.evaluate(()=>zoom))/960+4,y:25+(127-67)*20+10}});
    assert.equal(await position(),960);
    await pad(0);
    assert.deepEqual((await notes()).slice(-2),[[480,67,480],[960,60,480]]);
    await p.keyboard.press("ControlOrMeta+z");
    await p.keyboard.press("ControlOrMeta+z");
    await p.uncheck("#playIn");
    await p.reload();
    assert(!await p.isChecked("#playIn"));
    await p.evaluate(()=>update(blank));
    await pad(2);
    assert.deepEqual(await notes(),[]);
    await p.check("#playIn");
    await p.evaluate(()=>{
      const input={id:"fake",name:"Test",state:"connected",open:async()=>{},close:async()=>{}};
      Object.defineProperty(navigator,"requestMIDIAccess",{value:async()=>({inputs:new Map([[input.id,input]])})});
      window.send=(pitch,vel=90)=>input.onmidimessage({data:[144,pitch,vel]});
    });
    await p.click("#console");
    await p.click("#showDevices");
    await p.click("#scanKeyboard");
    await p.selectOption("#keyboardInput","fake");
    await p.evaluate(()=>{ $("studio").close(); seek(0); rememberLength(480); send(60); send(64); send(60,0); });
    assert.equal(await position(),0);
    await p.evaluate(()=>send(64,0));
    assert.equal(await position(),480);
    assert.deepEqual(await notes(),[[0,60,480],[0,64,480]]);
    await p.locator("#noteLayer .note").first().click();
    await p.fill("#prompt","サビを直す");
    await p.evaluate(()=>{ $("prompt").setSelectionRange(2,2);send(70);send(70,0); });
    assert.equal((await notes()).length,3);
    assert.deepEqual(await p.evaluate(()=>[document.activeElement.id,$("prompt").value,$("prompt").selectionStart,$("prompt").selectionEnd]),["prompt","サビを直す",2,2]);
    await p.keyboard.press("a");
    assert.equal(await p.inputValue("#prompt"),"サビaを直す");
    assert.equal((await notes()).length,3);
    await p.evaluate(()=>$("undo").click());
    await p.evaluate(()=>seek(0));
    await pad(0);
    assert.equal((await notes()).length,3);
    await p.click("#explore");
    await p.evaluate(()=>{ send(70); send(70,0); });
    await p.click("#closeTrial");
    // 比較中は、変更前には入らず、変更案には弾き足せる。捨てれば元のまま。
    await p.evaluate(()=>{ $("compare").click(); $("a").click(); });
    await p.evaluate(()=>{ send(70); send(70,0); });
    assert.equal((await notes()).length,3);
    await p.evaluate(()=>$("b").click());
    await p.evaluate(()=>{ send(70); send(70,0); });
    assert.equal((await notes()).length,4);
    await p.evaluate(()=>$("cancel").click());
    await p.evaluate(()=>$("aiMore").open=true);
    await p.selectOption("#engine",{index:0});
    await p.fill("#prompt","音量を65");
    await p.click("#execute");
    await p.waitForFunction(()=>review!==null);
    await p.evaluate(()=>{send(70);send(70,0)});
    assert.equal((await notes()).length,4);
    await p.evaluate(()=>$("cancel").click());
    assert.equal((await notes()).length,3);
    await p.evaluate(()=>{
      update(blank.slice(0,-1)+"  at bar 5 use part1\n}");
      select(0,1);
      seek(4*model.bar+480);
      send(64);send(64,0);
      selected=noteKey(gridNotes[0]);draw();
      workspace("Mix");
    });
    const context=()=>p.evaluate(()=>[ti,pi,selected,[...noteGroup],tick]);
    const saved=await context();
    const strip=p.locator("#rack .strip").first();
    await strip.getByText("音源",{exact:true}).click();
    await p.evaluate(()=>$("studio").close());
    assert.deepEqual(await context(),saved);
    await p.evaluate(()=>{fxDestination=0;soundPage="2";});
    await strip.getByText("FX",{exact:true}).click();
    await p.click("#partInserts");
    assert(await p.isVisible("#fxTarget"));
    assert.equal(await p.locator("#insertList").count(),1);
    assert.equal(await p.inputValue("#fxTarget"),"-1");
    await p.keyboard.press("Escape");
    assert(await p.isVisible("#partInserts"));
    assert.deepEqual(await context(),saved);
    await p.evaluate(()=>{liveEffects.close();select(0,0);update(blank);seek(4*model.bar)});
    await pad(3);
    assert.equal(await p.evaluate(()=>c.bars),5);
    await p.keyboard.press("Backspace");
    assert.equal(await p.evaluate(()=>c.bars),4);
    for(const extra of ["  at bar 5 use part1","  clip next {\n    bars 1\n  }\n  at bar 5 use next"]) {
      await p.evaluate(extra=>{
        if(!update(blank.slice(0,-1)+extra+"\n}")) throw Error(extra);
        select(0,0);
        seek(4*model.bar);
      },extra);
      // 再生位置にあるクリップへ入る。前のクリップは延ばさない。
      await pad(4);
      assert.deepEqual(await p.evaluate(()=>[pi,c.bars,gridNotes.map(n=>n.start)]),[1,extra.includes("next") ? 1 : 4,[0]]);
      // 一音ずつ入れてきて次のクリップに届いたら、その中へ続く。連動コピーなら、前のクリップも変わるので理由を出して止まる。
      await p.keyboard.press("ControlOrMeta+z");
      await p.evaluate(()=>{ select(0,0); seek(4*model.bar-inputLength()); });
      await pad(4);
      const before=await notes();
      assert.equal(before.length,1);
      await pad(4);
      if(extra.includes("next")) {
        assert.deepEqual(await p.evaluate(()=>[pi,tr.places[0].clip.notes.length,c.notes.map(n=>n.start)]),[1,1,[0]]);
        continue;
      }
      assert.match(await p.innerText("#listenStatus"),/連動コピー/);
      assert.deepEqual(await notes(),before);
    }
    await p.evaluate(()=>{
      update(blank);seek(0);
      const sound=preview;
      window.heard=[];
      preview=(...args)=>{heard.push(args[0]);return sound(...args)};
    });
    await p.click("#play");
    // 曲に入る場所は、耳に届いていた所に一番近い目盛り。届くまでの遅れは機器や混み具合で変わるので、
    // 弾いた瞬間の遅れから求める。二つの目盛りの真ん中あたりは、わずかな差でどちらにもなるので避ける。
    await p.waitForFunction(()=>{
      if (!playing || anchor===null) return false;
      const time=ctx.currentTime-(ctx.baseLatency||0)-(ctx.outputLatency||0);
      if (time<=anchor) return false;
      const at=playbackBus.position(time)/step();
      if (Math.abs(at%1-.5)<.2) return false;
      window.pass=generation;
      window.expected=Math.round(at)*step();
      window.began=ctx.currentTime;
      send(65);
      return true;
    });
    await p.waitForTimeout(180);
    const held=await p.evaluate(()=>{const seconds=ctx.currentTime-began;send(65,0);return seconds});
    const [[start,pitch,len]]=await notes();
    assert.equal(start,await p.evaluate(()=>expected));
    assert.equal(pitch,65);
    assert(len>100 && Math.abs(len-held*1920)<50,String(len));
    await pad(1);
    assert.equal((await notes()).at(-1)[2],480);
    assert.deepEqual(await p.evaluate(()=>[playing,generation===pass,heard]),[true,true,[65,62]]);
    await p.keyboard.press("ControlOrMeta+z");
    assert.equal((await notes()).length,1);
    await p.keyboard.press("Backspace");
    assert.deepEqual(await notes(),[]);
    await p.evaluate(()=>stop());
    await p.evaluate(()=>{ seek(0); rememberLength(480); });
    await pad(0);
    await pad(1);
    await p.evaluate(()=>mix(tr,{gain:65}));
    assert.equal(await position(),960);
    await pad(2);
    assert.equal((await notes()).at(-1)[0],960);

    await p.evaluate(()=>{update(blank.replace("at bar 1","at bar 2"));seek(0)});
    await p.click("#play");
    await p.waitForFunction(()=>anchor!=null && tick>0);
    await pad(0);
    // クリップのない小節で弾いた音は、そこに新しいクリップを作って入れる。
    await p.waitForFunction(()=>gridNotes.length===1);
    assert.deepEqual(await p.evaluate(()=>[p.start,p.stop,tr.places.length,playing]),[0,3840,2,true]);
    await p.evaluate(()=>{
      stop();
      update(blank.replace("bars 4","bars 1"));
      seek(0);
      $("loop").click();
      const render=request;
      window.passes=[];
      request=(path,plan)=>{
        if(path.startsWith("audio/0/3840")) passes.push(plan.notes.map(n=>n.pitch));
        return render(path,plan);
      };
    });
    await p.click("#play");
    await p.waitForFunction(()=>anchor!=null && tick>0);
    await p.evaluate(()=>{window.loopTicket=generation;window.firstBus=playbackBus;});
    await pad(0);
    await p.waitForFunction(()=>passes.some(a=>a.includes(60)));
    // Change the score after the next head has already been scheduled.
    await p.waitForFunction(()=>nodes.some(n=>n.loopPlan===model.plan && n.meterData.when>ctx.currentTime));
    await p.evaluate(()=>{
      // 聴こえている位置は、音の時計から決まる。
      const bus=playbackBus, position=bus.position;
      bus.position=()=>p.stop-1; tick=p.stop-1;
      $("soundPads").children[1].click();
      bus.position=position;
    });
    assert.equal((await notes()).at(-1)[0],0);
    assert.equal(await p.evaluate(()=>c.bars),1);
    await p.waitForFunction(()=>passes.at(-1).includes(62));
    await p.keyboard.press("ControlOrMeta+z");
    await p.waitForFunction(()=>passes.at(-1).length===1 && passes.at(-1)[0]===60);
    await p.waitForFunction(()=>ctx.currentTime>=anchor+2 && tick<1920);
    await p.keyboard.press("Backspace");
    await p.waitForFunction(()=>passes.at(-1).length===0);
    assert(await p.evaluate(()=>playing && generation===loopTicket && playbackBus===firstBus));
    await p.waitForFunction(()=>tick>=p.stop-540 && tick<p.stop-360);
    await p.evaluate(()=>send(69));
    await p.waitForTimeout(320);
    await p.evaluate(()=>send(69,0));
    const [[at,key,duration]]=await notes();
    assert.equal(key,69);
    assert.equal(at+duration,3840);
    assert.equal(await p.evaluate(()=>c.bars),1);
    await p.evaluate(()=>{stop();$("loop").click()});
    // 止めて1音ずつ入れて、次のクリップに届いたら、その中へ続く。
    await p.evaluate(()=>{
      const clip=(name,at)=>"  clip "+name+" {\n    bars 1\n  }\n  at bar "+at+" use "+name+"\n";
      if(!update("tempo 120\nmeter 4/4\ntrack A {\n  instrument \"Piano\"\n  mix 80 0 0 0\n"+clip("a",1)+clip("b",2)+"}")) throw Error();
      select(0,0); seek(0);
      $("noteLength").value=[...$("noteLength").options].find(o=>o.text==="1/4").value;
      $("noteLength").dispatchEvent(new Event("change",{bubbles:true}));
      document.activeElement?.blur();
    });
    for (const key of ["a","s","d","f","g","h"]) await p.keyboard.press(key);
    assert.deepEqual(await p.evaluate(()=>[tr.places.map(q=>q.clip.notes.map(n=>n.start/960)),pi]),[[[0,1,2,3],[0,1]],1]);
    await p.setViewportSize({width:980,height:800});
    assert(await p.evaluate(()=>$("roll").clientHeight>0 && $("listening").scrollWidth===$("listening").clientWidth));
    assert.deepEqual(errors,[]);
    console.log("step entry, live MIDI, history and clip boundaries OK");
  } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});

if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,
    args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    page.setDefaultTimeout(15000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const pad=i=>page.locator("#soundPads button").nth(i).click();
    const button=page.locator("#alternate");
    const state=()=>page.evaluate(()=>[src,tick,loop,$("refVolume").value,$("refLoop").getAttribute("aria-pressed")]);
    const stopped=async()=>{
      assert.equal(await button.getAttribute("aria-pressed"),"false");
      assert.equal(await page.innerText("#turnStatus"),"");
      assert(await page.evaluate(()=>!alternate && !playing && !audition && !nodes.length));
    };
    const turn=async label=>{
      await page.waitForFunction(label=>$("turnStatus").textContent.includes(label) &&
        (alternate?.reference ? !!audition : !!playbackBus),label);
      assert((await button.innerText()).includes(label));
      assert(await page.isVisible("#turnStatus"));
    };
    await pad(0);
    await pad(2);
    await page.evaluate(()=>{
      if(!update(src.replace("bars 4","bars 1")+"\n"+trackText("Bass").replace("bars 4","bars 1")
        .replace("Piano","Bass")+"\n"+trackText("Later").replace("bar 1","bar 5"))) throw Error("score");
      select(1,0);
    });
    await pad(1);
    assert.equal(await page.evaluate(()=>model.plan.notes.length),3,await page.evaluate(()=>src));
    await page.evaluate(async()=>{
      const wav=await request("wav",model.plan);
      window.file=new File([wav],"sample.wav",{type:"audio/wav"});
      await $("refFile").openAudio(window.file);
      window.digest=async()=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await request("wav",model.plan))));
      window.before=await window.digest();
      window.passes=[];
      const send=request;
      request=(path,body,...args)=>{
        if(path.startsWith("audio/")) window.passes.push([path,body.notes.map(n=>n.pitch)]);
        return send(path,body,...args);
      };
      if (!loop) $("loop").click();
      seek(240);
    });
    // 範囲が無い間も同じ場所に出ていて、選ぶまで押せない。
    assert(await button.isVisible() && await button.isDisabled());
    // 自分の曲を触った後のSpaceでも、交互の再生は止まる。
    await page.evaluate(()=>$("refMoment").click());
    await button.click();
    await turn("参考曲");
    await page.evaluate(()=>document.activeElement.blur());
    await page.keyboard.press("Space");
    await stopped();
    await page.evaluate(()=>$("refBack").click());
    await page.evaluate(()=>$("refMoment").click());
    await button.waitFor();
    await page.evaluate(()=>$("stopRef").click());
    await page.selectOption("#refTone","low");
    const base=await state();
    await button.click();
    await turn("参考曲");
    await page.evaluate(()=>{
      if(!alternate.reference) throw Error("reference ended before input");
      $("soundPads").querySelectorAll("button")[3].click();
    });
    if (process.env.THEO_OUTPUT) await page.screenshot({path:require("node:path").join(process.env.THEO_OUTPUT,"alternate-1366.png")});
    assert.equal((await state())[0],base[0]);
    assert.deepEqual(await page.evaluate(()=>window.digest()),await page.evaluate(()=>window.before));
    await turn("自分の曲");
    await pad(4);
    const changed=await state();
    assert.notEqual(changed[0],base[0]);
    await page.evaluate(()=>{ window.releaseNote=$("listening").playIn(66,90,true); });
    await turn("参考曲");
    assert(await page.evaluate(()=>{window.releaseNote();return c.notes.some(n=>n.pitch===66);}));
    changed[0]=(await state())[0];
    await turn("自分の曲");
    const passes=await page.evaluate(()=>window.passes);
    assert(passes.at(-1)[1].length>passes[0][1].length,JSON.stringify(passes));
    await page.evaluate(()=>{select(2,0); if(!playing || playbackBus.end!==3840) throw Error("clip switched early");});
    await turn("参考曲");
    await turn("自分の曲");
    assert.equal(await page.evaluate(()=>playbackBus.position(0)),15360);
    await button.click();
    await stopped();
    assert.equal(await page.evaluate(()=>$("listening").inputPosition()),0);
    // 交互に聴いても、次の音が入る所は動かない。
    await page.evaluate(()=>$("listening").moveInput(960));
    await button.click();
    await turn("参考曲"); await turn("自分の曲"); await turn("参考曲");
    await button.click();
    await stopped();
    assert.equal(await page.evaluate(()=>$("listening").inputPosition()),960);
    await page.evaluate(()=>$("listening").moveInput(0));
    assert.deepEqual(await state(),[changed[0],...base.slice(1)]);
    assert.equal(await button.textContent(),"自分の曲の5〜8小節と交互に聴く");
    // 選んだ小節だけが自分の番に鳴る。参考曲の一か所を繰り返す間も、低い音へ絞る・戻す・広げる操作は欄に残る。
    await page.evaluate(()=>repeatSelection.choose(6,8,undefined,false));
    const wholeSong = async()=>{
      await page.click("#render");
      const whole = await page.evaluate(()=>$("barRow").hidden);
      await page.keyboard.press("Escape");
      return whole;
    };
    assert.equal(await wholeSong(),false,"選んだだけの小節は、その小節を書き出す");
    assert.equal(await button.textContent(),"自分の曲の6〜7小節と交互に聴く");
    await button.click();
    await turn("自分の曲");
    assert.deepEqual(await page.evaluate(()=>[playbackBus.position(0),playbackBus.end]),
      await page.evaluate(()=>[model.grid.at(6),model.grid.at(8)]));
    await button.click();
    await stopped();
    assert.equal(await wholeSong(),true,"聴き比べるために選んだ小節なら、曲全体を書き出す");
    await page.evaluate(()=>repeatSelection.clear());
    for (const width of [1366,980]) {
      await page.setViewportSize({width,height:800});
      for (const id of ["refTone","refBack","refMoment"]) await page.locator("#"+id).waitFor({timeout:3000});
    }
    await page.setViewportSize({width:980,height:800});
    await button.click();
    await turn("参考曲");
    await page.click("#play");
    await page.waitForFunction(()=>playing && !alternate && !audition);
    await page.evaluate(()=>stop());
    await stopped();
    await button.click();
    await turn("自分の曲");
    if (process.env.THEO_OUTPUT) await page.screenshot({path:require("node:path").join(process.env.THEO_OUTPUT,"alternate-980.png")});
    await page.click("#listen");
    assert(await page.evaluate(()=>!alternate && audition && !playing && !nodes.length));
    await page.evaluate(()=>$("stopRef").click());
    await stopped();
    await button.click();
    await page.evaluate(()=>$("refBack").click());
    await stopped();
    // 範囲が無い間も同じ場所に出ていて、選ぶまで押せない。
    assert(await button.isVisible() && await button.isDisabled());
    await page.evaluate(()=>$("refMoment").click());
    await button.click();
    await page.evaluate(()=>$("refFile").openAudio(window.file));
    await stopped();
    // 範囲が無い間も同じ場所に出ていて、選ぶまで押せない。
    assert(await button.isVisible() && await button.isDisabled());
    await page.evaluate(()=>$("refMoment").click());
    await button.click();
    await page.evaluate(()=>setSong(blank,"別の曲"));
    await stopped();
    // 再生で次の小節へ送られた時、そこの音が全部隠れていれば見える高さへ動く。一つ見えていれば動かさない。
    await page.evaluate(()=>{
      window.turnPage=async pitches=>{
        setSong(blank,"送る");
        for (const n of pitches) pasteNotes([{pitch:n[1],vel:100,start:n[0],len:480}],n[0],0);
        const roll=$("roll"); roll.scrollLeft=0; roll.scrollTop=0;
        const at=3840*2, before=roll.scrollTop;
        seek(at); start();
        await new Promise(r=>setTimeout(r,900));
        const row=pitchRow(pitches[0][1]);
        const seen=row*rowHeight>=roll.scrollTop && (row+1)*rowHeight<=roll.scrollTop+roll.clientHeight-25;
        const result={moved:roll.scrollTop!==before,left:roll.scrollLeft,seen};
        stop();
        return result;
      };
    });
    let paged=await page.evaluate(()=>window.turnPage([[7680,36]]));
    assert(paged.left>0 && paged.seen,JSON.stringify(paged));
    paged=await page.evaluate(()=>window.turnPage([[7680,36],[8160,126]]));
    assert(paged.left>0 && !paged.moved,JSON.stringify(paged));
    assert.deepEqual(errors,[]);
    console.log("alternate playback, edits, export and interruptions OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
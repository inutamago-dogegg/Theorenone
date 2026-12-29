if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,
    args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    page.setDefaultTimeout(8000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    // 旋律を選んで重ねる。返すのは、足された音の鳴る高さ。
    const harmony=async(name,key,melody,chords=[],shift=0)=>{
      await page.evaluate(([key,melody,chords,shift])=>{
        stop();
        setSong(blank,"ハモリ");
        if (chords.length) {
          pasteNotes(chords.flatMap(([at,...ps])=>ps.map(pitch=>({pitch,vel:90,start:at*960,len:960}))),chords[0][0]*960,0);
          $("newtrack").click();
        }
        if (key) update(src.replace(/^key .*$/m,"").replace(/^tempo/m,"key "+key+"\ntempo"));
        select(chords.length ? 1 : 0,0);
        pasteNotes(melody.map((pitch,i)=>({pitch,vel:100-i,start:i*960,len:480})),0,0);
        if (shift) {
          const lines=src.split("\n");
          lines[p.row]=p.implicit ? "  at bar 1 use "+p.name+" transpose="+shift+"\n"+lines[p.row] : lines[p.row]+" transpose="+shift;
          update(lines.join("\n"));
          select(ti,0);
          if (gridShift()!==shift) throw Error("移調した場面を作れません");
        }
        document.activeElement.blur();
      },[key,melody,chords,shift]);
      await page.keyboard.press("Control+a");
      const before=await page.evaluate(()=>[src,gridNotes.map(n=>n.pitch+"/"+n.start+"/"+n.vel+"/"+n.len)]);
      await page.getByRole("button",{name,exact:true}).click();
      const after=await page.evaluate(()=>({notes:gridNotes.map(n=>n.pitch+"/"+n.start+"/"+n.vel+"/"+n.len),
        picked:selectedNotes().sort((a,b)=>a.start-b.start).map(n=>[n.pitch+gridShift(),n.start/960,n.vel,n.len])}));
      for (const n of before[1]) assert(after.notes.includes(n),"元の音が残る "+n);
      assert.equal(after.notes.length,before[1].length+after.picked.length);
      after.picked.forEach(([,at,vel,len])=>assert.deepEqual([vel,len],[100-at,480]));
      await page.keyboard.press("Control+z");
      assert.equal(await page.evaluate(()=>src),before[0],"一度で戻る");
      await page.keyboard.press("Control+Shift+z");
      return after.picked.map(n=>n[0]);
    };
    // ドレミファソラシ。長3度と短3度が音階に合わせて変わる。
    assert.deepEqual(await harmony("3度上","C",[60,62,64,65,67,69,71]),[64,65,67,69,71,72,74]);
    assert.deepEqual(await harmony("3度下","C",[60,62,64,65,67,69,71]),[57,59,60,62,64,65,67]);
    // 調を書いていない曲でも、鳴っている音からト長調と分かる。
    assert.deepEqual(await harmony("3度上","",[67,69,71,72,74,76,78]),[71,72,74,76,78,79,81]);
    // イ短調で伴奏がミ・ソ#・シの所は、ソ#に合わせる。
    assert.deepEqual(await harmony("3度下","Am",[72,71],[[0,57,60,64],[1,52,56,59]]),[69,68]);
    // 重ねた音が選ばれたままなので、続けてその上にも重ねられる。逆へ押しても、今ある音とは二重にならない。
    await page.evaluate(()=>{ setSong(blank,"続けて"); pasteNotes([60,64].map((pitch,i)=>({pitch,vel:90,start:i*960,len:480})),0,0); document.activeElement.blur(); });
    await page.keyboard.press("Control+a");
    const up=page.getByRole("button",{name:"3度上",exact:true}), pitches=()=>page.evaluate(()=>gridNotes.map(n=>n.pitch).sort());
    await up.click(); await up.click();
    assert.deepEqual(await pitches(),[60,64,64,67,67,71]);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await pitches(),[60,64,64,67]);
    // 移調したクリップでも、鳴る高さで合わせる。
    assert.deepEqual(await harmony("3度上","D",[60,62,64],[],2),[66,67,69]);
    // 和音とドラムには出さない。
    await page.evaluate(()=>{ setSong(blank,"和音"); pasteNotes([60,64,67].map(pitch=>({pitch,vel:90,start:0,len:960})),0,0); document.activeElement.blur(); });
    await page.keyboard.press("Control+a");
    await page.locator("#hearNotes").waitFor();
    assert.equal(await page.getByRole("button",{name:"3度上",exact:true}).count(),0);
    assert.deepEqual(errors,[]);
    console.log("harmony OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

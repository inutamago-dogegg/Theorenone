if (require("./app.cjs").standalone(module)) return;
const assert = require("node:assert/strict");
const {chromium} = require("playwright");

(async () => {
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage();
    await page.goto(require("./app.cjs").url);
    await page.waitForSelector("#arr .lane");
    const read = () => page.evaluate(()=>src);
    const original = await read();
    async function drop(silent=false,seconds=8,inside=false) {
      await page.locator(inside?"#arr .lane":"body").first().evaluate((lane,{silent,seconds})=>{
        const count=seconds*44100, bytes=new ArrayBuffer(44+count*2), view=new DataView(bytes);
        function tag(offset,s) { for(let i=0;i<s.length;i++) view.setUint8(offset+i,s.charCodeAt(i)); }
        tag(0,"RIFF"); tag(8,"WAVEfmt "); tag(36,"data");
        for(const [i,v] of [[4,36+count*2],[16,16],[24,44100],[28,88200],[40,count*2]]) view.setUint32(i,v,true);
        for(const [i,v] of [[20,1],[22,1],[32,2],[34,16]]) view.setUint16(i,v,true);
        if(!silent) for(let i=0;i<count;i++) {
          const t=i/44100;
          if(t%0.5<.36) view.setInt16(44+2*i,16000*Math.sin(2*Math.PI*440*t),true);
        }
        const dataTransfer=new DataTransfer();
        dataTransfer.items.add(new File([bytes],"voice.wav",{type:"audio/wav"}));
        lane.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer,
          clientX:lane.getBoundingClientRect().left+trackWidth+4}));
      },{silent,seconds});
      await page.waitForSelector(inside?"#status button":"dialog.choices[open]");
    }
    await drop(false,8,true);
    assert.equal(await page.locator("dialog.choices[open]").count(),0);
    const placed=await read();
    await page.locator("#status button").press("Enter");
    await page.waitForFunction(()=>model.plan.notes.length===16 && model.plan.regions.length===1);
    assert.equal(await page.locator("#status button").count(),0);
    // 録音だけの曲は録音の速さになり、見出しは帯の高さまで届く。
    assert.ok(Math.abs(await page.evaluate(()=>model.plan.bpm)-120)<1);
    assert.equal(await page.evaluate(()=>model.tracks.at(-1).name),"Melody");
    assert.ok(await page.evaluate(()=>{
      const row=$("arr").querySelector(".lane .row");
      return row.parentNode.getBoundingClientRect().height-row.getBoundingClientRect().height<=2;
    }));
    // 次の編集で、前の操作の知らせは消える。
    assert.match(await page.locator("#status").textContent(),/16音/);
    await page.click("#undo");
    await page.click("#redo");
    assert.equal(await page.locator("#status").textContent(),"");
    await page.click("#undo");
    assert.equal(await read(),placed);
    await page.click("#undo");
    assert.equal(await read(),original);
    await drop();
    assert.deepEqual(await page.locator("dialog[open] form button").allTextContents(),
      ["旋律を音符にする","録音をそのまま曲に置く","参考曲にする","取消"]);
    await page.keyboard.press("Enter");
    await page.waitForFunction(()=>model.plan.notes.length===16 && !$("refLane").classList.contains("expanded"));
    await page.click("#play");
    await page.waitForFunction(()=>playing && tick>100);
    await page.click("#stop");
    // 旋律のパートで和音を開くと、すぐ選べて、旋律を変えずに別のパートへ入る。
    const tune=await page.evaluate(()=>JSON.stringify(model.plan.notes));
    await page.click("#chordButton");
    await page.click("#chordPanel [data-rhythm=quarter]");
    await page.locator("#chordChoices button").first().dblclick();
    await page.waitForFunction(()=>model.tracks.length===2);
    assert.deepEqual(await page.evaluate(()=>[JSON.stringify(model.plan.notes.filter(n=>n.track===0)),
      model.plan.notes.filter(n=>n.track===1).length,ti]),[tune,12,1]);
    await page.click("#chordButton");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    assert.equal(await read(),original);
    await drop(false,70);
    await page.keyboard.press("Enter");
    await page.locator("dialog[open] button").filter({hasText:"中止"}).click();
    await drop(true);
    await page.keyboard.press("Enter");
    await page.waitForFunction(()=>$("status").textContent.includes("伴奏のない"));
    assert.equal(await read(),original);
    await drop();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.waitForFunction(()=>model.plan.regions.length===1);
    await page.keyboard.press("Escape");
    await drop();
    await page.click('dialog[open] button[value="library"]');
    await page.waitForSelector("#refLane.expanded .loaded");
    // 落とさなくても、曲の並びのボタンから同じ所へ行ける。
    await require("./menu.cjs").press(page,"library");
    const [chooser]=await Promise.all([page.waitForEvent("filechooser"),page.click("#addAudio")]);
    assert(chooser.isMultiple());
    await chooser.setFiles({name:"hum.wav",mimeType:"audio/wav",buffer:Buffer.alloc(44)});
    await page.waitForSelector("dialog.choices[open]");
  } finally { await browser.close(); }
})().catch(error=>{console.error(error); process.exitCode=1;});

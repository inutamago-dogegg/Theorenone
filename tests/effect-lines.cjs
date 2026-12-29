const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
function modelOnly() {
  const ctx = vm.createContext({assert,crypto});
  for (const file of ["language","pattern","functions","model","volume-move","volume-line"])
    vm.runInContext(fs.readFileSync("src/"+file+".js","utf8"),ctx);
  const old = vm.runInContext(`[oldBlank,oldBlank.replace("bars 4","bars 4\\n    C4:1/1\\n    room_send 120 30 2")
    .replace("mix 80 0","mix 80 -37").replace("at bar","level 0 92 7\\n  cutoff 300 500 1\\n  at bar")]
    .map(source=>{const song=parse(source);return {source:song.lines.join("\\n"),plan:song.plan}})`,ctx);
  const fixture = "tests/effect-lines-before.json";
  assert.deepStrictEqual(JSON.parse(JSON.stringify(old)),JSON.parse(fs.readFileSync(fixture)));
  vm.runInContext(fs.readFileSync("src/effect-lines.js","utf8"),ctx);
  vm.runInContext("("+function checks(){
    const E=EffectLines;
    let seed=0x1600;
    const random=n=>Math.floor(((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)*n);
    const cases=new Set();
    const source=blank.replace("mix 80 0","mix 80 -30").replace("bars 4","bars 1\n    C4:1/1");
    const song=parse(source);
    assert.equal(E.range(song.tracks[0],5).base,-.3);
    assert.deepEqual([-.3,0,.3].map(x=>E.format(5,x)),["左30","中央","右30"]);
    assert.equal(E.format(4,1200),"1200 Hz");
    for (let i=0;i<1000;i++) {
      const lane=random(6), r=E.range(song.tracks[0],lane);
      const tick=random(3800), curve=random(8), dy=random(161)-80;
      cases.add(lane*8+curve);
      const value=E.moved(r,r.base,dy,false);
      assert(value>=r.min && value<=r.max);
      assert(Math.abs(E.moved(r,r.base,dy,true)-r.base)<=Math.abs(value-r.base)+1e-9);
      const point={lane,tick,curve,value};
      const parsed=parse(source.replace("at bar",""+pointText(point)+"\n  at bar"));
      const stored=parsed.plan.channels[0].automation[0];
      assert.equal(stored.tick,tick);
      assert.equal(stored.curve,curve);
      assert.equal(stored.lane,lane);
      assert(Math.abs(stored.value-value)<1e-9);
      assert.equal(pointText(stored),pointText(point));
      const channel=E.preview(song.plan,0,lane,[point]);
      assert.deepEqual(channel.automation,[point]);
      assert.equal(song.plan.channels.length,0);
      assert.deepEqual(parsed.plan.notes,song.plan.notes);
    }
    assert.equal(cases.size,48);
    for (const v of [-101,101,1.5]) assert.throws(()=>parse(source.replace("at bar","pan 10 "+v+" 0\n  at bar")));
    const clip=source.replace("bars 1","bars 1\n    pan 120 -30 2")+"\n";
    const shared=parse(clip.replace("at bar 1 use part1","at bar 1 use part1\n  at bar 2 use part1"));
    const t=shared.tracks[0], a=t.combined[1];
    const local=localVolume(t,a,{...a,tick:a.tick+10,value:.5},shared.bar);
    assert.deepEqual(E.shared(t,t.combined,a,local,shared.bar).map(p=>p.tick),[130,3970]);
    assert.deepEqual(t.combined.map(p=>p.tick),[120,3960]);
    const m={period:100,wave:"triangle",depth:.5};
    assert.deepEqual(E.wave([],1,m,timeline(song.plan),100,50,0).map(p=>p.value),[1,.5,1]);
    for (const wave of ["sine","saw","triangle","square","steps","draw","random"]) {
      const control={...m,wave,steps:[.2,.8],seed:7};
      const v=E.modulation(control,35);
      assert(v>=.5 && v<=1);
      assert.equal(v,E.modulation(control,35));
    }
  }+")()",ctx);
}
async function screen() {
  const {chromium}=require("playwright");
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio"]});
  try {
    const page=await browser.newPage({viewport:{width:980,height:768}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const original=await page.evaluate(()=>{
      if (!update(blank.replace("Piano","Sine").replace("bars 4","bars 1\n    C4:1/1")
        .replace("mix 80 0","mix 80 -30").replace("at bar","fx 10000 12 35 20 0 0\n  at bar"))) throw Error("song");
      seek(960);
      return src;
    });
    const row=page.locator("#arr .lane").first(), menu=row.locator(".volumeScale select");
    const score=()=>page.evaluate(()=>src);
    await row.locator(".volumeToggle").click();
    for (const [i,name] of ["level","room_send","echo_send","saturation","cutoff","pan"].entries()) {
      await menu.selectOption(String(i));
      const svg=row.locator("svg").last();
      await svg.focus();
      await page.keyboard.press("Enter");
      const first=await score();
      assert(first.includes(name+" 960 "+[100,35,20,12,10000,-30][i]+" 0"));
      const point=row.locator("[data-point]").first();
      await point.focus();
      await page.keyboard.press("Shift+ArrowUp");
      assert.notEqual(await score(),first);
      await point.dblclick();
      assert.equal(await score(),first);
      const box=await point.boundingBox();
      for (const action of ["Escape","blur","lostpointercapture","commit"]) {
        await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
        await page.mouse.down();
        await page.mouse.move(box.x+24,box.y-9,{steps:4});
        assert.equal(await score(),first);
        if (action==="Escape") await page.keyboard.press(action);
        else if (action==="blur") await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
        else if (action==="lostpointercapture") await svg.dispatchEvent(action);
        await page.mouse.up();
        if (action==="commit") {
          assert.notEqual(await score(),first);
          await page.keyboard.press("ControlOrMeta+z");
        }
        assert.equal(await score(),first);
      }
      await point.focus();
      await page.keyboard.press("Delete");
      assert.equal(await score(),original);
    }
    await row.locator(".volumeToggle").click();
    await row.locator(".volumeToggle").click();
    assert.equal(await menu.inputValue(),"5");
    for (const word of ["音量の線","パンの線","残響の線"]) {
      await page.keyboard.press("ControlOrMeta+k");
      await page.fill("#commandSearch",word);
      assert(await page.locator("#commandList").getByRole("button",{name:"音量や効果を線で変える",exact:true}).isVisible(),word);
      await page.keyboard.press("Escape");
    }
    assert(await menu.evaluate(el=>el.getBoundingClientRect().right<el.parentElement.getBoundingClientRect().right));
    const set=async text=>assert(await page.evaluate(s=>update(s),text));
    const insert=text=>original.replace("at bar",text+"\n  at bar");
    await set(insert("pan 960 -30 2"));
    assert.equal(await page.locator("#inspect .movingLine").innerText(),"線");
    assert.match(await row.locator("[data-point]").getAttribute("aria-label"),/左30/);
    await page.evaluate(()=>{ loop=true; seek(0); $("play").click(); });
    await page.waitForFunction(()=>nodes.some(n=>n.effect));
    const point=row.locator("[data-point]");
    const rect=await point.boundingBox();
    const x=rect.x+rect.width/2,y=rect.y+rect.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.keyboard.down("Shift");
    await page.mouse.move(x,y-26,{steps:4});
    await page.waitForFunction(()=>nodes.some(n=>n.effect?.sound.channels.some(c=>
      c.automation.some(p=>p.lane===5 && p.value===-.2))));
    assert.equal(await score(),insert("pan 960 -30 2"));
    await page.keyboard.press("Escape");
    await page.keyboard.up("Shift");
    await page.mouse.up();
    await page.waitForFunction(()=>nodes.some(n=>n.effect?.sound.channels.some(c=>
      c.automation.some(p=>p.lane===5 && p.value===-.3))));
    await page.evaluate(()=>{stop();loop=false;});
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+20,y-15);
    await set(insert("pan 960 -25 2"));
    await page.mouse.up();
    assert.equal(await score(),insert("pan 960 -25 2"));
    await set(insert("pan 960 -30 2"));
    await page.evaluate(()=>fxPanel(5));
    await require("./menu.cjs").reveal(page,"autoValue");
    assert.match(await page.locator("#autoList").innerText(),/左30/);
    await page.fill("#autoValue","30");
    await page.fill("#autoTime","960");
    await page.click("#point");
    assert.match(await score(),/pan 960 30 0/);
    assert.match(await row.locator("[data-point]").getAttribute("aria-label"),/右30/);
    await page.evaluate(()=>liveEffects.close());
    const shared=original.replace("bars 1","bars 1\n    room_send 960 40 6")
      .replace("at bar 1 use part1","at bar 1 use part1\n  at bar 2 use part1");
    await set(shared);
    await menu.selectOption("1");
    await row.locator("[data-point]").last().press("ArrowUp");
    assert.match(await score(),/room_send 960 45 6/);
    assert.deepEqual(await page.evaluate(()=>tr.clipPoints.map(p=>p.value)),[.45,.45]);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await score(),shared);
    for (const [definition,line,reason] of [
      ["macro room {\n map reverb.mix 10%..90%\n}","macro room 0.5","マクロ"],
      ["modulator pulse {\n period 1/4\n waveform triangle\n}","modulate room_send using pulse","周期変調"]
    ]) {
      const generated=definition+"\n"+insert(line);
      await set(generated);
      assert((await row.locator(".volumeScale").innerText()).includes(reason));
      assert.equal(await row.locator("[data-point]").count(),0);
      await row.locator("svg").last().press("Enter");
      assert.equal(await score(),generated);
    }
    await set(insert("room_send 960 50 0"));
    await page.evaluate(()=>$("compare").click());
    // Aは残した形、Bは編集できる形。
    for (const id of ["a","b"]) {
      await page.evaluate(id=>$(id).click(),id);
      await row.locator("[data-point]").press("Delete");
      assert.equal(await score(),id==="a" ? insert("room_send 960 50 0") : original);
    }
    await page.evaluate(()=>$("cancel").click());
    await set(original.replace(/  fx .*\n/,"").replace("at bar","pan 0 -100 1\n  pan 1920 100 1\n  at bar"));
    await menu.selectOption("5");
    const audio=await page.evaluate(async()=>{
      const wav=await request("wav",model.plan);
      const cut=await request("audio/1920/3840",model.plan);
      const data=new Int16Array(wav,44), tail=new Int16Array(cut,44);
      const midi=new Uint8Array(await request("midi",model.plan));
      return [data.slice(0,88200).every((v,i)=>i%2===0 || v===0),
        tail.every((v,i)=>v===data[88200+i] && (i%2===1 || v===0)),
        tail.some(v=>v!==0),midi.some((v,i)=>v===176 && midi[i+1]===10)];
    });
    assert.deepEqual(audio,[true,true,true,true]);
    // MP3はFFmpegがある環境だけで書き出せる。
    const formats=require("./own-songs.cjs").ffmpeg("MP3") ? ["wav","mp3"] : ["wav"];
    for (const stem of [-1,0]) {
      const download=page.waitForEvent("download");
      await page.evaluate(([stem,formats])=>exportAudio(model,{stem,formats}),[stem,formats]);
      const file=await download;
      assert.equal(await file.failure(),null);
      const bytes=fs.readFileSync(await file.path());
      const check=await page.evaluate(async data=>{
        const packed=Uint8Array.from(atob(data),s=>s.charCodeAt(0));
        // 全体をWAVだけで出した時は、まとめずに一つのファイルになる。
        const files=packed[0]===82 ? {mix:packed} : fflate.unzipSync(packed);
        const context=new OfflineAudioContext(2,88200,44100);
        const result=[];
        for (const file of Object.values(files)) {
          const decoded=await context.decodeAudioData(file.slice().buffer);
          const energy=(ch,start)=>decoded.getChannelData(ch).slice(start,start+16000)
            .reduce((s,v)=>s+v*v,0);
          result.push(energy(0,10000)>10*energy(1,10000) && energy(1,55000)>10*energy(0,55000));
        }
        return result;
      },bytes.toString("base64"));
      assert.deepEqual(check,formats.map(()=>true));
      assert.deepEqual(await page.evaluate(()=>lastBounce.files.map(f=>f.split(".").pop())),formats);
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}
(async()=>{ await modelOnly(); if(!process.argv.includes("--model-only")) await screen(); })().catch(e=>{console.error(e);process.exitCode=1;});

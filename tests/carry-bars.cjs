// 好きな曲のMIDIを落として開き、気になる小節を、聴こえているパートだけ自分の曲へ持って来る。
const assert = require("node:assert/strict"), {chromium} = require("playwright"), runner = require("./app.cjs");
function midi() {
  const vlq = n => n < 128 ? [n] : [...vlq(n >> 7).map(b => b|128),n&127];
  const chunk = body => [77,84,114,107,0,0,body.length >> 8,body.length&255,...body];
  // 1拍480目盛。3拍目の終わりに、次の小節の頭をまたぐ音を置く。
  const part = (ch,program,name,notes) => {
    const events = notes.flatMap(([at,len,pitch]) => [[at,144|ch,pitch,90],[at+len,128|ch,pitch,0]]).sort((a,b) => a[0]-b[0] || a[1]-b[1]);
    let last = 0;
    return chunk([0,255,3,name.length,...Buffer.from(name),0,192|ch,program,
      ...events.flatMap(([at,...e]) => { const d = vlq(at-last); last = at; return [...d,...e]; }),0,255,47,0]);
  };
  const bass = [0,1,2,3].flatMap(b => [0,960].map(t => [b*1920+t,900,36+b]));
  return Buffer.from([77,84,104,100,0,0,0,6,0,1,0,4,1,224,...chunk([0,255,81,3,9,39,192,0,255,47,0]),
    ...part(0,0,"Keys",[[0,3840,60],[3840,3840,64]]),...part(1,33,"Bass",bass),
    ...part(9,0,"Drums",[0,1,2,3].flatMap(b => [0,960].map(t => [b*1920+t,120,36])))]);
}
// 1小節目は普段の大きさ、2小節目は半分、3小節目は右寄り、4小節目は全音上げて伸ばす。頭は無音から立ち上がる。
function moves() {
  const cc = (k,v)=>[176,k,v], events = [
    [0,...cc(7,0)],[0,...cc(10,64)],[0,192,80],[0,144,60,100],[0,...cc(7,100)],[1900,128,60,0],
    [1920,...cc(11,64)],[1920,144,60,100],[3820,128,60,0],
    [3840,...cc(11,127)],[3840,...cc(10,100)],[3840,144,60,100],[5740,128,60,0],
    [5760,...cc(10,64)],[5760,144,60,100],[5800,224,0,80],[5840,224,0,127],[5840,224,127,127],[7660,128,60,0]];
  let last = 0;
  const body = events.flatMap(([at,...e])=>{ const d = at-last; last = at; return [...(d < 128 ? [d] : [d>>7|128,d&127]),...e]; }).concat(0,255,47,0);
  return Buffer.from([77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,0,0,body.length>>8,body.length&255,...body]);
}
(async()=>{
  const browser = await chromium.launch({channel:"msedge"}), errors = [];
  try {
    const page = await browser.newPage();
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(runner.url);
    const mine = ["tempo 90","meter 4/4","track Bass {",'  instrument "Piano"',"  mix 80 0 0 0","  clip part1 {","    bars 2","    at 0/1 C3:1/1","  }","  at bar 1 use part1","}"].join("\n");
    const open = ()=>page.evaluate(text=>setSong(text,"自分の曲"),mine);
    await page.evaluate(bytes=>{
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(bytes)],"好きな曲.mid"));
      dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:data}));
    },[...midi()]);
    await page.click('dialog.choices button[value="open"]');
    await page.waitForFunction(()=>$("title").value === "好きな曲");
    assert.deepEqual(await page.evaluate(()=>model.tracks.map(t=>t.name)),["Keys","Bass","Drums"]);
    assert.equal(await page.evaluate(()=>model.plan.bpm),100);
    // ドラムを消して聴きながら、目盛りで2〜3小節目を選んでコピーする。
    await page.locator(".lane").nth(2).getByRole("button",{name:/ミュート|^M$/}).first().click();
    const [y,from,to] = await page.evaluate(()=>{
      const r = document.querySelector("#arr .ruler").getBoundingClientRect(), x = r.x+trackWidth;
      return [r.y+14,x+barWidth*1.1,x+barWidth*2.9];
    });
    await page.mouse.move(from,y); await page.mouse.down(); await page.mouse.move(to,y,{steps:5}); await page.mouse.up();
    assert.deepEqual(await page.evaluate(()=>repeatSelection.range().slice()),[2,4]);
    await page.keyboard.press("ControlOrMeta+c");
    await open();
    await page.evaluate(()=>seek(3840,false));
    await page.keyboard.press("ControlOrMeta+v");
    await page.waitForFunction(()=>model.tracks.length === 3);
    const heard = ()=>page.evaluate(()=>model.tracks.map((t,i)=>[t.name,model.plan.notes.filter(n=>n.track===i).map(n=>[n.start,n.pitch,n.len])]));
    // 自分の曲の音はそのまま。前の小節から伸びている和音も、頭から鳴る。
    assert.deepEqual(await heard(),[["Bass",[[0,48,3840]]],
      ["Keys",[[3840,60,3840],[7680,64,3840]]],
      ["Bass_2",[[3840,37,1800],[5760,37,1800],[7680,38,1800],[9600,38,1800]]]]);
    assert.deepEqual(await page.evaluate(()=>[model.plan.bpm,tr.name,tick,voices[model.tracks[2].voice]]),[90,"Keys",3840,"Finger Bass"]);
    // 一度の取り消しで全部戻り、もう一度貼れる。
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>src),mine);
    await page.evaluate(()=>seek(0,false));
    await page.keyboard.press("ControlOrMeta+v");
    await page.waitForFunction(()=>model.tracks.length === 3);
    assert.equal((await heard())[1][1][0][0],0);
    // 続けて別の所へ貼ると、前に貼ったパートの空いている所に入る。位置は曲の終わりまで動かせ、終わりに貼ると曲が伸びる。
    const once = await heard();
    await page.evaluate(()=>seek(model.plan.end,false));
    await page.keyboard.press("ControlOrMeta+v");
    await page.waitForFunction(()=>model.plan.notes.length === 13);
    const twice = await heard();
    assert.deepEqual(twice.map(([name])=>name),once.map(([name])=>name));
    for (const [i,[,notes]] of once.entries())
      assert.deepEqual(twice[i][1],i ? [...notes,...notes.map(([t,...n])=>[t+7680,...n])] : notes);
    // 前に貼った所と重なる時は、新しいパートに入れて、鳴っている音を残す。
    await page.keyboard.press("ControlOrMeta+v");
    await page.waitForFunction(()=>model.tracks.length === 5);
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    // 拍子の違う曲へ貼っても、貼った音の間も、自分の曲の音も変わらない。
    await page.evaluate(()=>setSong(["tempo 90","meter 3/4","track P {",'  instrument "Piano"',"  mix 80 0 0 0","  clip part1 {","    bars 4",
      ...[0,1,2,3].map(b=>"    at "+b*2880+"/3840 C3:1/4"),"  }","  at bar 1 use part1","}"].join("\n"),"三拍子"));
    await page.evaluate(()=>seek(model.grid.at(3),false));
    await page.keyboard.press("ControlOrMeta+v");
    await page.waitForFunction(()=>model.tracks.length === 3);
    assert.deepEqual((await heard()).map(([,n])=>n.map(([t,pitch,len])=>[t,pitch,len])),[
      [0,1,2,3].map(b=>[b*2880,48,960]),[[5760,60,3840],[9600,64,3840]],
      [[5760,37,1800],[7680,37,1800],[9600,38,1800],[11520,38,1800]]]);
    // 同じ曲の中では、これまで通り小節ごと差し込む。
    await page.evaluate(()=>{ document.activeElement.blur(); repeatSelection.choose(1,2); });
    await page.keyboard.press("ControlOrMeta+c");
    await page.keyboard.press("ControlOrMeta+v");
    await page.waitForFunction(()=>model.plan.notes.length > 7);
    assert.equal(await page.evaluate(()=>model.tracks.length),3);
    // 後から音符をコピーしたら、別の曲でもその音符が開いているパートに入る。
    await page.evaluate(()=>{ repeatSelection.clear(); document.activeElement.blur(); });
    await page.locator(".note").first().click();
    await page.keyboard.press("ControlOrMeta+c");
    await open();
    await page.evaluate(()=>seek(3840,false));
    await page.keyboard.press("ControlOrMeta+v");
    await page.waitForFunction(()=>model.plan.notes.length === 2);
    assert.equal(await page.evaluate(()=>model.tracks.length),1);
    // 途中で音量と左右が変わり、音を曲げるMIDI。写した小節は、元の曲で聴いた大きさと高さで鳴る。
    const moving = await page.evaluate(async bytes=>{
      const data = await importMidiFile(new Blob([Uint8Array.from(bytes)]));
      const source = midiImport.build(data).source, from = parse(source);
      const mine = ["tempo 100","meter 4/4","track P {",'  instrument "Piano"',"  mix 80 0 0 0","  clip part1 {","    bars 1","  }","  at bar 1 use part1","}"].join("\n");
      const level = async (plan,a,b)=>{
        const wav = new Int16Array(await request("audio/"+a+"/"+b,plan),44);
        const sum = side=>{ let t=0; for (let i=side;i<wav.length;i+=2) t += (wav[i]/32768)**2; return Math.sqrt(t/(wav.length/2)); };
        return [sum(0),sum(1)];
      };
      const out = [];
      for (let bar=1;bar<=4;bar++) {
        const to = parse(CarryBars.add(mine,{source,first:bar,last:bar+1},1).source);
        out.push({from:await level(from.plan,(bar-1)*3840,bar*3840),to:await level(to.plan,0,3840),
          lines:to.tracks[1].combined?.length ?? 0,cents:to.plan.notes.map(n=>Math.round(n.detune ?? 0))});
      }
      // 続けて写しても、前に写した小節の大きさは変わらない。
      const once = CarryBars.add(mine,{source,first:1,last:2},1).source, twice = parse(CarryBars.add(once,{source,first:2,last:3},2).source);
      return {out,twice:await level(twice.plan,0,3840),tracks:twice.tracks.length};
    },[...moves()]);
    console.log(JSON.stringify(moving));
    // 何も入っていない曲は、最初に入れた小節の速さになる。音がある曲と、速さを決めた曲は変わらない。
    assert.deepEqual(await page.evaluate(()=>{
      const note = "    at 0/1 C4:1/4\n", song = (bpm,notes)=>"tempo "+bpm+"\nmeter 4/4\ntrack P {\n  instrument \"Piano\"\n  mix 80 0 0 0\n  clip a {\n    bars 1\n"+notes+"  }\n  at bar 1 use a\n}";
      return [[120,""],[90,""],[120,note]].map(([bpm,notes])=>parse(CarryBars.add(song(bpm,notes),{source:song(104,note),first:1,last:2},1).source).plan.bpm);
    }),[104,90,120]);
    // 3拍子の曲から入れれば、何もない曲は3拍子になる。
    assert.deepEqual(await page.evaluate(()=>{
      const waltz = blank.replace("meter 4/4","meter 3/4").replace("bars 4","bars 4\n    at 0/1 C4:1/4\n    at 9/4 D4:1/4");
      const made = parse(CarryBars.add(blank,{source:waltz,first:1,last:5},1).source);
      return [made.plan.beats,made.plan.denominator,made.plan.end/960,made.plan.notes.map(n=>n.start/960)];
    }),[3,4,12,[0,9]]);
    for (const {from,to} of moving.out) for (const side of [0,1])
      assert(from[side] > .001 && Math.abs(to[side]/from[side]-1) < .05,"写した音の大きさが違います "+JSON.stringify(moving.out));
    for (const side of [0,1]) assert(Math.abs(moving.twice[side]/moving.out[0].from[side]-1) < .05);
    assert.equal(moving.tracks,3);
    assert.deepEqual(moving.out.map(x=>x.lines > 0),[false,true,true,false]);
    assert.deepEqual(moving.out[3].cents,[200]);
    assert.deepEqual(errors,[]);
    console.log("carry bars OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

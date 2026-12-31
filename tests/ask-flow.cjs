if (require("./app.cjs").standalone(module)) return;
// One maker's path: ask in words, listen, accept, fix one note by hand, keep asking, undo.
const {chromium} = require("playwright"), assert = require("node:assert/strict");
(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}}), errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const source = ()=>page.evaluate(()=>src);
    const bass = ()=>page.evaluate(()=>{
      const i = model.tracks.findIndex(t=>t.name==="Bass");
      return model.plan.notes.filter(n=>n.track===i).map(n=>[n.start/3840,n.pitch]).sort((a,b)=>a[0]-b[0]);
    });
    const ask = async text=>{
      await page.click("#prompt");
      await page.keyboard.type(text);
      await page.keyboard.press("ControlOrMeta+Enter");
      await page.waitForFunction(()=>!codexJob && review?.codex);
    };
    const start = await source();
    await ask("ベースを入れて");
    assert.match(await page.locator(".ideas button").first().innerText(),/足すパート　Bass/);
    // 足したパートが開いていて、変更前を聴いて戻っても、採用しても、そのまま直せる。
    assert.equal(await page.evaluate(()=>tr.name),"Bass");
    await page.click("#play");
    await page.waitForFunction(()=>playing);
    for (const [id,a] of [["a",true],["b",false]]) {
      await page.click("#comparison #"+id);
      assert.deepEqual(await page.evaluate(()=>[playing,showA]),[true,a]);
    }
    await page.click("#accept");
    assert.equal(await page.evaluate(()=>playing),true);
    assert.deepEqual(await bass(),[[0,36],[1,36],[2,36],[3,36]]);
    const accepted = await source();

    assert.equal(await page.evaluate(()=>tr.name),"Bass");
    await page.locator(".note").first().scrollIntoViewIfNeeded();
    await page.locator(".note").first().click();
    await page.keyboard.press("ArrowUp");
    await page.waitForFunction(old=>src!==old,accepted);
    const fixed = await source();
    assert.deepEqual((await bass())[0],[0,37]);

    await ask("ベースの最後の小節だけ動かして");
    assert.match(await page.locator(".ideas button").first().innerText(),/変わるパート　Bass（音符）/);
    await page.click("#accept");
    assert.deepEqual(await bass(),[[0,37],[1,36],[2,36],[3,36],[3.25,43]]);
    for (const earlier of [fixed,accepted,start]) {
      await page.keyboard.press("ControlOrMeta+z");
      await page.waitForFunction(text=>src===text,earlier);
    }
    // 届いた案の上でそのまま弾いて直し、採用を押さずに続きを頼む。直した所は残る。
    await ask("ベースを入れて");
    await page.locator(".note").first().scrollIntoViewIfNeeded();
    await page.locator(".note").first().click();
    await page.keyboard.press("ArrowUp");
    await page.evaluate(()=>{ stop(); clearNoteSelection(); $("listening").moveInput(960); document.activeElement.blur(); });
    await page.keyboard.press("a");
    await page.waitForFunction(()=>c.notes.length>4);
    assert.deepEqual((await bass()).filter(n=>n[0]<1).map(n=>n[1]),[37,await page.evaluate(()=>+$("soundPads").querySelector("button").dataset.pitch)]);
    // 直した音ごと採用されると、ボタンから分かる。
    assert.doesNotMatch(await page.innerText("#accept"),/ルートを2拍ずつ/);
    const edited = await source();
    // 案の札を押すと届いた形に、一度の取り消しで直した形に戻る。
    await page.locator(".ideas button").first().click();
    assert.deepEqual(await bass(),[[0,36],[1,36],[2,36],[3,36]]);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction(text=>src===text,edited);
    await ask("ベースの最後の小節だけ動かして");
    assert.deepEqual(await page.evaluate(()=>original),edited);
    assert.deepEqual((await bass()).filter(n=>n[0]<1),(await page.evaluate(text=>{
      const song=parse(text), i=song.tracks.findIndex(t=>t.name==="Bass");
      return song.plan.notes.filter(n=>n.track===i && n.start<3840).map(n=>[n.start/3840,n.pitch]);
    },edited)));
    await page.click("#cancel");
    assert.equal(await source(),edited);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction(text=>src===text,start);
    // 続きを待つ間に直しても、届いた返事は直した案の上に重なる。
    await ask("ベースを入れて");
    await page.click("#prompt");
    await page.keyboard.type("ベースの最後の小節だけゆっくり動かして");
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForFunction(()=>codexJob);
    await page.locator(".note").first().scrollIntoViewIfNeeded();
    await page.locator(".note").first().click();
    await page.keyboard.press("ArrowUp");
    await page.waitForFunction(()=>codexJob?.changed);
    const during = await source();
    await page.waitForFunction(()=>!codexJob);
    assert.deepEqual(await page.evaluate(()=>[!!review,original]),[true,during]);
    assert.deepEqual(await bass(),[[0,37],[1,36],[2,36],[3,36],[3.25,43]]);
    // 合わなかった小節だけを案の前に戻す。ほかの小節と、ほかのパートは変わらない。
    const proposed = await source();
    await page.evaluate(()=>repeatSelection.choose(4,5));
    // 選んだだけでは案は変わらない。音が変わっていない小節には、戻す物が無い。
    assert.deepEqual(await page.evaluate(()=>[src===review.expected,$("revertBars").disabled]),[true,false]);
    await page.evaluate(()=>repeatSelection.choose(2,3));
    assert.equal(await page.isDisabled("#revertBars"),true);
    await page.evaluate(()=>repeatSelection.choose(4,5));
    await page.click("#revertBars");
    assert.equal(await page.isDisabled("#revertBars"),true);
    assert.deepEqual(await bass(),[[0,37],[1,36],[2,36],[3,36]]);
    assert.deepEqual(await page.evaluate(()=>model.tracks.map(t=>t.places.length)),[1,1]);
    // 案の変更が全部戻ると前の譜面と同じになり、採用する物は無い。
    assert.equal(await source(),during);
    assert.equal(await page.isDisabled("#accept"),true);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction(text=>src===text,proposed);
    await page.evaluate(()=>repeatSelection.clear());
    assert.equal(await page.isVisible("#revertBars"),false);
    await page.click("#cancel");
    assert.equal(await source(),during);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction(text=>src===text,start);
    // 待つ間に採用しても、返事は採用した曲の上に開く。
    await ask("ベースを入れて");
    await page.click("#prompt");
    await page.keyboard.type("ベースの最後の小節だけゆっくり動かして");
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForFunction(()=>codexJob);
    await page.click("#accept");
    const kept = await source();
    await page.waitForFunction(()=>!codexJob);
    assert.deepEqual(await page.evaluate(()=>[!!review,original]),[true,kept]);
    assert.deepEqual(await bass(),[[0,36],[1,36],[2,36],[3,36],[3.25,43]]);
    await page.click("#accept");
    // 止まっている時に届いた案は、変わった小節の1小節前から聴ける。捨てると元の位置に戻る。
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction(text=>src===text,kept);
    await page.evaluate(()=>{ stop(); seek(0); });
    await page.click("#prompt");
    await page.keyboard.type("ベースの最後の小節だけ動かして");
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForFunction(()=>!codexJob && review?.codex);
    assert.equal(await page.evaluate(()=>model.grid.number(tick)),3);
    await page.click("#cancel");
    // 変わった音が今見えている高さの外にあっても、届いた時に見える。
    await page.evaluate(()=>{ stop(); seek(0); $("roll").scrollTop = $("roll").scrollHeight; });
    await page.click("#prompt");
    await page.fill("#prompt","ベースの最後の小節だけ動かして");
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForFunction(()=>!codexJob && review?.codex);
    assert.deepEqual(await page.evaluate(()=>{
      const view = $("roll").getBoundingClientRect();
      return [...document.querySelectorAll("#noteLayer .difference")].map(el=>{
        const r = el.getBoundingClientRect();
        return r.top>=view.top+24 && r.bottom<=view.bottom+1 && r.left<view.right;
      });
    }),[true,true]);
    await page.click("#cancel");
    assert.equal(await page.evaluate(()=>tick),0);
    // 待つ間に位置を動かした時、鳴らしている時は、案が届いても位置を変えない。
    const slow = async meanwhile=>{
      await page.evaluate(()=>setAsk(""));
      await page.click("#prompt");
      await page.fill("#prompt","ベースの最後の小節だけゆっくり動かして");
      await page.keyboard.press("ControlOrMeta+Enter");
      await page.waitForFunction(()=>codexJob);
      await page.evaluate(meanwhile);
      await page.waitForFunction(()=>!codexJob && review?.codex);
    };
    await slow(()=>seek(960));
    assert.equal(await page.evaluate(()=>tick),960);
    await page.click("#cancel");
    assert.equal(await page.evaluate(()=>tick),960);
    await page.evaluate(()=>seek(0));
    await slow(()=>{ start(); });
    assert.equal(await page.evaluate(()=>playing && tick < 5760),true);
    await page.click("#cancel");
    await page.evaluate(()=>stop());
    // 小節を選ぶと、ほかの案のその小節だけを、聴いている案に入れられる。一度の取り消しで戻る。
    await page.evaluate(()=>{ setSong(blank.replace("bars 4","bars 4\n    at 0/1 C4:1/4"),"混ぜる"); setAsk(""); });
    await ask("ベースを入れて");
    await ask("ベースの最後の小節だけ動かして");
    assert.equal(await page.locator(".ideaBars").count(),0);
    await page.evaluate(()=>repeatSelection.choose(4,5));
    const mixed = await source();
    assert.deepEqual(await page.locator(".ideaBars").allInnerTexts(),["4小節目だけ使う"]);
    await page.locator(".ideas button").first().click();
    assert.deepEqual(await bass(),[[0,36],[1,36],[2,36],[3,36]]);
    await page.locator(".ideas .ideaCell").nth(1).locator(".ideaBars").click();
    assert.deepEqual(await bass(),[[0,36],[1,36],[2,36],[3,36],[3.25,43]]);
    assert.equal(await page.innerText("#accept"),"直した案を採用");
    assert.deepEqual(await page.evaluate(()=>repeatSelection.range().slice(0,2)),[4,5]);
    // 入れた案のボタンは押せなくなり、元の案へは戻せる。手で直した音と先に合わせた小節は、続けて合わせても残る。
    const usable = ()=>page.locator(".ideaBars").evaluateAll(list=>list.map(b=>!b.disabled));
    assert.deepEqual(await usable(),[true,false]);
    await page.evaluate(()=>{ const n=c.notes.find(n=>n.start===3840); selected=noteKey(n); noteGroup.add(selected); draw(); document.activeElement.blur(); });
    await page.keyboard.press("ArrowUp");
    await page.waitForFunction(()=>c.notes.some(n=>n.start===3840 && n.pitch===37));
    await page.evaluate(()=>update(src.replace("at 0/1 C2:1/2","at 0/1 E2:1/2")));
    await page.evaluate(()=>repeatSelection.choose(1,2));
    assert.deepEqual(await usable(),[true,true]);
    await page.locator(".ideaBars").nth(1).click();
    assert.deepEqual(await bass(),[[0,36],[1,37],[2,36],[3,36],[3.25,43]]);
    for (let i=0;i<4;i++) await page.keyboard.press("ControlOrMeta+z");
    await page.waitForFunction(()=>src===review.expected);
    const alone = await source();
    await page.click("#cancel");
    assert.notEqual(mixed,alone);
    // 同じクリップを並べて使う曲でも、選んだ小節だけが戻る。案で足したパートは、その小節だけ空く。
    const bars = await page.evaluate(()=>{
      const track=(name,clip,uses)=>["track "+name+" {",'  instrument "Piano"',"  mix 80 0 0 0",...clip,...uses,"}"];
      const riff=note=>["  clip riff {","    bars 1","    at 0/1 C4:1/4","    at 1/2 "+note+":1/4","  }"];
      const uses=["  at bar 1 use riff","  at bar 2 use riff transpose=2","  at bar 3 use riff"];
      const song=(...tracks)=>["tempo 120","meter 4/4",...tracks.flat()].join("\n");
      const old=song(track("A",riff("E4"),uses)), next=song(track("A",riff("G4"),uses),track("B",riff("D4"),uses));
      const pitches=text=>{ const m=parse(text); return m.tracks.map((_,i)=>[0,1,2].map(b=>m.plan.notes
        .filter(n=>n.track===i && Math.floor(n.start/3840)===b).map(n=>n.pitch).join())); };
      const result=revertNotes(next,old,2,3);
      return [pitches(result),revertNotes(result,old,2,3)];
    });
    assert.deepEqual(bars,[[["60,67","62,66","60,67"],["60,62","","60,62"]],null]);
    // 音作りだけの案は、直したパートを開く。捨てたら元のパートに戻り、位置はどちらでも動かない。
    // 少しずらしただけの案は、前後の音名を重ねずに書く。
    await page.evaluate(()=>{
      setSong(["tempo 120","meter 4/4",...["A","B"].flatMap(name=>["track "+name+" {",'  instrument "Piano"',"  mix 80 0 0 0",
        "  clip x {","    bars 2","    at 0/1 C4:1/4","  }","  at bar 1 use x","}"])].join("\n"),"音作り");
      select(0,0,true); seek(1920,false);
    });
    const where = ()=>page.evaluate(()=>[tr.name,tick]);
    const propose = (from,to)=>page.evaluate(([from,to])=>{
      const lines=src.split("\n"), at=lines.lastIndexOf(from);
      operate({method:"propose",base:revision,preview:true,changes:[{line:at+1,before:[from],after:to}]});
    },[from,to]);
    await propose("  mix 80 0 0 0",["  mix 80 0 0 0","  fx 6500 40 0 0 0 0"]);
    assert.deepEqual(await where(),["B",1920]);
    await page.click("#cancel");
    assert.deepEqual(await where(),["A",1920]);
    await propose("    at 0/1 C4:1/4",["    at 0/1 C4:1/4(offset=20ms)"]);
    assert.equal(await page.locator(".note.difference").count(),1);
    assert.deepEqual(await page.locator(".priorNote").allTextContents(),[""]);
    await page.click("#cancel");
    // 歪みを足した案は、前と同じ大きさで鳴り、直したパートの効果が開く。聴き比べが音量の差にならないように。
    const loudness = ()=>page.evaluate(async()=>{
      const heard = async song=>{
        const i=song.tracks.findIndex(t=>t.name==="B"), wav=new Int16Array(await request("audio/0/7680",
          {...song.plan,notes:song.plan.notes.filter(n=>n.track===i)}),44);
        const side=k=>Float32Array.from(wav.filter((_,n)=>n%2===k),v=>v/32768);
        return measureLoudness(side(0),side(1),44100);
      };
      const flat=parse(src.replace(/^\s*tone .*\n/m,""));
      return [await heard(parse(original)),await heard(model),await heard(flat)];
    });
    const distort = async text=>{
      await page.fill("#prompt",text);
      await page.press("#prompt","ControlOrMeta+Enter");
      await page.waitForFunction(()=>!codexJob && review?.codex);
    };
    await distort("歪ませて");
    let [was,now,flat] = await loudness();
    assert(flat-was > 4,"歪みだけなら大きくなる "+[was,flat]);
    assert(Math.abs(now-was) < 1,[was,now].join());
    assert.equal(await page.evaluate(()=>tr.name),"B");
    assert(await page.isVisible("#liveEffects"));
    // 動いたつまみに枠が付く。変更前へ切り替えても同じ所に付き、採用か捨てるで消える。
    const moved = ()=>page.evaluate(()=>[...document.querySelectorAll(".moved [id$=Value]")].map(e=>e.id));
    for (const id of ["b","a","b"]) {
      if (await page.isEnabled("#comparison #"+id)) await page.click("#comparison #"+id);
      assert.deepEqual(await moved(),["driveValue","compressMakeupValue"]);
    }
    // 続きを頼んでも、そろえ直す。
    const options = await page.evaluate(()=>review.options.length);
    await distort("歪ませ方をもっと強く");
    await page.waitForFunction(n=>review.options.length>n,options);
    [was,now] = await loudness();
    assert(Math.abs(now-was) < 1.6,[was,now].join());
    await page.click("#cancel");
    assert.equal(await page.isVisible("#liveEffects"),false);
    assert.deepEqual(await moved(),[]);
    // 音量を頼んだ時は、頼んだ通りに大きくなる。
    await distort("歪ませて、もっと大きく");
    [was,now] = await loudness();
    assert(now-was > 4,[was,now].join());
    await page.click("#cancel");
    assert.deepEqual(errors,[]);
    console.log("ask flow OK");
  } finally { await browser.close(); }
})();

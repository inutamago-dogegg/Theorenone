const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");

async function modelOnly() {
  const source = fs.readFileSync("src/chord-panel.js","utf8");
  const frames = new Map(), watches = new Set(), prepared = [], loops = [], writes = [], updates = [];
  let sequence = 0, failWrite = false, failVoice = false, cleaned = 0;
  const noop = ()=>{};
  const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes,no)=>{ resolve=yes; reject=no; });
    return {promise,resolve,reject};
  };
  const next = ()=>new Promise(resolve=>setImmediate(resolve));
  const frame = ()=>{
    assert.equal(frames.size,1);
    const fn = [...frames.values()][0];
    frames.clear();
    fn();
  };
  const model = {tracks:[{places:[{start:0,stop:3840}]}],grid:{position:()=>({bar:1}),at:()=>0}};
  const range = {ti:0,pi:0,a:0,b:3840};
  const env = {
    model,songIdentity:1,src:"base",generation:0,ti:0,pi:0,tick:123,loop:true,playing:false,hardware:false,
    alternate:null,listeningRange:null,audition:null,showA:false,ctx:{currentTime:5},
    wakeClock:noop,ChordTap:{end:noop,state:()=>""},$:()=>null,unlock:noop,msg:noop,FeelPanel:{end:noop},soundPicker:{cancelInput:noop},
    requestAnimationFrame(fn){ frames.set(++sequence,fn); return sequence; },
    cancelAnimationFrame(id){frames.delete(id);},
    setInterval(fn){watches.add(fn);return fn;},clearInterval(fn){watches.delete(fn);},
    liveEffects:{finishComparison:noop,plan:p=>p,prepare(plan){
      const job = {...deferred(),plan}; prepared.push(job); return job.promise;
    }},
    soundPreview:{cancel:()=>env.panel.cancel(),loopClip(input,a,b,current,elapsed){
      const job = {...deferred(),input,a,b,current,elapsed}; loops.push(job); return job.promise;
    }},
    update(...args){ updates.push(args); return true; }
  };
  // Only the test gets access to the event handlers. Loading precedes the model.
  vm.runInNewContext(source.replace("return {bind,paint,cancel,selectedRhythm,titles};",`
    globalThis.test = {listen,commit,overlay(el){ghost=el;},init(r){
      selection=r;
      session=openRange(r);
    },get active(){return active;}};
    return {bind,paint,cancel,selectedRhythm,titles};`)+"\nglobalThis.panel=ChordPanel",env);
  assert.deepEqual(Object.keys(env.panel),["bind","paint","cancel","selectedRhythm","titles"]);
  env.ChordFollow = {guess:()=>[],parts:()=>[],change:()=>null};
  env.ChordModel = {
    open:(source,song,range)=>({source,song,range,count:0}),
    preview(s,p){
      if (failVoice) throw Object.assign(Error(),{code:"VOICE"});
      assert.equal(s.source,"base");
      return {plan:p.root,pitches:[55,60,64],removed:[]};
    },
    write(s,p,src){
      if (failWrite) throw Error();
      writes.push([p.root,src]);return "new";
    }
  };
  const {init,listen,commit} = env.test, {cancel} = env.panel;
  const play = root=>listen({root,kind:""});
  const node = ()=>({stops:0,stop(){this.stops++;}});
  init(range);
  for(let i=0;i<100;i++) play(i%12);
  frame();
  assert.deepEqual(prepared.map(x=>x.plan),[3]);
  commit();
  assert.equal(writes.length,0);
  play(4); frame(); play(5); frame();
  assert.equal(prepared.length,1);
  prepared[0].resolve(); await next();
  assert.equal(loops.length,0);
  assert.deepEqual(prepared.map(x=>x.plan),[3,5]);
  prepared.at(-1).resolve(5); await next();
  const old = node();
  play(6); frame();
  assert(!loops[0].current());
  loops[0].resolve(old); await next();
  assert.equal(old.stops,1);
  async function sound() {
    prepared.at(-1).resolve(prepared.at(-1).plan); await next();
    const job = loops.at(-1), n = node();
    assert(job.current());
    assert.deepEqual([job.a,job.b],[0,3840]);
    const elapsed = job.elapsed();
    job.resolve(n); await next();
    return {n,elapsed};
  }
  const first = await sound();
  assert.equal(first.elapsed,0);
  env.ctx.currentTime += 1.25;
  play(7); frame(); commit();
  assert.equal(first.n.stops,0);
  const second = await sound();
  assert.equal(second.elapsed,1.25);
  assert.equal(first.n.stops,1);
  failVoice = true;
  play(8); frame();
  assert.equal(env.test.active.pick.root,7);
  failVoice = false;
  commit(); commit(); cancel();
  assert.equal(second.n.stops,1);
  assert.deepEqual(writes,[[7,"base"]]);
  assert.deepEqual(updates,[["new",true,false]]);
  assert.equal(watches.size,0);
  init(range); play(1); cancel();
  assert.equal(frames.size,0);
  play(2); frame();
  prepared.at(-1).reject(Error()); await next();
  assert(!env.test.active);
  play(3); frame();
  prepared.at(-1).resolve(); await next();
  cancel();
  const late = node();
  loops.at(-1).resolve(late); await next();
  assert.equal(late.stops,1);
  for (const key of ["generation","pi","ti","model","src","playing"]) {
    play(4); frame();
    const {n} = await sound(), before = env[key];
    env[key] = key === "model" ? {} : key === "src" ? "other" : 1;
    commit();
    assert.equal(n.stops,1,key);
    env[key] = before;
  }
  failWrite = true;
  play(6); frame();
  const last = await sound();
  env.test.overlay({replaceChildren(){cleaned++;}});
  commit();
  assert.equal(last.n.stops,1);
  assert.equal(cleaned,1);
  env.test.overlay(null);
  play(3); frame();
  prepared.at(-1).resolve(); await next();
  loops.at(-1).reject(Error()); await next();
  assert(!env.test.active);
  play(2); frame();
  const stopped = await sound();
  env.generation++;
  for (const watch of watches) watch();
  assert.equal(stopped.n.stops,1);
  env.hardware = true;
  play(1);
  assert(!env.test.active);
  assert.equal(updates.length,1);
  assert.equal(watches.size,0);
  assert.equal(frames.size,0);
  assert.equal(env.src,"base");
  console.log("chord-panel model OK");
}

async function screen() {
  if (require("./app.cjs").standalone(module)) return;
  const browser = await require("playwright").chromium.launch({channel:"msedge"});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}});
    await page.goto(require("./app.cjs").url);
    await page.evaluate(()=>{
      const melody = blank.replace("bars 4","bars 4\n    at 0/1 E4:1/4\n    at 1/4 G4:1/4");
      const part = trackText("Track_02").replace("bars 4","bars 1\n    at 0/1 C3:1/2")
        .replace("use part1","use part1\n  at bar 3 use part1");
      if (!update(melody+"\n"+part)) throw Error("fixture");
      select(1,0);
    });
    const source = ()=>page.evaluate(()=>[src,past.length]);
    const before = await source();
    const cell = tick=>page.locator('#chordStrip button[data-at="'+tick+'"]');
    const choices = page.locator("#chordChoices button");
    const ready = ()=>page.waitForFunction(()=>!$("chordAccept").disabled && !!$("chordGhost").children.length);
    const empty = ()=>page.waitForFunction(()=>!$("chordGhost").children.length);
    await page.click("#chordButton");
    await cell(0).click();
    assert.equal(await choices.count(),6);
    assert.match(await page.textContent("#chordNotice"),/このクリップだけ変わります/);
    const labels = ()=>choices.locator("strong").allTextContents();
    const cards = await labels();
    assert.equal(new Set(cards.map(n=>n.match(/^[A-G][#b]?/)[0])).size,6);
    assert.equal(await choices.locator("small").count(),0);
    assert.match(await choices.first().getAttribute("aria-label"),/重なる音　ミ ソ/);
    assert(await choices.first().locator("u").count()>0);
    const background = el=>el.evaluate(b=>getComputedStyle(b).backgroundColor);
    const plain = await background(choices.first());
    await choices.first().hover();
    assert.equal(await background(choices.first()),plain);
    // 選んだ和音が画面の外にあれば、見える所まで動く。
    await page.evaluate(()=>{ $("roll").scrollTop=$("roll").scrollHeight; });
    await choices.nth(1).click(); await ready();
    assert(await page.evaluate(()=>{ const r=$("roll").getBoundingClientRect();
      return [...$("chordGhost").children].every(el=>{ const b=el.getBoundingClientRect(); return b.top>=r.top+25 && b.bottom<=r.bottom; }); }));
    assert.equal(cards[1],"C");
    assert.equal(await page.evaluate(()=>Math.min(...[...$("chordGhost").children].map(el=>
      127-Math.round((parseFloat(el.style.top)-25)/rowHeight)))%12),0);
    const family = page.locator("#chordFamily button");
    assert.deepEqual(await family.allTextContents(),["C","Cmaj7","Cadd9","C6","Csus4","Csus2"]);
    await family.nth(1).click(); await ready();
    assert.equal(await family.nth(1).getAttribute("aria-pressed"),"true");
    assert.equal(await choices.nth(1).getAttribute("aria-pressed"),"true");
    assert.notEqual(await background(choices.nth(1)),plain);
    assert.deepEqual(await labels(),cards);
    await choices.nth(0).click(); await ready();
    await page.keyboard.press("ArrowDown"); await ready();
    assert.equal(await choices.nth(1).getAttribute("aria-pressed"),"true");
    assert.deepEqual(await source(),before);
    await page.keyboard.press("Enter");
    await empty();
    assert.equal((await source())[1],before[1]+1);
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.at),"3840");
    assert(await page.isDisabled("#chordAccept"));
    assert.equal(await choices.count(),6);
    await page.keyboard.press("ArrowDown"); await ready();
    await page.keyboard.press("Escape"); await empty();
    await cell(0).click();
    assert.equal(await cell(0).getAttribute("aria-pressed"),"true");
    assert(await page.evaluate(()=>tr.places[0].clip.notes.length>3 && tr.places[1].clip.notes.length===1));
    await page.evaluate(()=>select(0,0));
    assert.equal(await page.inputValue("#chordGuide"),"1");
    assert(await cell(0).locator("span").textContent());
    await page.selectOption("#chordGuide","-1");
    await page.evaluate(()=>select(1,0));
    await page.keyboard.press("ControlOrMeta+z");
    assert.deepEqual(await source(),before);
    await cell(0).click();
    await choices.first().click(); await ready();
    await page.selectOption("#chordMode","replace"); await ready();
    assert.equal(await page.locator("#chordGhost .cut").count(),1);
    await page.selectOption("#chordMode","add"); await ready();
    assert.equal(await page.locator("#chordGhost .cut").count(),0);
    await page.click("#chordMore summary");
    await page.selectOption("#chordRoot","0");
    await page.selectOption("#chordKind","");
    await page.click("#chordHear"); await ready();
    await page.selectOption("#chordBass","4"); await ready();
    assert.equal(await page.evaluate(()=>Math.min(...[...$("chordGhost").children].map(el=>
      127-Math.round((parseFloat(el.style.top)-25)/rowHeight)))%12),4);
    // 開いた「ほかの和音」と種類は、次の場所でもそのまま使える。
    await page.selectOption("#chordKind","maj7");
    await cell(3840).click();
    assert(await page.locator("#chordMore").evaluate(el=>el.open));
    assert.equal(await page.inputValue("#chordKind"),"maj7");
    await cell(0).click();
    await page.click("#chordHear"); await ready();
    await page.focus("#chordHear");
    await page.keyboard.press("Escape"); await empty();
    assert.deepEqual(await source(),before);
    await page.keyboard.press("Escape");
    assert(await page.isHidden("#chordPanel"));
    // マウスで置いた後は、欄を閉じる前も後もSpaceで再生する。
    await page.click("#chordButton");
    await cell(0).click();
    await choices.first().click(); await ready();
    await page.keyboard.press("Enter"); await empty();
    for (const close of [false,true]) {
      if (close) { await page.keyboard.press("Escape"); assert(await page.isHidden("#chordPanel")); }
      await page.keyboard.press("Space"); await page.waitForFunction(()=>playing);
      await page.keyboard.press("Space"); await page.waitForFunction(()=>!playing);
    }
    // 候補や刻みを試している間のSpaceは、試聴を止める。次のSpaceで曲を再生する。
    {
      const placed=await source();
      for (const pick of [()=>choices.first(),()=>page.locator("#chordFoot .chordRhythm button").nth(1)]) {
        await page.click("#chordButton"); await cell(0).click(); await choices.first().click(); await ready();
        await pick().click(); await ready();
        await page.keyboard.press("Space"); await empty();
        assert.equal(await page.evaluate(()=>!!playing),false);
        assert.equal(await page.textContent("#chordStatus"),"");
        await page.keyboard.press("Space"); await page.waitForFunction(()=>playing);
        await page.keyboard.press("Space"); await page.waitForFunction(()=>!playing);
        assert.deepEqual(await source(),placed);
        await page.click("#chordButton");
      }
      // 選んだ刻みは次にも残るので、後の試験のために戻す。
      await page.click("#chordButton"); await cell(0).click(); await choices.first().click(); await ready();
      await page.locator("#chordFoot .chordRhythm button").first().click(); await ready();
      await page.keyboard.press("Space"); await empty();
      await page.click("#chordButton");
      assert.deepEqual(await source(),placed);
    }
    // Tabで来た時は、Spaceで今のボタンを押す。
    await page.keyboard.press("Shift+Tab"); await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(()=>document.activeElement.id),"chordButton");
    await page.keyboard.press("Space"); assert(await page.isVisible("#chordPanel"));
    await page.click("#chordButton");
    await page.keyboard.press("Control+z");
    assert.deepEqual(await source(),before);
    for (const query of ["和音","コード"]) {
      await page.keyboard.press("ControlOrMeta+k");
      await page.fill("#commandSearch",query);
      await page.locator("#commandList").getByRole("button",{name:"コード",exact:true}).click();
      assert(await page.isVisible("#chordPanel"));
      if (query==="和音") await page.click("#chordButton");
    }
    for (const attr of ["title","aria-label"]) assert.match(await cell(3840).getAttribute(attr),/コードを選ぶ/);
    assert.equal(await cell(3840).textContent(),"コードを選ぶ");
    await page.selectOption("#chordUnit",{index:1});
    assert.equal(await cell(3840).evaluate(el=>el.textContent),await cell(3840).evaluate(el=>parseFloat(el.style.width)<62?"＋":"コードを選ぶ"));
    await page.selectOption("#chordUnit",{index:0});
    await cell(3840).click();
    assert.equal(await page.textContent("#chordNotice"),"");
    await choices.first().dblclick();
    await page.waitForFunction(()=>document.activeElement.dataset.at==="7680");
    assert(await page.evaluate(()=>tr.places.some(q=>q.start===3840 && q.stop===7680 && q.clip.notes.length>=3)));
    await page.evaluate(()=>select(ti,tr.places.findIndex(q=>q.start===3840)));
    await cell(3840).click();
    await choices.nth(1).click(); await ready();
    await page.click("#chordAccept");
    assert.equal(await page.getByText("個別の編集を破棄",{exact:true}).count(),0);
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    assert.deepEqual(await source(),before);
    await page.click("#feel");
    // 二回目の取り消しでクリップが一つ減り、選択は3小節目へ移っている。
    await page.evaluate(()=>{ select(ti,0); $("roll").scrollLeft=0; });
    await cell(0).click();
    await choices.first().click(); await ready();
    for (const width of [1366,980]) for (const theme of ["urban","indigo","fire","moon"]) {
      await page.setViewportSize({width,height:800});
      await page.evaluate(t=>{
        if (t==="urban") delete document.documentElement.dataset.theme;
        else document.documentElement.dataset.theme=t;
      },theme);
      await page.waitForFunction(()=>document.querySelector("#chordPanel").classList.contains("narrow")===
        (innerWidth<=980 || $("chordPanel").clientWidth<760));
      const tag = theme+" "+width;
      const m = await page.evaluate(()=>{
        const root = $("chordPanel"), cards = $("chordChoices");
        const ctx = document.createElement("canvas").getContext("2d",{willReadFrequently:true});
        function light() {
          return ctx.getImageData(0,0,1,1).data.slice(0,3).reduce((v,x,i)=>{
            const n = x/255;
            return v+[.2126,.7152,.0722][i]*(n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
          },.05);
        }
        function contrast(el) {
          const layers = ["white"];
          for (let p=el;p;p=p.parentElement) layers.splice(1,0,getComputedStyle(p).backgroundColor);
          for (const color of layers) { ctx.fillStyle=color; ctx.fillRect(0,0,1,1); }
          const bg = light();
          ctx.fillStyle=getComputedStyle(el).color;
          ctx.fillRect(0,0,1,1);
          const ratio=light()/bg;
          return [el.textContent,Math.max(ratio,1/ratio)];
        }
        return {
          colors:[...root.querySelectorAll("#chordChoices button,#chordChoices button > *,#chordFamily button,#chordStrip button")].map(contrast),
          heights:[...cards.children].map(b=>b.getBoundingClientRect().height),
          roll:$("roll").clientHeight,h:root.clientHeight,w:root.clientWidth,scroll:root.scrollWidth,
          columns:getComputedStyle(cards).gridTemplateColumns.split(" ").length,
          rows:new Set([...$("chordFamily").children].map(b=>b.offsetTop)).size
        };
      });
      for (const [name,ratio] of m.colors) assert(ratio>=4.5,tag+" contrast "+name+" "+ratio);
      m.heights.forEach((h,i)=>assert(h>=44,tag+" button "+i+" height "+h));
      const minimum = await page.evaluate(()=>$("chordPanel").classList.contains("small") ? 25+3*rowHeight : 160);
      assert(m.roll>=minimum,tag+" roll height "+m.roll);
      assert(m.h>80,tag+" panel height "+m.h);
      assert(m.scroll<=m.w,tag+" scrollWidth "+m.scroll+" clientWidth "+m.w);
      assert.equal(m.columns,m.w<600?3:6,tag+" columns "+m.columns);
      assert.equal(m.rows,1,tag+" family rows "+m.rows);
    }
    await page.keyboard.press("Escape"); await empty();
    await page.click("#chordButton");
    await page.evaluate(()=>{
      if (!update(blank+Array.from({length:10},(_,i)=>"\n"+trackText("Lane_"+i)).join(""))) throw Error("lanes");
      select(10,0);
      $("timeline").scrollTop=0;
    });
    await page.click("#chordButton");
    const visible = ()=>page.waitForFunction(()=>{
      const timeline=$("timeline"), row=$("arr").querySelectorAll(".lane")[ti].getBoundingClientRect();
      const top=timeline.getBoundingClientRect().top+timeline.clientTop;
      const start=top+$("arr").querySelector(".ruler").offsetHeight, bottom=top+timeline.clientHeight;
      // 一段より低い表示では、名前のある上端がそろう。
      if (row.height>bottom-start) return Math.abs(row.top-start)<=1;
      return row.top>=start && row.bottom<=bottom+1;
    });
    await visible();
    await page.setViewportSize({width:980,height:760});
    await visible();
    await page.evaluate(()=>$("timeline").scrollTop=0);
    await page.setViewportSize({width:980,height:800});
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    assert.equal(await page.evaluate(()=>$("timeline").scrollTop),0);
    await cell(0).click();
    for (let bar=1;bar<=4;bar++) {
      await page.keyboard.press("ArrowDown"); await ready();
      await page.keyboard.press("Enter"); await empty();
      assert.equal(await page.evaluate(()=>+document.activeElement.dataset.at),Math.min(bar,3)*3840);
    }
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>tr.places[0].clip.notes.length),9);
    await page.reload();
    await page.evaluate(()=>{
      const part = trackText("Chords").replace("bars 4","bars 4"+[0,1,2,3].map(bar=>
        ["C3","E3","G3"].map(p=>"\n    at "+bar+"/1 "+p+":1/1").join("")).join(""));
      if (!update(blank+"\n"+part)) throw Error("chords");
      select(1,0);
    });
    const heights = ()=>page.evaluate(()=>["timeline","roll","chordPanel"].map(id=>$(id).clientHeight));
    const settle = ()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    const hit = async locator=>locator.evaluate(b=>{
      const r=b.getBoundingClientRect(), p=$("chordPanel").getBoundingClientRect();
      if (b.closest("#chordChoices") && r.bottom>$("chordFoot").getBoundingClientRect().top) return false;
      return r.top>=p.top && r.bottom<=p.bottom && r.left>=p.left && r.right<=p.right &&
        b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    });
    for (const [width,height] of [[980,700],[1280,720],[1440,900]]) {
      await page.setViewportSize({width,height});
      await settle();
      const closed=await heights();
      await page.click("#chordButton");
      await cell(0).click();
      await settle();
      assert.equal(await choices.count(),6);
      const accept=page.locator("#chordAccept"), back=page.locator("#chordBack");
      const rhythms=page.locator("#chordFoot [data-rhythm]");
      assert.equal(await rhythms.count(),7);
      for (const button of [...await choices.all(),...await rhythms.all(),accept,back]) assert(await hit(button),width+" before scrolling");
      for (let i=0;i<6;i++) {
        const button=choices.nth(i);
        assert(await hit(button),width+" choice "+i);
        assert(await button.evaluate(b=>b.offsetHeight)>=(width===1440?44:28));
        await button.click(); await ready();
        assert.equal(await button.getAttribute("aria-pressed"),"true");
        assert(await hit(accept) && await hit(back),width+" actions");
      }
      assert(await page.evaluate(()=>{
        const roll=$("roll"), top=roll.getBoundingClientRect().top;
        return roll.clientHeight>=25+3*rowHeight && [...$("chordGhost").children].some(el=>{
          const r=el.getBoundingClientRect();
          return r.top>=top+25 && r.bottom<=top+roll.clientHeight+1;
        });
      }),width+" preview");
      await back.click(); await empty();
      const rhythm=id=>page.locator('#chordFoot [data-rhythm="'+id+'"]');
      const previous=await source();
      const tap=page.locator("#chordTap");
      assert(await tap.isEnabled());
      await tap.click();
      assert.equal(await tap.getAttribute("aria-pressed"),"true");
      await page.keyboard.press("Escape");
      assert.equal(await tap.getAttribute("aria-pressed"),"false");
      assert.deepEqual(await source(),previous);
      // 数えの後に二度叩く。高さの違う鍵でも、その場所の和音が入る。
      const chordNotes=()=>page.evaluate(()=>tr.places[0].clip.notes.map(n=>[n.pitch,n.start,n.len]));
      const whole=await chordNotes();
      await tap.click();
      await page.waitForFunction(()=>playing && anchor!=null && ctx.currentTime>anchor+.3);
      for (const key of ["a","j"]) {
        await page.keyboard.down(key);
        await page.waitForTimeout(150);
        await page.keyboard.up(key);
        await page.waitForTimeout(250);
      }
      await tap.click();
      assert.equal(await page.evaluate(()=>playing),false);
      const tapped=await chordNotes(), first=tapped.filter(n=>n[1]<3840);
      const old=whole.filter(n=>n[1]<3840).map(n=>n[0]).sort();
      const starts=[...new Set(first.map(n=>n[1]))];
      assert.equal(starts.length,2);
      for (const at of starts) assert.deepEqual(first.filter(n=>n[1]===at).map(n=>n[0]).sort(),old);
      assert(first.every(n=>n[2]>0 && n[1]+n[2]<=(n[1]===Math.min(...starts) ? Math.max(...starts) : 3840)));
      assert.deepEqual(tapped.filter(n=>n[1]>=3840),whole.filter(n=>n[1]>=3840));
      await page.click("#undo");
      assert.equal((await source())[0],previous[0]);
      await page.click("#redo");
      assert.deepEqual(await chordNotes(),tapped);
      await page.click("#undo");
      await cell(0).click();
      await rhythm("eighth").click();
      assert.equal((await source())[1],previous[1]+1);
      assert.equal(await page.evaluate(()=>tr.places[0].clip.notes.length),33);
      const saved=(await source())[0];
      await page.click("#chordButton");
      await page.evaluate(text=>{ if (!update(text,false)) throw Error("reopen"); select(1,0); },saved);
      await page.click("#chordButton");
      await cell(0).click();
      assert.equal(await rhythm("eighth").getAttribute("aria-pressed"),"true");
      await rhythm("hold").click();
      assert.equal(await page.evaluate(()=>tr.places[0].clip.notes.length),12);
      await page.keyboard.press("ControlOrMeta+z");
      await page.keyboard.press("ControlOrMeta+z");
      assert.deepEqual(await source(),previous);
      await cell(0).click();
      await choices.first().click(); await ready();
      await rhythm("quarter").click(); await ready();
      assert.equal(await page.locator("#chordGhost i:not(.cut)").count(),12);
      const history=(await source())[1];
      await accept.click(); await empty();
      assert.equal((await source())[1],history+1);
      await choices.first().click(); await ready();
      assert.equal(await rhythm("quarter").getAttribute("aria-pressed"),"true");
      await page.click("#chordButton");
      await page.click("#chordButton");
      await cell(3840).click();
      await choices.first().click(); await ready();
      assert.equal(await rhythm("quarter").getAttribute("aria-pressed"),"true");
      await page.click("#chordButton");
      await settle();
      assert.deepEqual(await heights(),closed,width+" restore");
      await page.keyboard.press("ControlOrMeta+z");
    }
  } finally { await browser.close(); }
}
(async()=>{ await modelOnly(); if(!process.argv.includes("--model-only")) await screen(); })().catch(e=>{console.error(e);process.exitCode=1;});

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
    model,src:"base",generation:0,ti:0,pi:0,tick:123,loop:true,playing:false,hardware:false,
    alternate:null,listeningRange:null,audition:null,showA:false,ctx:{currentTime:5},
    $:()=>null,unlock:noop,msg:noop,FeelPanel:{end:noop},soundPicker:{cancelInput:noop},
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
  vm.runInNewContext(source.replace("return {bind,paint,cancel};",`
    globalThis.test = {listen,commit,overlay(el){ghost=el;},init(r){
      selection=r;
      session=openRange(r);
    },get active(){return active;}};
    return {bind,paint,cancel};`)+"\nglobalThis.panel=ChordPanel",env);
  assert.deepEqual(Object.keys(env.panel),["bind","paint","cancel"]);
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
    await choices.nth(0).click(); await ready();
    await page.keyboard.press("ArrowDown"); await ready();
    assert.equal(await choices.nth(1).getAttribute("aria-pressed"),"true");
    assert.deepEqual(await source(),before);
    await page.keyboard.press("Enter");
    await empty();
    assert.equal((await source())[1],before[1]+1);
    assert(await page.evaluate(()=>tr.places[0].clip.notes.length>3 && tr.places[1].clip.notes.length===1));
    await page.evaluate(()=>select(0,0));
    assert.equal(await page.inputValue("#chordGuide"),"1");
    assert(await cell(0).locator("span").textContent());
    await page.selectOption("#chordGuide","-1");
    await page.evaluate(()=>select(1,0));
    await page.keyboard.press("Control+z");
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
    await page.focus("#chordHear");
    await page.keyboard.press("Escape"); await empty();
    assert.deepEqual(await source(),before);
    await page.keyboard.press("Escape");
    assert(await page.isHidden("#chordPanel"));
    for (const query of ["和音","コード"]) {
      await page.keyboard.press("Control+k");
      await page.fill("#commandSearch",query);
      await page.locator("#commandList").getByRole("button",{name:"和音",exact:true}).click();
      assert(await page.isVisible("#chordPanel"));
      if (query==="和音") await page.click("#chordButton");
    }
    await cell(3840).click();
    assert.match(await page.textContent("#chordNotice"),/この場所にクリップを作ります/);
    await choices.first().click(); await ready();
    await page.click("#chordAccept");
    assert(await page.evaluate(()=>tr.places.some(q=>q.start===3840 && q.stop===7680 && q.clip.notes.length>=3)));
    await page.keyboard.press("Control+z");
    assert.deepEqual(await source(),before);
    await page.click("#feel");
    await cell(0).click();
    for (const width of [1366,980]) for (const theme of ["urban","indigo","fire","moon"]) {
      await page.setViewportSize({width,height:800});
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      await page.waitForFunction(()=>document.querySelector("#chordPanel").classList.contains("narrow")===
        (innerWidth<=980 || $("chordPanel").clientWidth<760));
      assert(await page.evaluate(()=>{
        const root = $("chordPanel"), button = $("chordChoices").firstElementChild;
        const css = getComputedStyle(button);
        const light = color=>color.match(/[0-9]+/g).slice(0,3).reduce((v,x,i)=>{
          const n = x/255;
          return v+[.2126,.7152,.0722][i]*(n<=.04045?n/12.92:((n+.055)/1.055)**2.4);
        },.05);
        const ratio = light(css.color)/light(css.backgroundColor);
        return Math.max(ratio,1/ratio)>=4.5 && button.offsetHeight>=44 &&
          root.scrollWidth<=root.clientWidth && root.clientHeight>80 && $("roll").clientHeight>=160 &&
          getComputedStyle($("chordChoices")).gridTemplateColumns.split(" ").length===
            (root.classList.contains("narrow")?2:3);
      }),theme+" "+width);
    }
  } finally { await browser.close(); }
}
(async()=>{ await modelOnly(); if(!process.argv.includes("--model-only")) await screen(); })().catch(e=>{console.error(e);process.exitCode=1;});

const assert=require("node:assert/strict");
const fs=require("node:fs"), vm=require("node:vm");
function transformOnly() {
  const studio=fs.readFileSync("src/studio.js","utf8");
  const source=studio.slice(studio.indexOf("const placeDefaults"),studio.indexOf("function clipDrop"))+
    studio.slice(studio.indexOf("function transformPanel"),studio.indexOf("function modulationPanel"));
  const text="  at bar 1 use beat  scale=150 swing=60 seed=7 borrow=Kit%2Fhat feelMap=1,0 /* reverse=1 */ // velocity=40";
  const fields={}, actions={}, writes=[], previews=[];
  const nodes={studio:{},transforms:{append(){},closest(){return null;}},hearTransform:{getAttribute(){return "false";}}};
  const context={
    p:{row:0,scale:150,clip:{notes:[{pitch:62}]}},model:{lines:[text]},src:text,playing:false,
    $:id=>nodes[id],panel(){},click:(id,fn)=>actions[id]=fn,label:n=>"note"+n,finishPanelEdit(){},
    Option:function(name,value){this.name=name;this.value=value;},
    document:{createElement(){return {add(){},append(){},reportValidity:()=>true,set id(k){fields[k]=this;}};}},
    FeelPanel:{transform:n=>previews.push(n),end(){}},update:n=>writes.push(n)
  };
  vm.runInNewContext(source+"\ntransformPanel()",context);
  assert.deepEqual(Object.keys(fields),["place_transpose","place_scale","place_velocity","place_invert","place_reverse"]);
  assert.equal(fields.place_scale.value,66.667);
  actions.commitTransform();
  assert.deepEqual(writes,[]);
  fields.place_scale.value="200";
  fields.place_transpose.value="3";
  fields.place_reverse.checked=true;
  actions.hearTransform();
  assert.deepEqual(writes,[]);
  actions.commitTransform();
  assert.deepEqual(writes,previews);
  assert.equal(writes[0],text.replace("scale=150","scale=50").replace(" /*"," transpose=3 reverse=1 /*"));
  actions.clearTransform();
  assert.equal(writes[1],text.replace(" scale=150",""));
}
async function modelOnly() {
  transformOnly();
  let frame, calls=[], writes=[], news=[], heard=[], stopped=0, messages=[], fail=false;
  const r={ti:0,pi:0}, other={ti:0,pi:1};
  const song={plan:{},tracks:[{places:[{start:100,stop:200},{}]}]};
  const notes=[{start:120,len:60},{start:300,len:90}];
  const boxes=[{start:108,len:42},{start:300,len:90,muted:true}];
  const FeelModel={
    open(source,refs,song) {
      if (!refs.length) throw Object.assign(Error(),{code:"EMPTY"});
      if (refs.some(x=>x.pi===2)) throw Object.assign(Error(),{code:"LOCKED"});
      return {source,refs,song};
    },
    read(s,r) { return {values:{tight:100,bounce:r.pi,scatter:0},legacy:{},hasPlayed:!r.pi}; },
    preview(s,patch) {
      if (fail) throw Error();
      calls.push(patch);
      return {plan:patch,boxes:new Map([["0/0",boxes]])};
    },
    boxes:()=>notes,
    write(s,patch) { writes.push(patch); return s.source+JSON.stringify(patch); }
  };
  const env={FeelModel,src:"song",model:song,ti:0,pi:0,playing:false,generation:0,
    hardware:false,drumRows:null,alternate:null,listeningRange:null,audition:null,showA:false,
    ctx:{currentTime:0},unlock(){},$:()=>null,msg:x=>messages.push(x),
    setInterval(){},clearInterval(){},requestAnimationFrame:f=>(frame=f,1),cancelAnimationFrame:()=>frame=null,
    update(...args){news.push(args);return true;},songLanes:{preview(){},box(){}},
    soundPreview:{cancel(){},async loopClip(input,lo,hi,valid){
      assert.deepEqual([lo,hi],[100,200]);
      if(valid()) heard.push(input);
      return {stop(){stopped++;}};
    }},
    liveEffects:{finishComparison(){},plan:x=>x,prepare:x=>x,adopt(){calls.push("adopt");},
      audition(plan,input,done){if(plan){heard.push(plan);done(true);}}}
  };
  const api=vm.runInNewContext(fs.readFileSync("src/feel-panel.js","utf8")
    .replace("return {bind,paint,begin,listen,end,transform}","return {bind,paint,begin,listen,end,transform,state,reason}")+"\nFeelPanel",env);
  const layer={children:notes.map(n=>({style:{width:n.len*2+"px",translate:"",opacity:""}}))};
  const before=JSON.stringify(layer);
  api.paint(layer,song,r,notes,2);
  assert.equal(JSON.stringify(layer),before);
  const info=api.state(FeelModel.open("",[r,other],song));
  assert(info.mixed("bounce") && !info.mixed("tight") && info.played);
  assert(!api.state(FeelModel.open("",[other],song)).played);
  assert.throws(()=>api.begin([]),e=>api.reason(e)==="クリップを選んでください");
  assert.throws(()=>api.begin([r,{ti:0,pi:2}]),e=>api.reason(e)==="このクリップは変更できません。別のクリップを選んでください");
  api.begin([r]);
  for(let i=0;i<40;i++) api.listen({tight:i});
  const last=api.listen({tight:40});
  frame(); await last;
  assert.deepEqual(calls,[{tight:40}]);
  assert.deepEqual(heard,calls);
  assert.equal(layer.children[0].style.translate,"-24px");
  assert.equal(layer.children[0].style.width,"84px");
  assert.equal(layer.children[1].style.opacity,".35");
  assert.equal(news.length,0);
  await api.end(false);
  assert.equal(JSON.stringify(layer),before);
  assert.equal(stopped,1);
  assert.equal(writes.length,0);
  api.begin([r,other]); api.listen({bounce:27}); await api.end(true); await api.end(true);
  assert.deepEqual(writes,[{bounce:27}]);
  assert.deepEqual(news,[['song{"bounce":27}',true,true]]);
  let release;
  env.liveEffects.prepare=()=>new Promise(resolve=>release=resolve);
  api.begin([r]); api.listen({bounce:1}); frame();
  env.liveEffects.prepare=x=>x;
  api.listen({bounce:2}); frame();
  const latest=api.listen({bounce:3}); frame();
  release("old"); await latest;
  assert.deepEqual(heard,[{tight:40},{bounce:3}]);
  env.src="different"; await api.end(true);
  env.src="song"; api.begin([r]); api.listen({scatter:10}); env.model={...song}; await api.end(true);
  env.model=song; api.begin([r]); api.listen({scatter:20}); env.pi=1; await api.end(true);
  env.pi=0; fail=true;
  api.begin([r]); api.listen({scatter:30}); frame(); await api.end(true);
  fail=false;
  env.liveEffects.prepare=async()=>{throw Error();};
  api.begin([r]); const failed=api.listen({scatter:40}); frame(); await failed;
  assert.equal(messages.length,2);
  assert.equal(news.length,1);
  env.liveEffects.prepare=x=>x; env.playing=true;
  api.begin([r]); const live=api.listen({bounce:80}); frame(); await live; await api.end(true);
  assert.equal(calls.at(-1),"adopt");
  assert.equal(news.length,2);
  console.log("feel-panel model OK");
}

// Browser draft. Deliberately separate from the DOM-free contract checks.
async function screen() {
  if(require("./app.cjs").standalone(module)) return;
  const browser=await require("playwright").chromium.launch({channel:"msedge"});
  try {
    const page=await browser.newPage();
    await page.goto(require("./app.cjs").url);
    await page.evaluate(()=>{
      update(blank.replace("bars 4","bars 4\n at 1/8 D4:1/8(played=24)"));
      select(0,0);
      if(!loop) $("loop").click();
    });
    await page.check("#playIn");
    await page.click("#play");
    await page.waitForFunction(()=>playing && anchor!=null && ctx.currentTime>anchor);
    for(let i=0;i<8;i++) {
      await page.keyboard.press("a");
      await page.waitForTimeout(250);
    }
    await page.click("#play");
    assert(await page.evaluate(()=>p.clip.notes.length>=9));
    await page.click("#feel");
    const source=()=>page.evaluate(()=>src);
    const before=await source();
    await page.focus("#feel_tight");
    await page.keyboard.down("Home");
    await page.waitForTimeout(400);
    assert.equal(await source(),before);
    await page.keyboard.up("Home");
    assert.notEqual(await source(),before);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await source(),before);
    // 矢印キーを続けて押した分は、一回で元に戻る。
    for(let i=0;i<5;i++) await page.press("#feel_bounce","ArrowRight");
    assert.equal(await page.evaluate(()=>p.bounce),5);
    await page.press("#feel_tight","Home");
    // ドラムの打音は、ずらしても一マス分の幅でつかめる。
    if(await page.evaluate(()=>!!drumRows)) assert(await page.evaluate(()=>
      [...document.querySelectorAll("#noteLayer .note")].every(e=>Math.abs(e.offsetWidth-step()*zoom/960)<1.5)));
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await source(),before);
    await page.selectOption("#feel_division","16");
    await page.press("#feel_bounce","End");
    await page.press("#feel_scatter","End");
    assert(await page.evaluate(()=>p.division===16 && p.bounce===100 && p.scatter===100));
    await page.click("#feelRoll");
    const changed=await source();
    await page.click("#feelTake");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    assert.equal(await source(),changed);
    await page.click("#feelTake");
    await page.hover("#feelOption1");
    await page.click("#feelOption1");
    assert.match(await source(),/feelMap=/);
    await page.click("#feel");
    await page.click("#feel");
    assert.equal(await page.inputValue("#feel_bounce"),"100");
    // 混在している時は、見えている値と同じ所を押しても、選んだクリップが全部その値になる。
    const single=await source();
    await require("./menu.cjs").press(page,"add");
    const clips=page.locator("#arr .clip");
    await clips.first().click({position:{x:60,y:28}});
    await clips.last().click({position:{x:60,y:28},modifiers:["Shift"]});
    assert.equal(await page.textContent("#mixed_bounce"),"混在");
    await page.press("#feel_bounce","End");
    assert.deepEqual(await page.evaluate(()=>[model.tracks[0],model.tracks.at(-1)].map(t=>t.places[0].bounce)),[100,100]);
    assert.equal(await page.textContent("#mixed_bounce"),"");
    await page.click("#undo");
    // つまみの塗りも、元に戻した値に合う。
    assert.equal(await page.evaluate(()=>$("feel_bounce").style.getPropertyValue("--fill")),
      await page.inputValue("#feel_bounce")+"%");
    await page.click("#undo");
    assert.equal(await source(),single);
    await page.evaluate(()=>update(src.replace("use part1","use part1 swing=60 timing=12 seed=7")));
    await require("./menu.cjs").press(page,"transform");
    await page.fill("#place_scale","200");
    await page.fill("#place_transpose","2");
    const prior=await source();
    await page.click("#hearTransform");
    assert.equal(await source(),prior);
    await page.click("#commitTransform");
    assert(await page.evaluate(()=>p.scale===50 && p.transpose===2 && p.swing===60 && p.seed===7));
    await require("./menu.cjs").press(page,"transform");
    await page.click("#clearTransform");
    assert(await page.evaluate(()=>!p.transpose && (p.scale??100)===100 && p.swing===60 && p.seed===7 && p.feelMap.length));
    await page.locator("#feelOld button").filter({hasText:"はねる"}).click();
    assert(await page.evaluate(()=>p.swing==null && p.timing===12 && p.seed===7));
    for(const width of [1366,980]) for(const theme of ["urban","indigo","fire","moon"]) {
      await page.setViewportSize({width,height:800});
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      // 窓の大きさを変えた後の並べ直しは、次の描画で行われる。
      await page.waitForFunction(()=>{
        const panel=$("feelPanel"), rect=panel.getBoundingClientRect();
        return panel.scrollWidth<=panel.clientWidth && rect.right<=innerWidth &&
          rect.bottom<=$("roll").getBoundingClientRect().top && $("roll").clientHeight>0 &&
          $("timeline").clientHeight>0 && document.body.scrollHeight<=innerHeight;
      },null,{timeout:3000}).catch(()=>assert.fail(theme+" "+width));
    }
  } finally { await browser.close(); }
}
(async()=>{ await modelOnly(); if(!process.argv.includes("--model-only")) await screen(); })().catch(e=>{console.error(e);process.exitCode=1;});

const assert=require("node:assert/strict");
const fs=require("node:fs");
const read=name=>fs.readFileSync("src/"+name+".js","utf8");
const files=["feel-model","language","pattern","functions","model","volume-move","volume-line","bar-names","note-tools"];
const {parse,blank,noteText,timeline,placedNotes,NoteTools:T,FeelModel:F}=Function(files.map(read).join("\n")+
  "\nreturn {parse,blank,noteText,timeline,placedNotes,NoteTools,FeelModel}")();
const fixture=(tight,scale)=>"tempo_at 960 850000\n"+blank.replace("bars 4",
  "bars 4\n    at 480/3840 C4:1/8(vel=65,offset=-14ms,played=48)"+
  "\n    at 960/3840 E4:1/8(vel=85,played=-40)\n    at 1440/3840 G4:1/8(vel=105)").
  replace("use part1","use part1 tight="+tight+" scale="+scale);
const ref={ti:0,pi:0};
async function modelOnly() {
  // Exercise capture cleanup with an event target and no browser.
  for(const action of ["escape","blur","lost","changed","commit"]) {
    const handlers={}, el={style:{cssText:""},firstChild:{},isConnected:true,
      setPointerCapture(){},hasPointerCapture:()=>false,
      ownerDocument:{defaultView:{addEventListener(k,fn){handlers[k]=fn;},removeEventListener(k){delete handlers[k];}}}};
    const n={pitch:60,vel:72,start:0,len:480}, writes=[];
    const setup=Function("el","n","writes","noteText",read("note-tools")+`
      let model={},p={},c={},src="test",cancelNoteDrag,onlyHere=false,showA=false,original=null;
      const gridNotes=[n],selectedNotes=()=>gridNotes,rowHeight=20,gridShift=()=>0,gridLabel=String,$=()=>({children:[el]}),primaryModifier=()=>false;
      function batchNotes(items,fn){writes.push(items.map(fn));}
      function preview(){}
      NoteTools.drag({pointerId:1,target:el,clientX:0,clientY:0},el,n,1,240,3840);
      return ()=>{model={};};`);
    el.querySelector=()=>null;
    const change=setup(el,n,writes,noteText);
    el.onpointermove({pointerId:1,clientX:250,clientY:20});
    assert.equal(el.style.left,"294px");
    assert.equal(writes.length,0);
    if(action==="escape") handlers.keydown({key:"Escape",preventDefault(){},stopPropagation(){}});
    if(action==="blur") handlers.blur();
    if(action==="lost") el.onlostpointercapture();
    if(action==="changed") change();
    el.onpointerup?.({pointerId:1});
    assert.equal(el.onpointerup,null);
    assert.equal(writes.length,action==="commit"?1:0);
    assert.deepEqual(handlers,{});
  }
  for(const dx of [-24,-900,24,null]) {
    const beat=parse(blank.replace("Piano","Drums").replace("bars 4",
      "bars 4\n    at 1/8 C2:1/16\n    at 1/4 F#2:1/16"));
    const events={}, writes=[], heard=[];
    const run=Function("model","timeline","placedNotes","FeelModel","noteText","events","writes","heard",
      read("note-tools")+`
      const p=model.tracks[0].places[0],gridClip=p.clip,gridNotes=gridClip.notes;
      const primaryModifier=()=>false;let cancelNoteDrag,onlyHere=false,showA=false,src="";
      const win={addEventListener(k,f){events[k]=f},removeEventListener(k){delete events[k]}};
      const children=gridNotes.map(n=>({style:{left:n.start+54+"px",top:"30px"},isConnected:true,
        querySelector:()=>null,ownerDocument:{defaultView:win},setPointerCapture(){},hasPointerCapture:()=>false}));
      const $=()=>({children}),selectedNotes=()=>gridNotes,preview=p=>heard.push(p),gridShift=()=>0,gridLabel=String;
      function batchNotes(items,fn){writes.push(items.map(fn))}
      const el=children[0];
      NoteTools.drag({target:el,altKey:true,clientX:0,clientY:0},el,gridNotes[0],1,240,15360,true);
      return children;`);
    const [hit,second]=run(beat,timeline,placedNotes,F,noteText,events,writes,heard);
    hit.onpointermove({clientX:dx??24,clientY:100});
    assert.equal(second.style.top,"30px");
    assert.equal(heard.length,0);
    if(dx===null) events.keydown({key:"Escape",preventDefault(){},stopPropagation(){}});
    hit.onpointerup?.({});
    assert.deepEqual(heard,dx===null?[]:[36]);
    assert.equal(writes.length,dx===null?0:1);
    if(dx!==null) {
      const ms=Math.round(Math.sign(dx)*timeline(beat.plan).seconds(24)*1000);
      assert.deepEqual(writes[0].map(n=>[n.pitch,n.start,n.offsetMs]),dx===-900?
        [[36,0,0],[42,480,0]]:[[36,480,ms],[42,960,ms]]);
    }
  }
  const song=parse(fixture(50,150)), clip=song.tracks[0].places[0].clip, notes=clip.notes;
  assert.deepEqual(T.ramp(notes,110,60).map(n=>n.vel),[110,85,60]);
  assert.deepEqual(T.velocities(notes,60).map(n=>n.vel),[87,107,127]);
  assert.deepEqual(T.velocities(notes,-90).map(n=>n.vel),[1,21,41]);
  assert.deepEqual(T.octave(notes,1).map(n=>n.pitch),[72,76,79]);
  assert.equal(T.octave([...notes,{pitch:116}],1),null);
  assert.equal(T.octave([...notes,{pitch:11}],-1),null);
  assert(T.intersects({left:0,right:10,top:0,bottom:10},{left:9.9,right:20,top:9,bottom:20}));
  assert(!T.intersects({left:0,right:10,top:0,bottom:10},{left:11,right:20,top:9,bottom:20}));
  const picked=[notes[0],notes[2]];
  const heard=T.excerpt(song,ref,clip,picked,picked);
  assert.deepEqual(heard.notes,song.plan.notes.filter(n=>n.pitch!==64));
  assert.deepEqual(T.excerpt(song,ref,clip,[notes[1]],[notes[1]]).notes,[song.plan.notes[1]]);
  assert.deepEqual(T.excerpt(song,ref,clip,picked,T.ramp(picked,31,97)).notes.map(n=>n.vel),[31,97]);
  assert.deepEqual(song.plan,parse(fixture(50,150)).plan);
  const long=parse(fixture(0,100).replace("played=48","played=4000"));
  const placed=long.tracks[0].places[0];
  const snapped=T.freeMove(placed,long.bar,timeline(long.plan),new Map([[0,729]]),240).get(0);
  assert.deepEqual([snapped.start,snapped.offsetMs,snapped.played],[720,0,4000]);
  const app=read("app"), fields={noteLength:{value:"grid"}};
  const length=Function("$","step",app.slice(app.indexOf("function inputLength"),app.indexOf("function rememberLength"))+"return inputLength")(id=>fields[id],()=>160);
  assert.equal(length(),160);
  fields.noteLength.value="320";
  assert.equal(length(),320);
  let seed=150;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for (let i=0;i<1000;i++) {
    const tight=[0,50,100][i%3], scale=[50,100,150,200][Math.floor(i/3)%4];
    const source=fixture(tight,scale), before=parse(source), q=before.tracks[0].places[0];
    const tm=timeline(before.plan), target=960/q.factor+Math.round(random()*540-270);
    const grid=[160,240,320][i%3], index=i%2, n=q.clip.notes[index];
    const next=T.freeMove(q,before.bar,tm,new Map([[index,target]]),grid).get(index);
    assert.equal(next.start,Math.round(target/grid)*grid);
    assert.equal(next.played,n.played);
    const lines=before.lines.slice();
    lines[n.row]="    "+noteText(next);
    const after=parse(lines.join("\n")), sound=after.plan.notes[index];
    const pos=F.boxes(after,ref)[index].start;
    assert.equal(pos,(sound.start-q.start)/q.factor);
    assert(Math.abs(tm.seconds(sound.start)-tm.seconds(q.start+target*q.factor))<=.0011);
    const base=q.start+Math.round((next.start+n.played*(100-tight)/100)*q.factor);
    assert.equal(next.offsetMs,Math.round((tm.seconds(q.start+target*q.factor)-tm.seconds(base))*1000));
    const rest=plan=>({...plan,notes:plan.notes.filter((_,j)=>j!==index)});
    assert.deepEqual(rest(after.plan),rest(before.plan));
  }
  console.log("note-tools OK (1000 seeded edits)");
}
async function screen() {
  if(require("./app.cjs").standalone(module)) return;
  const browser=await require("playwright").chromium.launch({channel:"msedge"});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:900}});
    await page.goto(require("./app.cjs").url);
    await page.evaluate(()=>{
      const render=soundPreview.loopClip;
      window.noteSamples=[];
      soundPreview.loopClip=async(...args)=>{
        const node=await render(...args);
        if(node) window.noteSamples.push({from:args[1],to:args[2],duration:node.buffer.duration});
        return node;
      };
    });
    const rendered=async action=>{
      const count=await page.evaluate(()=>window.noteSamples.length);
      await action();
      await page.waitForFunction(i=>window.noteSamples.length>i && window.noteSamples.at(-1).duration>0,count);
    };
    const source=()=>page.evaluate(()=>src);
    const load=async text=>page.evaluate(text=>{
      stop();
      if(!update(text)) throw Error("fixture");
      select(0,0);
      zoom=100; rowHeight=16; draw();
      $("roll").scrollTo(0,drumRows?0:58*rowHeight);
    },text);
    const point=(at,pitch)=>page.evaluate(([at,pitch])=>{
      const r=$("grid").getBoundingClientRect();
      return [r.left+54+at*zoom/960,r.top+25+(pitchRow(pitch)+.5)*rowHeight];
    },[at,pitch]);
    const chosen=()=>page.evaluate(()=>selectedNotes().map(n=>n.pitch));
    const drag=async (a,b,modifier,cancel=false)=>{
      if(modifier) await page.keyboard.down(modifier);
      await page.mouse.move(...a); await page.mouse.down();
      await page.mouse.move(...b,{steps:5});
      if(cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
      if(modifier) await page.keyboard.up(modifier);
    };
    const base=fixture(50,150);
    await load(base);
    await drag(await point(400,61),await point(500,59));
    assert.deepEqual(await chosen(),[60]);
    await drag(await point(920,65),await point(1100,63),"Shift");
    assert.deepEqual(await chosen(),[60,64]);
    await drag(await point(1200,68),await point(1500,66),null,true);
    assert.deepEqual(await chosen(),[60,64]);
    assert.equal(await source(),base);
    await page.click("#play");
    await page.waitForFunction(()=>playing);
    await rendered(()=>page.click("#hearNotes"));
    await page.waitForFunction(()=>!playing && $("hearNotes").textContent==="試聴を止める");
    await page.click("#hearNotes");
    assert.deepEqual(await chosen(),[60,64]);
    await page.click("#noteRamp summary");
    await rendered(async()=>{
      await page.press("#noteFrom","Home");
      await page.press("#noteTo","End");
    });
    await page.waitForFunction(()=>$("hearRamp").textContent==="試聴を止める");
    assert.equal(await source(),base);
    await page.click("#applyRamp");
    const strengths=()=>page.evaluate(()=>gridNotes.map(n=>n.vel));
    assert.deepEqual(await strengths(),[1,127,105]);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await source(),base);
    await page.evaluate(()=>document.activeElement.blur());
    await page.keyboard.press("ControlOrMeta+a");
    const v=await page.locator("#vel").boundingBox();
    await drag([v.x+8,v.y+10],[v.x+8,v.y],null,true);
    assert.equal(await source(),base);
    await drag([v.x+8,v.y+10],[v.x+8,v.y]);
    assert.deepEqual(await strengths(),[75,95,115]);
    await page.evaluate(()=>document.activeElement.blur());
    await page.keyboard.press("Shift+ArrowUp");
    assert.deepEqual(await chosen(),[72,76,79]);
    await page.keyboard.press("Shift+ArrowDown");
    assert.deepEqual(await chosen(),[60,64,67]);
    const view=()=>page.evaluate(()=>[zoom,rowHeight,$("roll").scrollLeft,$("roll").scrollTop]);
    const before=await view();
    await page.keyboard.press("Shift+z");
    assert.notDeepEqual(await view(),before);
    await page.keyboard.press("Shift+z");
    assert.deepEqual(await view(),before);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+k");
    await page.fill("#commandSearch","選んだ所");
    await page.press("#commandSearch","Enter");
    assert.notDeepEqual(await view(),before);
    await page.keyboard.press("Shift+z");
    for(const scale of [50,150]) for(const tight of [0,50,100]) {
      await load(fixture(tight,scale));
      const el=page.locator("#noteLayer .note").first(), rect=await el.boundingBox();
      const target=await point(960/(scale/100)+47,60);
      await drag([rect.x+4,rect.y+5],[target[0]+4,rect.y+5],"Alt");
      const result=await page.evaluate(()=>{
        const n=gridNotes[0], sound=model.plan.notes[0], b=$("noteLayer").firstChild.getBoundingClientRect();
        return [b.left,$("grid").getBoundingClientRect().left+54+(sound.start-p.start)/p.factor*zoom/960,
          n.offsetMs,+$("noteOffset").value,n.played];
      });
      assert(Math.abs(result[0]-target[0])<1.5 && Math.abs(result[1]-result[0])<1);
      assert.equal(result[2],result[3]);
      assert.equal(result[4],48);
      await rendered(()=>page.click("#hearNotes"));
      await page.waitForFunction(()=>$("hearNotes").textContent==="選んだ音を聴く");
      assert.deepEqual(await chosen(),[60]);
    }
    await load(base);
    await page.selectOption("#noteLength","grid");
    for(const [grid,len,pitch] of [["1/12",320,62],["1/24",160,63]]) {
      await page.selectOption("#snap",grid);
      const a=await point(2050,pitch), old=await source();
      await page.mouse.move(...a); await page.mouse.down();
      await page.mouse.move(a[0]+2,a[1]);
      assert.equal(await source(),old);
      await page.mouse.up();
      assert.deepEqual(await page.evaluate(()=>[c.notes.at(-1).start,c.notes.at(-1).len]),[Math.floor(2050/len)*len,len]);
    }
    await load(base);
    await page.evaluate(()=>{zoom=240;draw();$("roll").scrollLeft=0;});
    const edge=await page.locator("#roll").boundingBox();
    await page.mouse.move(...await point(200,62)); await page.mouse.down();
    await page.mouse.move(edge.x+edge.width-6,edge.y+edge.height/2);
    await page.waitForFunction(()=>$("roll").scrollLeft>0);
    await page.keyboard.press("Escape"); await page.mouse.up();
    assert.equal(await source(),base);
    await load(base.replace("G4:1/8","G9:1/8"));
    await page.evaluate(()=>document.activeElement.blur());
    await page.keyboard.press("ControlOrMeta+a");
    const high=await source();
    await page.keyboard.press("Shift+ArrowUp");
    assert.equal(await source(),high);
    await load(blank.replace("Piano","Drums").replace("bars 4","bars 4\n    at 1/4 C2:1/16"));
    await page.selectOption('#snap','1/16');
    // ドラムの段は、欄の高さが決まった後に大きさがそろう。
    await page.waitForFunction(()=>drumRowFit()===rowHeight);
    const hit=page.locator("#noteLayer [data-hit]").first();
    await hit.scrollIntoViewIfNeeded();
    const box=await hit.boundingBox(), beforeHit=await source();
    const from=[box.x+6,box.y+5], to=[box.x+2,box.y+22];
    await drag(from,to,"Alt",true);
    assert.equal(await source(),beforeHit);
    await drag(from,to,"Alt");
    assert(await page.evaluate(()=>gridNotes[0].offsetMs<0 && gridNotes[0].pitch===36));
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await source(),beforeHit);
    await drag(await point(720,38),await point(1080,36),"Shift");
    assert.deepEqual(await chosen(),[36]);
    await drag(await point(40,42),await point(520,42));
    assert.equal(await page.evaluate(()=>gridNotes.filter(n=>n.pitch===42).length),3);
    await load(base);
    await page.evaluate(async()=>{
      const key=await storeAudio(new AudioBuffer({numberOfChannels:2,length:44100,sampleRate:44100}));
      edit(lines=>lines.splice(tr.end,0,"  region "+key+" 0 0 44100","  vst placeholder.vst3 "+"1".repeat(32)+" "+key));
      toggleNote(gridNotes[0]);
      toggleNote(gridNotes[1]);
    });
    assert(await page.locator("#hearNotes").isDisabled());
    assert.match(await page.locator("#hearNotes").getAttribute("title"),/フリーズ/);
    assert(await page.locator(".noteEditor small").filter({hasText:"フリーズ"}).isVisible());
    await page.getByRole("button",{name:"フリーズの解除へ"}).click();
    assert(await page.evaluate(()=>tr.vst.freeze!=="-" && document.activeElement===$("resumeInstrument")));
    await page.click("#resumeInstrument");
    assert.deepEqual(await chosen(),[60,64]);
    assert(await page.locator("#hearNotes").isEnabled());
    assert.equal(await page.textContent(".noteEditor strong"),"2音");
    assert.deepEqual(await page.evaluate(()=>[960,2880,720,3000].map(len=>{
      rememberLength(len); return $("noteLength").selectedOptions[0].text; })),["1/4","付点1/2","付点1/8","3.125拍"]);
    await page.keyboard.press("Escape");
    await load(base);
    const inView=()=>page.evaluate(()=>{ const r=$("roll").getBoundingClientRect(); return selectedNotes().every(n=>{
      const y=25+pitchRow(n.pitch)*rowHeight-$("roll").scrollTop; return y>=25 && y+rowHeight<=$("roll").clientHeight; }); });
    await page.evaluate(()=>{ select(0,0); toggleNote(gridNotes[0]); });
    for (let i=0;i<3;i++) { await page.keyboard.press("Shift+ArrowUp"); assert(await inView()); }
    for (let i=0;i<5;i++) { await page.keyboard.press("Shift+ArrowDown"); assert(await inView()); }
    for (let i=0;i<14;i++) await page.keyboard.press("ArrowUp");
    assert(await inView());
    // 長さと、グリッドにそろえるのを、マスから手を離さずにできる。取り消すと元の形に戻る。
    const shape=()=>page.evaluate(()=>[gridNotes.map(n=>[n.start,n.len]).sort((a,b)=>a[0]-b[0]),step()]);
    const [was,grid]=await shape();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Shift+ArrowRight");
    assert.deepEqual((await shape())[0],was.map(([at,len])=>[at,len+grid]));
    await page.keyboard.press("Shift+ArrowLeft");
    assert.deepEqual((await shape())[0],was);
    const played=await page.evaluate(()=>src);
    await page.keyboard.press("q");
    assert(await page.evaluate(()=>gridNotes.every(n=>n.start%step()===0 && !n.played && !n.offsetMs)));
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>src),played);
    await page.keyboard.press("Escape");
    // Ctrlを押しながら引くと複製、押すだけなら選択の足し引き。クリップはAltでも複製できる。
    const notes=()=>page.evaluate(()=>gridNotes.map(n=>[n.start,n.pitch]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]));
    const had=await notes(), text=await page.evaluate(()=>src);
    const mark=page.locator("#noteLayer .note").first(), at=await mark.boundingBox();
    const [x,y]=[at.x+Math.min(4,at.width/3),at.y+at.height/2];
    await page.keyboard.down("ControlOrMeta");
    await page.mouse.click(x,y);
    assert.equal(await page.evaluate(()=>src),text);
    assert.equal(await page.evaluate(()=>selectedNotes().length),1);
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x,y-at.height,{steps:3});
    await page.mouse.up();
    await page.keyboard.up("ControlOrMeta");
    const got=await notes();
    assert.equal(got.length,had.length+1);
    for (const n of had) assert(got.some(m=>m.join()===n.join()));
    assert.equal(await page.evaluate(()=>selectedNotes().length),1);
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>src),text);
    const clips=()=>page.evaluate(()=>tr.places.map(q=>q.start/model.bar).sort((a,b)=>a-b));
    const placed=await clips(), band=await page.locator("#arr .clip.active").boundingBox();
    const bars=await page.evaluate(()=>(p.stop-p.start)/model.bar*barWidth);
    await page.keyboard.down("Alt");
    await page.mouse.move(band.x+band.width/2,band.y+band.height-6);
    await page.mouse.down();
    await page.mouse.move(band.x+band.width/2+bars,band.y+band.height-6,{steps:4});
    await page.mouse.up();
    await page.keyboard.up("Alt");
    const after=await clips();
    assert.equal(after.length,placed.length+1);
    assert.equal(after[0],placed[0]);
    await page.setViewportSize({width:980,height:800});
    assert(await page.evaluate(()=>["snap","noteLength","rowPlus"].every(id=>{
      const b=$(id).getBoundingClientRect(),r=$("snap").closest(".tools").getBoundingClientRect();
      return b.top>=r.top && b.bottom<=r.bottom;
    })));
  } finally {await browser.close();}
}
(async()=>{ await modelOnly(); if(!process.argv.includes("--model-only")) await screen(); })().catch(e=>{console.error(e);process.exitCode=1;});

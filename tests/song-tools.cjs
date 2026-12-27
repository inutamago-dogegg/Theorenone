const assert=require("node:assert/strict");
const fs=require("node:fs"), path=require("node:path");
const read=f=>fs.readFileSync(path.join(__dirname,"../src",f+".js"),"utf8");
const studio=read("studio");
const code=["feel-model","language","pattern","functions","model","volume-move","volume-line","clip-edit","song-tools"].map(read).join("\n")+
  "\n"+studio.slice(studio.indexOf("const placeDefaults"),studio.indexOf("function transformPanel"));
const {parse,blank,SongTools:S,clipProposal}=Function(code+"\nlet model; return {parse,blank,SongTools,clipProposal}")();
const source=blank.replace("bars 4","bars 4\n    at 0/1 C4:1/4(vel=83)\n    at 1/1 E4:1/4(vel=75)\n    at 3/1 G4:1/4");
const layer=blank.slice(blank.indexOf("track ")).replace("Track_01","Layer");
const base=source+"\n"+layer;
const sounds=s=>s.plan.notes.map(({row,key,cents=0,...note})=>({...note,cents}));
const notes=(s,i)=>sounds(s).filter(n=>n.track===i);
async function modelOnly() {
  const song=parse(base), b=song.bar;
  const clone=parse(S.arrange(song,0,0,true).source);
  assert.deepEqual(S.order(clone),[0,2,1]);
  // The order is kept by name, so deleting or adding a part does not reset it.
  const moved=parse(S.arrange(clone,1,0).source);
  assert.deepEqual(S.order(moved),[1,0,2]);
  const gone=moved.lines.slice();
  gone.splice(moved.tracks[0].row,moved.tracks[0].end-moved.tracks[0].row+1);
  assert.deepEqual(S.order(parse(gone.join("\n"))),[0,1]);
  const added=parse(moved.lines.join("\n")+"\n"+layer.replace("Layer","Late"));
  assert.deepEqual(S.order(added),[1,0,2,3]);
  assert.deepEqual(notes(clone,0),notes(song,0));
  assert.deepEqual(notes(clone,2),notes(song,0).map(n=>({...n,track:2})));
  assert.deepEqual(parse(S.arrange(song,0,1).source).plan,song.plan);
  const shared=parse(base.replace("use part1","use part1\n  at bar 6 use part1"));
  const combined=parse(S.reshape(shared,0,0,"join").source);
  assert.deepEqual(sounds(combined),sounds(shared));
  assert.equal(combined.tracks[0].places.length,1);
  assert.equal(combined.tracks[0].places[0].stop,9*b);
  let joinSeed=72491;
  const cut=()=>1+((joinSeed=(Math.imul(joinSeed,1664525)+1013904223)>>>0)%(4*b-1));
  for(let k=0;k<1000;k++) {
    const left=cut(),right=cut();
    const first=parse(S.reshape(shared,0,0,"right",left).source);
    const both=parse(S.reshape(first,0,1,"right",5*b+right).source);
    const job=S.reshape(both,0,0,"join"), joined=parse(job.source);
    const count=[0,b,3*b].filter(t=>t>=left).length;
    assert.equal(job.notice,count?"隠していた音を"+count+"個外しました。Ctrl+Zで戻せます":"");
    assert.deepEqual(sounds(joined),sounds(both));
    const back=parse(S.reshape(joined,0,0,"right",9*b).source);
    assert.deepEqual(sounds(back),sounds(shared).filter(n=>n.start<left||n.start>=5*b));
  }
  const triple=parse(base.replace("use part1","use part1 // memo\n  at bar 6 use part1\n  at bar 11 use part1"));
  const head=parse(S.reshape(triple,0,0,"left",b).source);
  const last=parse(S.reshape(head,0,2,"right",12*b).source);
  const twice=S.reshape(parse(S.reshape(last,0,0,"join").source),0,0,"join");
  assert.equal((twice.source.match(/hidden-events/g)||[]).length,1);
  assert.match(twice.source,/\/\/ memo/);
  assert.deepEqual(sounds(parse(twice.source)),sounds(last));
  const restored=parse(S.reshape(parse(twice.source),0,0,"left",0).source);
  assert.deepEqual(sounds(parse(S.reshape(restored,0,0,"right",14*b).source)),sounds(triple));
  const [change]=clipProposal(shared.lines.join("\n"),{action:"duplicate",track:"Track_01",placement:1});
  const lines=shared.lines.slice();
  lines.splice(change.line-1,change.before.length,...change.after);
  assert.deepEqual(parse(lines.join("\n")).tracks[0].places.map(q=>q.start).sort((a,b)=>a-b),[0,4*b,9*b]);
  for (const copy of [true,false]) {
    const next=parse(S.transfer(song,0,0,1,4*b,copy).source);
    assert.deepEqual(notes(next,0),copy?notes(song,0):[]);
    assert.deepEqual(notes(next,1),notes(song,0).map(n=>({...n,track:1,start:n.start+4*b})));
  }
  const implicit=parse(source.replace("  at bar 1 use part1\n",""));
  assert(implicit.tracks[0].places[0].implicit);
  const shorter=parse(S.reshape(implicit,0,0,"left",b).source);
  assert.deepEqual(sounds(shorter),sounds(implicit).slice(1));
  assert.deepEqual(sounds(parse(S.reshape(shorter,0,0,"left",0).source)),sounds(implicit));
  const extended=parse(S.reshape(shared,0,0,"right",10*b).source);
  assert.equal(extended.tracks[0].places[0].stop,5*b);
  assert.deepEqual(sounds(extended),sounds(shared));
  const feel=parse(source.replace("vel=83","vel=83,played=15").replace("use part1","use part1 tight=60"));
  const trimmed=parse(S.reshape(feel,0,0,"right",b).source);
  assert.equal(trimmed.tracks[0].places[0].clip.notes[0].played,15);
  assert.deepEqual(sounds(parse(S.reshape(trimmed,0,0,"right",4*b).source)),sounds(feel));
  const seeded=parse(base.replace("use part1","use part1 timing=20 duration=4 seed=7"));
  assert.deepEqual(parse(S.arrange(seeded,1,0).source).plan,seeded.plan);
  let seed=1459;
  const random=()=>seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  for (let k=0;k<1000;k++) {
    const side=random()>>>31?"left":"right", at=1+random()%(4*b-1);
    const next=parse(S.reshape(shared,0,0,side,at).source);
    assert.deepEqual(sounds(next),sounds(shared).filter(n=>n.start>=4*b ||
      (side==="left"?n.start>=at:n.start<at)));
    const back=parse(S.reshape(next,0,0,side,side==="left"?0:4*b).source);
    assert.deepEqual(sounds(back),sounds(shared));
  }
  console.log("song tools model OK");
}

async function screen() {
  if (require("./app.cjs").standalone(module)) return;
  const browser=await require("playwright").chromium.launch({channel:"msedge"});
  try {
    const page=await browser.newPage({viewport:{width:980,height:800}});
    await page.goto(require("./app.cjs").url);
    const read=fn=>page.evaluate(fn);
    const reset=()=>page.evaluate(text=>{
      setSong(text,"並びの試験");
      select(0,0);
      $("timeline").scrollLeft=0;
    },base+'\nbars_name 2 2 "サビ"\nbars_name 4 1 "終わり"');
    const key=k=>page.keyboard.press(k);
    const command=async name=>{
      await key("ControlOrMeta+k");
      await page.fill("#commandSearch",name);
      await page.locator("#commandList button").filter({hasText:name}).first().click();
    };
    const drag=async (selector,dx,dy,copy=false)=>{
      await page.locator(selector).first().scrollIntoViewIfNeeded();
      const r=await page.locator(selector).first().boundingBox();
      const x=r.x+r.width/2,y=r.y+r.height/2;
      if (copy) await page.keyboard.down("ControlOrMeta");
      await page.mouse.move(x,y);
      await page.mouse.down();
      await page.mouse.move(x+dx,y+dy,{steps:6});
      await page.mouse.up();
      if (copy) await page.keyboard.up("ControlOrMeta");
    };
    await reset();
    await page.locator("#barNames button").first().click();
    await page.click("#loop");
    await page.locator(".lane .clip").last().click();
    assert.deepEqual(await read(()=>SongTools.loop()),[3840,11520]);
    assert.equal(await page.locator("#loopRange").count(),1);
    await key("Home");
    assert.deepEqual(await read(()=>[tick,loop]),[0,true]);
    await page.click("#loop");
    await command("次の区間へ");
    assert.equal(await read(()=>tick),3840);
    await command("次の区間へ");
    await command("前の区間へ");
    assert.equal(await read(()=>tick),3840);
    await page.click('[title="サビから再生"]');
    await page.waitForFunction(()=>playing && tick>=3840);
    await reset();
    const w=await read(()=>barWidth);
    await key("Shift+x");
    assert(await read(()=>{
      // 曲の終わりまでが、右端に余らずに入る。
      const end=trackWidth+model.plan.end/model.bar*barWidth, room=$("timeline").clientWidth;
      return end<=room && (end>room-4 || barWidth===400);
    }));
    await key("Shift+x");
    assert.equal(await read(()=>barWidth),w);
    await key("ControlOrMeta+d");
    assert.equal(await read(()=>p.start),15360);
    await read(()=>select(0,0));
    await command("次のクリップと結合");
    assert.equal(await read(()=>p.stop),30720);
    await reset();
    await key("ControlOrMeta+d");
    await read(()=>select(0,0));
    await drag('[data-edge="right"]',-w,0);
    const shortened=await read(()=>src);
    await command("次のクリップと結合");
    assert(await page.getByText("隠していた音を1個外しました。"+(process.platform==="darwin"?"⌘Z":"Ctrl+Z")+"で戻せます").first().isVisible());
    await key("ControlOrMeta+z");
    assert.equal(await read(()=>src),shortened);
    await reset();
    await drag('[data-edge="right"]',-w,0);
    assert.equal(await read(()=>p.stop),11520);
    await drag('[data-edge="left"]',w,0);
    assert.equal(await read(()=>p.start),3840);
    await key("ControlOrMeta+z");
    assert.equal(await read(()=>p.start),0);
    await reset();
    await command("パートを音符ごと複製");
    assert.deepEqual(await read(()=>SongTools.order(model)),[0,2,1]);
    await reset();
    const h=await read(()=>document.querySelector(".lane").offsetHeight);
    await drag(".lane .row b",0,h);
    assert.deepEqual(await read(()=>SongTools.order(model)),[1,0]);
    for (const copy of [true,false]) {
      await reset();
      await drag(".lane .clip",0,h,copy);
      assert.deepEqual(await read(()=>model.tracks.map((_,i)=>model.plan.notes.filter(n=>n.track===i).length)),[copy?3:0,3]);
    }
  } finally { await browser.close(); }
}
(async()=>{ await modelOnly(); if(!process.argv.includes("--model-only")) await screen(); })().catch(e=>{console.error(e);process.exitCode=1;});

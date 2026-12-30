const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const read = f=>fs.readFileSync(path.join(__dirname,"../src",f+".js"),"utf8");
const studio = read("studio");
const code = ["language","pattern","functions","model","volume-move","volume-line","clip-edit"].map(read).join("\n")+
  "\n"+studio.slice(studio.indexOf("const placeDefaults"),studio.indexOf("function transformPanel"));
const {parse,blank,edit,save,steps,proposal,fade,paste,clipPasteReason,clipPasteAt} = Function(code+`
let model,tr,ti=0;
function steps(song) { model=song;tr=song.tracks[0];return stepScore(); }
function save(song,i=0) { const t=song.tracks[0];return clipSnapshot(song,t,t.places[i]); }
function edit(song,action,at,copy,i=0,name) {
  const t=song.tracks[0], job=clipChange(song,t,t.places[i],action,at,copy,name);
  const lines=song.lines.slice();
  job.change(lines);
  return parse(placementScore(job.before,lines,job.copy,null));
}
function paste(song,copy,last,manual) {
  const t=song.tracks.at(-1);
  const at=clipPasteAt(copy,song,t,manual!=null,manual,last);
  const job=clipChange(song,t,t.places[0],"paste",at,copy);
  const lines=song.lines.slice();
  job.change(lines);
  const next=parse(placementScore(job.before,lines,job.copy,null));
  const track=next.tracks.at(-1), q=track.places[job.index];
  return {song:next,track,copy,stop:q.stop,start:q.start,notice:job.notice};
}
function proposal(source,options) {
  const [change]=clipProposal(source,{track:"Track_01",placement:1,...options});
  const lines=source.split("\\n");
  lines.splice(change.line-1,change.before.length,...change.after);
  return parse(lines.join("\\n"));
}
function fade(song) {
  return parse(placementScore(song.tracks[0],song.lines.slice(),null,{index:0,incoming:true,length:1920}));
}
return {parse,blank,edit,save,steps,proposal,fade,paste,clipPasteReason,clipPasteAt};`)();
const text = blank.replace("bars 4","bars 4\n    at 0/3840 C4:7/4(vel=83)\n    at 1/1 E4:1/4(vel=75)");
const notes = song=>song.plan.notes.map(n=>[n.pitch,n.start,n.len,n.vel,n.offsetMs||0,n.cents||0]).sort();
const places = song=>song.tracks[0].places;
const curves = song=>(song.tracks[0].combined??song.tracks[0].automation??[]).map(p=>[p.tick,p.lane,p.value,p.curve]);
function split(song,at) {
  const next=edit(steps(song),"split",at);
  assert.deepEqual(notes(next),notes(song));
  assert.deepEqual(curves(next),curves(song));
  assert.equal(places(next)[0].stop,at);
  assert.equal(places(next)[1].start,at);
  assert.equal(places(next)[1].stop,places(song)[0].stop);
  return next;
}
const base=parse(text), bar=3840;
split(base,960);
split(fade(base),960);
split(parse(text.replace("bars 4","bars 4\n    level 120 50 0\n    level 1920 90 1")),960);
split(parse(text.replace("  at bar 1 use part1\n","")),1200);
const divided=proposal(text,{action:"split",tick:960});
assert.deepEqual(notes(divided),notes(base));
assert.equal(places(divided)[0].stop,960);
assert.equal(places(divided)[1].start,960);
const moved=edit(divided,"paste",960,save(divided,1));
assert.equal(places(moved)[1].start,4*bar);
assert.equal(places(moved)[2].start,960);
assert.equal(places(moved)[0].stop,960);
assert.equal(notes(moved).find(n=>n[0]===60)[2],6720);
assert.deepEqual(places(proposal(text,{action:"duplicate"})).map(q=>q.start),[0,4*bar]);
assert.deepEqual(places(proposal(text,{action:"paste",tick:0})).map(q=>q.start),[4*bar,0]);
assert.throws(()=>proposal(text,{action:"paste",track:"unknown"}));
split(parse(text.replace("use part1","use part1 scale=150 transpose=3 velocity=75")),4800);
split(parse(text.replace("use part1","use part1 override=0:60:0=0:62:480:87")),1200);
split(parse(text.replace("bar 1 use part1","verse use part1 fill=loop")+"\narrangement {\n section verse 8bars\n}"),4*bar+240);
const loop=parse(text.replace("bar 1 use part1","verse use part1 fill=loop")+"\narrangement {\n section verse 8bars\n}");
const doubled=edit(loop,"paste",0,save(loop));
assert.equal(notes(doubled).length,2*notes(loop).length);
assert.equal(places(doubled)[0].start,8*bar);
split(parse(text.replace("bar 1 use part1","verse use part1 fill=stretch")+"\narrangement {\n section verse 6bars\n}"),bar+120);
split(parse(text.replace("use part1","use part1 reverse=1 scale=75")),960);
split(parse("pattern beat {\n steps 4\n kick x.x.\n}\n"+blank.replace("mix 80","apply beat\n  mix 80")),960);
const shared=parse(text.replace("use part1","use part1\n  at bar 5 use part1"));
split(shared,bar);
const pasted=edit(shared,"paste",4*bar,save(shared));
assert.deepEqual(places(pasted).map(p=>p.start),[0,8*bar,4*bar]);
assert.notEqual(places(pasted)[2].name,places(pasted)[0].name);
assert.deepEqual(notes(edit(pasted,"delete",null,null,2)),notes(pasted).filter(n=>n[1]<4*bar||n[1]>=8*bar));
const line=parse(text.replace("  mix","  level 0 60 0\n  level 960 95 1\n  level 15360 75 1\n  mix"));
const inserted=edit(line,"paste",0,save(line));
assert.ok(curves(inserted).some(x=>x[0]===960 && x[2]===.95));
assert.ok(curves(inserted).some(x=>x[0]===4*bar+960 && x[2]===.95));
split(line,480);
const cut=edit(line,"cut");
assert.equal(notes(cut).length,0);
assert.ok(!curves(cut).some(x=>x[0]===960 && x[2]===.95));
const restored=edit(cut,"paste",0,save(line));
assert.deepEqual(notes(restored),notes(line));
assert.ok(curves(restored).some(x=>x[0]===960 && x[2]===.95));
const shifted=edit(cut,"paste",bar,save(line));
assert.ok(curves(shifted).some(x=>x[0]===bar+960 && x[2]===.95));
assert.equal(places(edit(base,"rename",null,null,0,"旋律"))[0].name,"旋律");
assert.throws(()=>edit(base,"split",0));
const target=blank.slice(blank.indexOf("track ")).replace("Track_01","Layer").replace("Piano","Sine")
  .replace("  mix","  level 480 37 1\n  mix").replace("bars 4","bars 4\n    G3:1/4");
const melody=text.replace("use part1","use part1 transpose=5 velocity=75 scale=150")
  .replace("bars 4","bars 4\n    level 200 44 1").replace("  mix","  level 900 91 1\n  mix");
const pair=melody+"\n"+target, source=parse(pair), saved=save(source);
const first=paste(source,saved);
assert.equal(first.start,0);
assert.match(first.notice,/オートメーション/);
assert.equal(first.track.voice,parse("tempo 120\nmeter 4/4\n"+target).tracks[0].voice);
assert.equal(first.track.places[0].start,6*bar);
assert.ok(first.track.automation.some(x=>x.tick===6*bar+480 && x.value===.37));
assert.ok(!first.track.automation.some(x=>x.value===.91 || x.value===.44));
assert.ok(!first.track.clipPoints?.length);
const performance=t=>t.performance.map(n=>[n.start,n.pitch,n.len,n.vel]).sort();
assert.deepEqual(performance(first.track).filter(n=>n[0]<6*bar),performance(source.tracks[0]));
assert.deepEqual(performance(first.song.tracks[0]),performance(source.tracks[0]));
assert.deepEqual(notes(proposal(pair,{action:"paste",targetTrack:"Layer"})),notes(first.song));
const second=paste(first.song,saved,first), third=paste(second.song,saved,second);
assert.deepEqual([first.start,second.start,third.start],[0,6*bar,12*bar]);
assert.equal(clipPasteAt(saved,third.song,third.track,true,960,third),960);
const snapped=paste(source,saved,null,3*bar);
assert.equal(snapped.start,4*bar);
assert.equal(paste(snapped.song,saved,snapped).start,10*bar);
for (const score of [pair.replace("Track_01","Renamed"),"tempo 120\nmeter 4/4\n"+target])
  assert.deepEqual(performance(paste(parse(score),saved).track),performance(first.track));
assert.equal(paste(source,save(base)).notice,"");
// A new instrument renames the part, but it is still where the clip came from.
const solo=parse(melody);
for (const text of [melody.replace("Track_01","Lead").replace("Piano","Sine"),
    melody.replace("Track_01","Lead")+"\n"+target]) {
  const song=parse(text), t=song.tracks[0], copy=save(solo);
  assert.equal(clipPasteAt(copy,song,t,false,0,null),copy.stop);
  const next=edit(song,"paste",copy.stop,copy);
  assert.deepEqual(next.tracks[0].places.map(q=>q.start),[0,6*bar]);
  assert.ok(next.tracks[0].automation.some(x=>x.tick===6*bar+900 && x.value===.91));
}
const kit=parse(blank.replace("Piano","Drums").replace("Track_01","Kit"));
assert.throws(()=>paste(kit,saved),/ドラム/);
assert.throws(()=>paste(source,save(parse(text.replace("Piano","Drums")))),/ドラム/);
assert.match(clipPasteReason(saved,source,{...first.track,follow:"verse"}),/自動伴奏/);
const audioOnly=parse(blank.replace("  mix","  region "+"a".repeat(32)+" 0 50 4410\n  mix"));
assert.throws(()=>paste(source,save(audioOnly)),/音声素材/);
console.log("clip-edit model OK");
if (process.argv.includes("--model-only")) return;
if (require("./app.cjs").standalone(module)) return;
(async()=>{
  const browser=await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    for(const width of [1366,980]) {
      const page=await browser.newPage({viewport:{width,height:720}});
      await page.goto(require("./app.cjs").url);
      const press=k=>page.keyboard.press(k);
      await page.evaluate(s=>{update(s);select(0,0);},text);
      const clips=page.locator("#arr .clip");
      await clips.first().click();
      await press("ControlOrMeta+c");await press("ControlOrMeta+v");
      assert.equal(await page.evaluate(()=>p.start),4*bar);
      await press("Delete");
      assert.equal(await clips.count(),1);
      await press("ControlOrMeta+z");
      assert.equal(await clips.count(),2);
      await press("ControlOrMeta+z");
      assert.equal(await page.evaluate(()=>src),text);
      await press("ControlOrMeta+x");
      assert.equal(await page.evaluate(()=>model.plan.notes.length),0);
      await page.locator("#arr .ruler span").first().click();
      await press("ControlOrMeta+v");
      assert.equal(await page.evaluate(()=>src),text);
      await press("ControlOrMeta+c");
      await page.locator("#arr .ruler span").first().click();
      await press("ControlOrMeta+v");
      assert.equal(await page.evaluate(()=>p.start),0);
      assert.equal(await page.evaluate(()=>tr.places[0].start),4*bar);
      await press("ControlOrMeta+z");
      await clips.first().click();
      await press("ControlOrMeta+c");
      await page.locator("#arr .ruler span").nth(1).click();
      assert.equal(await page.evaluate(()=>tick),bar);
      await clips.first().click({button:"right",position:{x:12,y:8}});
      assert.equal(await page.evaluate(()=>tick),bar);
      await press("Escape");await press("Shift+F10");
      const menu=page.locator("#clipMenu");
      const rect=await menu.boundingBox();
      assert.ok(rect.x>=0 && rect.x+rect.width<=width && rect.y+rect.height<=720);
      await press("ArrowDown");await press("ArrowUp");await press("Enter");
      await press("ControlOrMeta+e");
      assert.equal(await clips.count(),2);
      await press("ControlOrMeta+z");
      assert.equal(await page.evaluate(()=>src),text);
      await page.evaluate(s=>{update(s);select(0,0);},pair);
      await press("ControlOrMeta+c");
      const layer=page.locator("#arr .lane").nth(1);
      await layer.locator(".clip").first().click();
      await press("ControlOrMeta+v");await press("ControlOrMeta+v");
      assert.deepEqual(await page.evaluate(()=>[tr.name,p.start,p.stop]),["Layer",6*bar,12*bar]);
      await press("ControlOrMeta+z");await press("ControlOrMeta+z");
      assert.equal(await page.evaluate(()=>src),pair);
      await layer.locator(".clip").first().click({button:"right",position:{x:4,y:8}});
      await menu.getByRole("menuitem",{name:/貼り付け/}).click();
      assert.deepEqual(await page.evaluate(()=>[tr.name,p.start]),["Layer",0]);
      // 長いクリップの途中を押すと、その小節から直せる。並びは動かない。空のクリップなら頭から入れる。
      for (const [notes,want] of [["    at 0/1 C4:1/4\n    at 7/1 E4:1/4\n",7],["",0]]) {
        await page.evaluate(notes=>{ if (!update("tempo 120\nmeter 4/4\ntrack Lead {\n  instrument \"Piano\"\n  mix 80 0 0 0\n  clip a {\n    bars 12\n"+notes+"  }\n  at bar 1 use a\n}")) throw Error(); select(0,0); },notes);
        const [box,left,w]=await page.evaluate(()=>[$("arr").getBoundingClientRect().toJSON(),trackWidth,barWidth]);
        const clip=await page.locator("#arr .clip").first().boundingBox();
        const was=await page.evaluate(()=>$("timeline").scrollLeft);
        await page.mouse.click(box.x+left+7.5*w,clip.y+clip.height/2);
        assert.deepEqual(await page.evaluate(()=>[tick/model.bar,$("timeline").scrollLeft]),[want,was]);
        if (want) assert(await page.evaluate(()=>{
          const r=$("roll").getBoundingClientRect(), n=[...$("noteLayer").children].map(x=>x.getBoundingClientRect()).find(x=>x.left>=r.left+53);
          return n && n.right<r.right;
        }),"押した小節の音が見えません");
      }
      // 写した音は、選んでいるクリップではなく再生位置へ入る。クリップをまたげば分け、空いた所には作る。
      const verse=(name,at)=>"  clip "+name+" {\n    bars 1\n    at 0/1 C4:1/4\n  }\n  at bar "+at+" use "+name+"\n";
      const spread=await page.evaluate(text=>{ if (!update(text)) throw Error("spread"); select(0,0); return src; },
        "tempo 120\nmeter 4/4\ntrack Lead {\n  instrument \"Piano\"\n  mix 80 0 0 0\n  clip a {\n    bars 1\n    at 0/1 E4:1/4\n    at 3/4 G4:1/2\n  }\n  at bar 1 use a\n"+verse("b",2)+verse("c",3)+verse("d",8)+"}");
      const heard=()=>page.evaluate(()=>model.plan.notes.filter(n=>n.pitch!==60).map(n=>[n.start,n.pitch]).sort((a,b)=>a[0]-b[0]).slice(2));
      const places=()=>page.evaluate(()=>tr.places.map(q=>[q.start,q.stop]).sort((a,b)=>a[0]-b[0]));
      const was=await places();
      for (const [at,want,added] of [[bar,[[bar,64],[bar*1.75,67]],[]],[bar*1.5,[[bar*1.5,64],[bar*2.25,67]],[]],
        [bar*5,[[bar*5,64],[bar*5.75,67]],[[bar*5,bar*7]]],[bar*6.5,[[bar*6.5,64],[bar*7.25,67]],[[bar*6,bar*7]]]]) {
        await page.evaluate(()=>{ select(0,0); clearNoteSelection(); for (const n of gridNotes) noteGroup.add(noteKey(n)); selected=[...noteGroup].at(-1); draw(true); });
        await press("ControlOrMeta+c");
        await page.evaluate(at=>seek(at),at);
        await press("ControlOrMeta+v");
        assert.deepEqual(await heard(),want,String(at));
        assert.deepEqual(await places(),was.concat(added).sort((a,b)=>a[0]-b[0]),String(at));
        await press("ControlOrMeta+z");
        assert.equal(await page.evaluate(()=>src),spread);
      }
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});

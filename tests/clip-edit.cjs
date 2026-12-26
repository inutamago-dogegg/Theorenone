const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const read = f=>fs.readFileSync(path.join(__dirname,"../src",f+".js"),"utf8");
const studio = read("studio");
const code = ["language","pattern","functions","model","volume-move","volume-line","clip-edit"].map(read).join("\n")+
  "\n"+studio.slice(studio.indexOf("const placeDefaults"),studio.indexOf("function transformPanel"));
const {parse,blank,edit,save,steps,proposal,fade} = Function(code+`
let model,tr,ti=0;
function steps(song) { model=song;tr=song.tracks[0];return stepScore(); }
function save(song,i=0) { const t=song.tracks[0];return clipSnapshot(song,t,t.places[i]); }
function edit(song,action,at,copy,i=0,name) {
  const t=song.tracks[0], job=clipChange(song,t,t.places[i],action,at,copy,name);
  const lines=song.lines.slice();
  job.change(lines);
  return parse(placementScore(job.before,lines,copy,null));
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
return {parse,blank,edit,save,steps,proposal,fade};`)();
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
      await press("Control+c");await press("Control+v");
      assert.equal(await page.evaluate(()=>p.start),4*bar);
      await press("Delete");
      assert.equal(await clips.count(),1);
      await press("Control+z");
      assert.equal(await clips.count(),2);
      await press("Control+z");
      assert.equal(await page.evaluate(()=>src),text);
      await press("Control+x");
      assert.equal(await page.evaluate(()=>model.plan.notes.length),0);
      await page.locator("#arr .ruler span").first().click();
      await press("Control+v");
      assert.equal(await page.evaluate(()=>src),text);
      await press("Control+c");
      await page.locator("#arr .ruler span").first().click();
      await press("Control+v");
      assert.equal(await page.evaluate(()=>p.start),0);
      assert.equal(await page.evaluate(()=>tr.places[0].start),4*bar);
      await press("Control+z");
      await clips.first().click();
      await press("Control+c");
      await page.locator("#arr .ruler span").nth(1).click();
      assert.equal(await page.evaluate(()=>tick),bar);
      await clips.first().click({button:"right",position:{x:12,y:8}});
      assert.equal(await page.evaluate(()=>tick),bar);
      await press("Escape");await press("Shift+F10");
      const menu=page.locator("#clipMenu");
      const rect=await menu.boundingBox();
      assert.ok(rect.x>=0 && rect.x+rect.width<=width && rect.y+rect.height<=720);
      await press("ArrowDown");await press("ArrowUp");await press("Enter");
      await press("Control+e");
      assert.equal(await clips.count(),2);
      await press("Control+z");
      assert.equal(await page.evaluate(()=>src),text);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});

const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const read = file=>fs.readFileSync(path.join(__dirname,file),"utf8");
const code = ["language","pattern","functions","model","volume-move","volume-line",
  "repeat-notes","repeat-changes","repeat-model","range-model","restore-bars","bar-names"]
  .map(f=>read("../src/"+f+".js")).join("\n");
const {parse,blank,trackText,restoreBars,timeline} =
  Function(code+"\nreturn {parse,blank,trackText,restoreBars,timeline}")();
const bar=3840;
const melody=blank.replace("bars 4","bars 4\n    C4:1/1 D4:1/1 E4:1/1 F4:1/1");
const changed=melody.replaceAll("4:","5:");
function check(current,previous,first,last) {
  const {source,...range}=restoreBars(current,previous,first,last);
  assert.deepEqual(range,{first,last});
  const now=parse(current), old=parse(previous), after=parse(source);
  assert.equal(after.plan.end,Math.max(now.plan.end,Math.min(old.plan.end,old.grid.at(last))));
  for(let i=1;after.grid.at(i)<after.plan.end;i++) {
    const origin=i>=first && i<last?old:now;
    function events(s) {
      const a=s.grid.at(i), b=s.grid.at(i+1), time=timeline(s.plan);
      return [s.plan.notes.filter(n=>n.start+n.len>a && n.start<b)
        .map(n=>[Math.max(0,n.start-a),n.pitch,n.vel,Math.min(b,n.start+n.len)-Math.max(a,n.start)]).sort(),
        s.plan.regions.filter(r=>r.start>=a && r.start<b).map(r=>[r.start-a,r.id,r.length,r.offset]),
        Math.round((time.seconds(b)-time.seconds(a))*1e6),
        s.arrangement.barNames?.find(n=>n.first<=i && i<n.last)?.name];
    }
    assert.deepEqual(events(after),events(origin),"bar "+i);
  }
  assert.ok(restoreBars(source,previous,first,last).source===source,"second restore changed text");
  return after;
}
assert.equal(restoreBars(melody,melody,2,3).source,melody);
check(changed,melody,2,4);
check(changed,melody,1,5);
check(blank.replace("bars 4","bars 2"),melody,2,5);
assert.throws(()=>restoreBars(melody,blank.replace("bars 4","bars 2"),2,4),/3小節目/);
assert.throws(()=>restoreBars(melody,melody,0,1),/小節/);
assert.throws(()=>restoreBars(melody,blank.replace("4/4","3/4"),2,3),/拍子/);
const duo=melody+"\n"+trackText("Bass");
const bass=trackText("Bass").replace("bars 4","bars 4\n    at 1/1 A2:1/4")
  .replace("  mix","  // 保持する行\n  level 4000 55 0\n  mix");
const added=changed+"\n"+bass;
const kept=restoreBars(added,melody,2,3);
assert.ok(kept.source.endsWith(bass));
const windowsBass=bass.replaceAll("\n","\r\n");
assert.ok(restoreBars(changed+"\n"+windowsBass,melody,2,3).source.endsWith(windowsBass));
assert.ok(restoreBars(added.replaceAll("\n","\r\n"),melody,2,3).source.endsWith(windowsBass));
assert.ok(!("notice" in kept));
assert.deepEqual(parse(kept.source).plan.notes.filter(n=>n.start===bar).map(n=>n.pitch).sort(),[45,62]);
assert.deepEqual(restoreBars(kept.source,melody,2,3),kept);
check(changed,duo,2,3);
const removed=restoreBars(changed,melody+"\n"+bass,2,3);
assert.match(removed.notice,/Bass.*戻していません/);
assert.equal(parse(removed.source).plan.notes.find(n=>n.start===bar).pitch,62);
assert.deepEqual(restoreBars(removed.source,melody+"\n"+bass,2,3),removed);
const missingBass=text=>restoreBars(changed,melody+"\n"+trackText("Bass").replace("  mix","  "+text+"\n  mix"),2,3);
assert.match(missingBass("level 0 30 0\n  level 9000 80 0").notice,/Bass/);
assert.match(missingBass("region "+"a".repeat(32)+" 3000 0 44100").notice,/Bass/);
assert.ok(!("notice" in missingBass("level 7680 40 0")));
check(changed,melody+"\n"+trackText("Bass").replace("bars 4","bars 4\n    A2:1/4"),2,3);
const heldBass=trackText("Bass").replace("bars 4","bars 4\n    A2:5/4");
const twoMissing=restoreBars(changed,melody+"\n"+heldBass+"\n"+bass.replace("Bass","Low"),2,3);
assert.match(twoMissing.notice,/Bass.*Low/);
const shuffled="tempo 120\nmeter 4/4\n"+bass+"\n"+changed.slice(changed.indexOf("track "));
const reordered=restoreBars(shuffled,melody,2,3);
assert.ok(reordered.source.includes(bass));
assert.equal(parse(reordered.source).tracks[1].performance.find(n=>n.start===bar).pitch,62);
assert.throws(()=>restoreBars(shuffled.replace("Bass","Low"),duo,2,3),/Bass/);
check(changed.replace("Track_01","Lead").replace("80 0","60 0"),melody,2,3);
check("tempo 120\nmeter 4/4\n"+trackText("Bass")+"\n"+changed.slice(changed.indexOf("track ")),duo,2,3);
const rich="tempo_at 3840 600000\nchords song { C | G | Am | F | }\n"+
  melody.replace("  mix","  region "+"a".repeat(32)+" 4000 30 4410\n  level 4000 40 0\n  mix")
  .replaceAll("part1","phrase")+'\nbars_name 2 1 "歌"';
const restored=check(changed,rich,2,3);
assert.equal(restored.tracks[0].places.find(p=>p.start===bar).name,"phrase");
assert.equal(restored.tracks[0].automation.find(p=>p.tick===4000).value,.4);
assert.match(restored.progressions[0].text,/G/);
check(changed,melody.replace("use part1","use part1 scale=200 transpose=3 velocity=80"),2,3);
check(changed,melody.replace("use part1","use part1 override=0:60:0=0:62:480:87"),1,2);
const anchored=melody.replace("bar 1 use","verse use")+"\narrangement {\n section verse 4bars\n}";
check(anchored.replace("D4","A4"),anchored,2,3);
const held=blank.replace("bars 4","bars 4\n    C4:7/2");
check(held,held.replace("C4","A4"),2,3);
const shared=melody.replace("at bar 1 use part1","at bar 1 use part1\n  at bar 5 use part1 transpose=1");
const split=check(shared,shared.replace("D4","A4"),2,3);
assert.ok(split.lines.includes("  at bar 5 use part1 transpose=1"));
const old=read("old-song.theo");
const newer=old.replace("C4:","G4:").replace("x...","x.xx").replace("iv","v");
check(newer,old,2,3);
check(newer,old,1,2);
check(newer,old,1,3);
const backing="chords song { C | G | Am | F | }\n"+blank.replace("  mix","  follow song\n  override bar 2 {\n    voicing [C3 E3 G3]\n  }\n  mix");
check(backing.replace("C3 E3 G3","C3 G3"),backing,2,3);
check(changed,"meter_at 3840 8/8\n"+melody,2,3);
const short=blank.replace("bars 4","bars 2");
check(short,melody,4,5);
const many=blank.slice(0,blank.indexOf("  clip"))+
  Array.from({length:500},(_,i)=>"  clip c"+i+" {\n    bars 1\n    C4\n  }\n  at bar "+(i+1)+" use c"+i).join("\n")+"\n}";
const previous=many.replaceAll("C4","G4");
const start=performance.now();
const large=restoreBars(many,previous,250,251);
console.log("500 clips:",(performance.now()-start).toFixed(1),"ms");
assert.equal(parse(large.source).plan.notes.filter(n=>n.pitch===67).length,1);
console.log("restore-bars OK");
if (process.argv.includes("--model-only")) return;
// Browser smoke test for the embedded script. The history UI is wired separately.
(async()=>{
  const browser=await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page=await browser.newPage();
    await page.goto(require("./app.cjs").url);
    for (const width of [980,1366]) for (const theme of ["","indigo","fire","moon"]) {
      await page.setViewportSize({width,height:800});
      const pitches=await page.evaluate(([theme,current,previous])=>{
        if (theme) document.documentElement.dataset.theme=theme;
        else delete document.documentElement.dataset.theme;
        return parse(restoreBars(current,previous,2,3).source).plan.notes
          .sort((a,b)=>a.start-b.start).map(n=>n.pitch);
      },[theme,changed,melody]);
      assert.deepEqual(pitches,[72,62,76,77]);
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const code = ["language", "pattern", "functions", "model", "volume-move","volume-line", "repeat-notes", "repeat-changes", "repeat-model"]
  .map(f => fs.readFileSync(path.join(__dirname, "../src", f + ".js"), "utf8")).join("\n");
const { parse, repeatBars, blank, trackText } = Function(code + "\nreturn {parse,repeatBars,blank,trackText}")();
const bar = 3840;
function check(source, first, last) {
  const before = parse(source).plan;
  const result = repeatBars(source, first, last);
  const after = parse(result).plan;
  const a = (first-1)*bar, b = (last-1)*bar;
  const sort = items => items.map(item => JSON.stringify(item, Object.keys(item).sort())).sort();
  for (const key of ["notes", "regions"]) {
    const clean = ({row, key, spelling, writtenPitch, localKey, overridden, orphaned, ...n}) =>
      n.pitch != null ? {cents:0,offsetMs:0,...n} : n;
    const expected = before[key].map(clean).flatMap(n => {
      const moved = {...n, start:n.start+b-a};
      if (n.scoreStart != null) moved.scoreStart += b-a;
      const at = n.scoreStart ?? n.start;
      if (at < a) return [n];
      if (at >= b) return [moved];
      if (n.scoreStart != null && n.start === 0 && n.len < n.scoreLen) {
        delete moved.scoreStart;
        delete moved.scoreLen;
        moved.offsetMs = 0;
      }
      if (key === "notes") for (const next of before.notes) {
        if ((next.scoreStart ?? next.start) < b || next.track !== n.track ||
            next.pitch !== n.pitch || (next.cents || 0) !== n.cents) continue;
        if (next.start > n.start && next.start < n.start + moved.len) {
          moved.len = next.start - n.start;
          if (moved.scoreLen != null) moved.scoreLen = moved.len;
        }
      }
      return [n, moved];
    });
    assert.deepEqual(sort(after[key].map(clean)), sort(expected));
  }
  assert.equal(after.end, before.end + b-a);
  return result;
}
const melody = blank.replace("bars 4", "bars 4\n" + [0,1,2,3].map((i) =>
  "    at " + i + "/1 C4:1/4(vel=" + (70+i) + ")").join("\n"));
const band = melody + "\n" + trackText("Bass").replace("bars 4","bars 1\n    A2")
  .replace("bar 1","bar 2") + "\n" + trackText("Kit").replace("Piano","Drums").replace("bars 4","bars 4\n    C2");
const twice = check(band,1,5);
check(twice,5,9);
check(band,2,4);
check(melody.replace("  at bar 1 use part1\n",""),2,3);
check(melody.replace("use part1","use part1 scale=200 transpose=3 velocity=80"),1,9);
check(melody.replace("use part1","use part1 override=0:60:0=0:62:480:87"),1,5);
check(melody.replace("use part1","use part1\n  at bar 5 use part1"),1,5);
check("tempo 120\nmeter 4/4\nclip common {\n bars 1\n C4\n}\n" +
  ["Lead","Bass"].map(name=>"track "+name+" {\n at bar 1 use common\n}").join("\n"),1,2);
check(melody.replace("vel=70","vel=70,offset=15ms"),1,5);
check("pattern beat {\n steps 4\n kick x.x.\n}\n"+blank.replace("mix 80","apply beat\n  mix 80"),2,4);
const loop = melody.replace("bar 1 use part1","verse use part1 fill=loop") +
  "\narrangement {\n section verse 8bars\n section tail 2bars\n}";
check(loop,1,9);
const audio = "region " + "a".repeat(32) + " ";
check(melody.replace("C4:1/4","C4:5/4"),2,4);
const crossing=melody.replace("  mix","  "+audio+"3500 0 44100\n  "+audio+"11200 50 44100\n  mix");
assert.deepEqual(parse(repeatBars(crossing,2,4)).plan.regions.map(r=>[r.start,r.offset,r.length]),[
  [3500,0,44100],[11520,7810,36290],[11200,50,7350],[18880,50,7350],[19200,7400,36750]
]);
const sustained = blank.replace("bars 4", `bars 4
    at 0/1 D4:7/4(vel=65)
    at 1/1 C3:5/4(vel=80)
    at 1/1 E3:5/4(vel=71)
    at 1/1 G3:5/4(vel=72)
    at 7/4 F4:1/2(vel=93)
    at 2/1 C3:1/4(vel=81)
    at 2/1 A4:1/2(vel=94)`);
check(check(sustained,2,3),3,4);
check(sustained.replace("C3:1/4","C3:5/4").replace("A4:1/2","C3:1/2")
  .replace("at 2/1 C3:1/2","at 3/1 C3:1/2"),2,3);
check(sustained.replace("  mix","  clip bass {\n    bars 1\n    C3\n  }\n  at bar 3 use bass\n  mix")
  .replace("at 2/1 C3","at 2/1 D3"),2,3);
check(sustained.replace("at 1/1 C3:5/4(vel=80)","at 7600/3840 C3:5/4(vel=80,offset=100ms)")
  .replace("at 2/1 A4","at 9/4 C3"),2,3);
check(sustained.replace("use part1","use part1 scale=200 transpose=3 velocity=80"),3,5);
check(sustained.replace("use part1","use part1 override=3840:48:0=3840:48:5200:90"),2,3);
check(sustained.replace("use part1","use part1\n  at bar 5 use part1"),2,3);
check(loop.replace("C4:1/4","C4:5/4"),1,9);
check(melody.replace("vel=70","vel=70,offset=-50ms"),1,2);
const early = melody.replace(/^tempo \d+/m,"tempo 150")
  .replace("at 1/1 C4:1/4(vel=71)","at 3840/3840 B3:1/4(vel=71,offset=-1700ms)");
const earlyCopy = parse(repeatBars(early,2,3)).plan.notes.filter(n=>n.pitch===59);
assert.deepEqual(earlyCopy.map(n=>[n.start,n.len,n.vel]),[[0,720,71],[3840,720,71]]);
check(blank.replace("bars 4", `bars 4
    at 3830/3840 D4:1/4(vel=80,offset=50ms)
    at 1/1 E4:1/4(vel=81,offset=-50ms)
    at 7670/3840 F4:1/4(vel=82,offset=50ms)
    at 2/1 G4:1/4(vel=83,offset=-50ms)`),2,3);
check(melody.replace("  mix", "  "+audio+"3840 20 4410\n  "+audio+"11520 0 22050\n  mix"),2,4);
const memo = check(melody.replace("  mix",'  design [1,4,"A","","","","",""]\n  mix'),2,4);
assert.deepEqual(parse(memo).tracks[0].designs.map(d=>[d.from,d.to]).sort(),[[1,3],[4,5],[6,6]]);
const independent = check(melody.replaceAll("part1","repeat_1"),1,5);
const copy = parse(independent).tracks[0].places[1];
assert.notEqual(copy.name,"repeat_1");
const lines = independent.split("\n");
lines[copy.clip.notes[0].row] = "    D4";
assert.equal(parse(lines.join("\n")).plan.notes[0].pitch,60);
for (const [source, reason] of [
  [melody+"\nmidi_original AA", /録った/],
]) {
  parse(source);
  assert.throws(()=>repeatBars(source,2,4),reason);
}
console.log("repeat-model OK");

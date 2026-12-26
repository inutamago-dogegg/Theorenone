const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const code = ["language", "pattern", "functions", "model", "repeat-model"]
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
      return n.start < a ? [n] : n.start < b ? [n, moved] : [moved];
    });
    assert.deepEqual(sort(after[key].map(clean)), sort(expected));
  }
  assert.equal(after.end, before.end + b-a);
  return result;
}
const melody = blank.replace("bars 4", "bars 4\n" + [0,1,2,3].map((i) =>
  "    at " + i + "/1 C4:1/4(vel=" + (70+i) + ")").join("\n"));
const band = melody + "\n" + trackText("Bass").replace("bars 4","bars 1\n    A2")
  .replace("bar 1","bar 2") + "\n" + trackText("Kit").replace("Keys","Drums").replace("bars 4","bars 4\n    C2");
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
  [melody.replace("C4:1/4","C4:5/4"), /またぐ音/],
  [melody.replace("  mix","  "+audio+"3500 0 44100\n  mix"), /音声/],
  [melody.replace("  mix","  level 3840 70 1\n  mix"), /音量/],
  [melody.replace("bars 4","bars 4\n    cutoff 0 800 1"), /オートメーション/],
  ["tempo_at 3840 600000\n"+melody, /テンポ/],
  ["meter_at 3840 3/4\n"+melody, /拍子/],
  [melody+"\nmidi_event 0 1 4 0 40", /録った/],
  [melody+"\nmidi_original AA", /録った/],
  [melody+"\nchords verse { Cm | Ab | }", /コード進行/],
  [loop, /セクション/],
]) {
  parse(source);
  assert.throws(()=>repeatBars(source,2,4),reason);
}
console.log("repeat-model OK");

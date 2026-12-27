const assert = require("node:assert/strict");
const fs = require("node:fs");
const factory = new Function(["feel-model","language","pattern","functions","model","clip-shape","chord-model"]
  .map(name => fs.readFileSync("src/"+name+".js","utf8")).join("\n") +
  "\nreturn {parse,trackText};");
const {parse,trackText} = factory();
const seed = 12901227;
let state = seed;
const pick = n => ((state = (Math.imul(state,1664525)+1013904223)>>>0) >>> 8) % n;
const note = () => "    at "+pick(12)*240+"/3840 "+"CDEFG"[pick(5)]+"4:240/3840(vel=80)";
const base = () => ["tempo 120","meter 4/4","chords prog { C | G | }",
  "pattern beat {","steps 4","kick x...","}","fn value() -> Int {","return 1","}",
  trackText("One").replace("bars 4","bars 4\n"+note()),
  trackText("Two").replace("bars 4","bars 4\n"+note())].join("\n");
function compareRead(read, source, cache) {
  let song;
  try { song = read(source,cache); }
  catch (e) { return {error:e.name, message:e.message}; }
  const {grid} = song;
  // Functions capture the meter. Compare their behavior across the fixture.
  song.grid = [grid.at(1),grid.at(4),grid.number(7680),grid.position(4800),
    [...grid.beatsBetween(0,7680)],grid.ruler(8000,0.1)];
  return song;
}
function freeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of value instanceof Map ? value.values() : Object.values(value)) freeze(child);
}
let cache = {}, source = base(), history = [], valid = 0, reused = 0, shifted = 0;
const trace = [];
const start = performance.now();
// Change dependencies that are actually used, alongside an unchanged track.
const dependent = [
  "tempo 120", "meter 4/4", "tempo_at 3840 500000", "meter_at 3840 3/4",
  "chords prog { C | G | }", "pattern beat {", "steps 4", "kick x...", "}",
  "fn value(x: Pitch) -> Pitch {", "return x", "}",
  "clip shared {", "bars 4", "level 0 80 1 // point", "at 0/3840 D4:240/3840", "}",
  trackText("Plain").replace("bars 4","bars 4\n    at 0/3840 C4:240/3840(vel=80,offset=+5ms)")
    .replace("bar 1","bar 3"),
  trackText("Generated").replace(/clip part1 [^}]*}/,"clip part1 = value(C4)"),
  trackText("Beat").replace("mix 80","apply beat\n  mix 80"),
  trackText("Harmony").replace("mix 80","follow prog\n  mix 80"),
  "track A {",'  // @track-meta {"memo":"test"}',"at bar 1 use shared","}","track B {","at bar 1 use shared","}",
].join("\n");
const session = {};
for (const [from,to] of [["",""],["bars 4","bars 4\nat 480/3840 E4:240/3840"],["",""],
    ["return x","return E4"],["kick x...","kick xx.."],
    ["C | G","F | G"],["500000","650000"],["3/4","2/4"],["D4:","F4:"],
    ["mix 80 0 0 0\n  clip part1 =","mix 80 0 0 1\n  clip part1 ="]]) {
  const input = dependent.replace(from,to);
  const actual = compareRead(parse,input,session);
  assert.ok(!actual.error,actual.message);
  assert.deepStrictEqual(actual,compareRead(factory().parse,input));
  assert.equal(actual.tracks.at(-1).clips[0],actual.tracks.at(-2).clips[0]);
  freeze(session.last);
}
for (let i=0;i<5100;i++) {
  const op = pick(25), before = source;
  const notes = [...source.matchAll(/    at \d+\/3840 .+?(?=\r?$)/gm)];
  const chosen = notes[pick(notes.length || 1)];
  const change = s => source.slice(0,chosen.index)+s+source.slice(chosen.index+chosen[0].length);
  const newline = source.includes("\r") ? "\r\n" : "\n";
  switch (op) {
    case 0: source=source.replace("bars 4","bars 4"+newline+note()); break;
    case 1: if (chosen) source=change(note()); break;
    case 2: case 18: if (chosen) source=source.slice(0,chosen.index)+source.slice(chosen.index+chosen[0].length+newline.length); break;
    case 3: source="// offset"+newline+source; break;
    case 4: source=source.replace(/^\/\/ offset\r?\n/,""); break;
    case 5: source=source.replaceAll(/part1|other/g,x=>x==="part1"?"other":"part1"); break;
    case 6: source=source.replace(/at bar \d+ use/,"at bar "+(1+pick(6))+" use"); break;
    case 7: source=source.replace(/tempo \d+/,"tempo "+(60+pick(120))); break;
    case 8: source=source.replace(/meter \d+\/\d+/,"meter "+(pick(2)?"3/4":"6/8")); break;
    case 9: source=source.replace(/chords prog .+/,"chords prog { "+(pick(2)?"Am":"F")+" | G | }"); break;
    case 10: source=source.replace(/kick .+/,"kick "+(pick(2)?"xx..":"..x.")); break;
    case 11: source=source.replace(/return \d+/,"return "+pick(8)); break;
    case 12: source=source.replace("bars 4","bars bad"); break;
    case 13: source=history.pop() ?? source; break;
    case 14: source=base().replace("One","Lane"+i); history=[]; break;
    case 15: source=source.replace(/\r?\n/g,newline==="\n"?"\r\n":"\n"); break;
    case 16: {
      const clip = source.match(/  clip \w+ \{\r?\n[^}]+\}/)?.[0];
      if (clip) source=source.replace(clip,"").replace("track ",clip+newline+"track ");
      break;
    }
    case 17: source=source.replace("track Two","track "+(pick(2)?"One":"Three")); break;
    case 19: source=source.replace("bars 4",["bars 4",...Array.from({length:16},note)].join(newline)); break;
    case 20: if (!source.includes("clip extra ")) source=source.replace("  at bar",
      ["  clip extra {","    bars 4",note(),"  }","  at bar"].join(newline)); break;
    case 21: source=source.replace(/  clip extra \{[^}]*\}\r?\n/,""); break;
    case 22: source=source.replaceAll("bars 4",()=> "bars 4"+newline+note()); break;
    case 23: source=source.replace(/(    at [^\r\n]+)\r?\n(    at [^\r\n]+)/,"$2"+newline+"$1"); break;
    case 24: source=source.replace("bars 4","bars 4"+newline+note()); break;
  }
  if (source===before) {
    i--;
    continue;
  }
  if (op!==13 && op!==14) history.push(before);
  trace.push([op,state]);
  try {
    const old = cache.last;
    const actual = compareRead(parse,source,cache);
    const expected = compareRead(factory().parse,source);
    assert.deepStrictEqual(actual,expected);
    if (actual.error) { source=history.pop() ?? before; continue; }
    valid++;
    freeze(cache.last);
    const delta = actual.lines.length - old?.lines.length;
    if ([...cache.last.tracks].some(([r,t])=>old?.tracks.get(r)===t)) reused++;
    if (delta && [...cache.last.tracks].some(([r,t])=>old.tracks.get(r-delta)===t)) shifted++;
    // Mutating a consumer's copy must not affect the next read.
    actual.lines[0]="bad";
    actual.tracks[0].places[0].bar=99;
    for (const list of [actual.tracks[0].clips[0].notes,actual.tracks[0].performance,actual.plan.notes])
      if (list?.length) list[0].pitch=-1;
  } catch (e) {
    console.error({seed,i},JSON.stringify(trace));
    throw e;
  }
}
console.log({seed,valid,reused,shifted,ms:performance.now()-start});
assert.ok(valid>3500 && valid<5100 && reused>500 && shifted>500);

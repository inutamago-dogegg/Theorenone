const assert = require("node:assert/strict");
const songs = require("./large-song.cjs");
let split;
const engine = songs.engine(() => split = performance.now());
const large = songs.largeSong(engine), long = songs.longSong(engine);
assert.equal(Buffer.byteLength(large), 15000000);
assert.equal(large.length, 8000000);
assert.equal(engine.parse(large).plan.notes.length, 1);
const samples = {parse:[], syntax:[], arrange:[], draftJSON:[]};
for (let i = 0; i < 8; i++) {
  split = undefined;
  const begin = performance.now();
  const song = engine.parse(long);
  const end = performance.now();
  assert.ok(split >= begin && split <= end);
  assert.equal(song.tracks.length, 20);
  assert.equal(song.plan.end, song.bar * 200);
  assert.equal(song.plan.notes.length, 15000);
  const at = performance.now();
  JSON.stringify({base:i, version:i+1, score:long, pending:null});
  const elapsed = performance.now() - at;
  if (!i) continue;
  samples.parse.push(end-begin);
  samples.syntax.push(split-begin);
  samples.arrange.push(end-split);
  samples.draftJSON.push(elapsed);
}
songs.report(samples);
const edits = {open:[], edit:[], editSyntax:[], editArrange:[]};
for (let i = 0; i < 8; i++) {
  const cache = {};
  const begin = performance.now();
  engine.parse(long, cache);
  const opened = performance.now();
  const changed = long.replace("at 0/3840", "at 120/3840");
  const start = performance.now();
  const song = engine.parse(changed, cache);
  const end = performance.now();
  assert.equal(song.plan.notes[0].start, 120);
  assert.equal(song.plan.notes.length, 15000);
  assert.ok(split >= start && split <= end);
  if (!i) continue;
  edits.open.push(opened-begin);
  edits.edit.push(end-start);
  edits.editSyntax.push(split-start);
  edits.editArrange.push(end-split);
}
songs.report(edits);

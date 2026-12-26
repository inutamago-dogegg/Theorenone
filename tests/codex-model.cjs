if (require("./app.cjs").standalone(module)) return;
const fs = require("node:fs"), vm = require("node:vm"), assert = require("node:assert/strict");
const ctx = vm.createContext({assert,crypto});
for (const name of ["language","pattern","functions","model","assistant","control","codex"])
  vm.runInContext(fs.readFileSync("src/"+name+".js","utf8"),ctx,{filename:name});
vm.runInContext("("+function check(){
  let text = blank.replace("bars 4","bars 4\n    at 0/3840 C4:1/4(vel=90)");
  globalThis.src = text + "\n" + trackText("Other");
  globalThis.model = parse(src);
  globalThis.tr = model.tracks[0];
  globalThis.c = tr.clips[0];
  const score = codexScore();
  assert(score.some(([,line])=>line.includes("C4")));
  for (const [n,line] of score) assert.equal(src.split("\n")[n-1],line);
  for (const s of ["audio C:\\test","midi_original abc","  mix 80 0 0 0 // secret","sample abc","  at bar 1 use /tmp/file"])
    assert.equal(musicLine(s),false);
  const job = {base:src,scope:null,lock:null};
  const data = (line,after) => JSON.stringify({ideas:[{name:"案",summary:"説明",changes:[
    {line,before:[model.lines[line-1]],after:[after]}]}]});
  const mix = data(5,"  mix 60 0 0 0");
  const [idea] = readIdeas(mix,job,score);
  assert.throws(()=>readIdeas(data(1,"tempo 140"),{...job,scope:{track:tr.name,field:"gain"}},score),/範囲/);
  assert.throws(()=>readIdeas(data(1,"tempo 140"),{...job,lock:{name:tr.name}},score),/固定/);
  src = "key D\n"+src;
  model = parse(src);
  assert.equal(rebaseIdea(job,idea).changes[0].line,6);
  src = src.replace("mix 80","mix 75");
  model = parse(src);
  assert.throws(()=>rebaseIdea(job,idea),/conflict/);
}.toString()+")()",ctx);
console.log("codex-model OK");

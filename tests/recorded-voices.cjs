const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = name => fs.readFileSync(__dirname + "/../src/" + name + ".js", "utf8");
const code = ["language","pattern","functions","model","midi-import","sound-catalog","sound-panel"].map(read).join("\n");
const storage = {getItem:()=>null};
const recovery = read("recovery").split("let safeMode")[0];
const api = Function("localStorage","navigator","soundBanks","getList","zoneText", code+"\n"+recovery+
  "\nreturn {voices,voiceLabel,drumVoice,blank,oldBlank,parse,restoreScore,midiImport,soundCatalog,soundPicker}")(
    storage,{platform:"Linux"},async()=>[],()=>[],JSON.stringify);
const {voices,voiceLabel,drumVoice,blank,oldBlank,parse,restoreScore,midiImport,soundCatalog,soundPicker} = api;
const legacy = "Keys Sine Pad Bass Strings Brass Flute Guitar Bell Koto Shakuhachi Taiko Drums".split(" ");
assert.deepEqual(voices.slice(0,13),legacy);
assert.equal(voices.length,149);
assert.equal(new Set(voices.map(v=>v.toLowerCase())).size,149);
assert.equal(new Set(voices.map((_,i)=>voiceLabel(i))).size,149);
assert.deepEqual([13,46,24,141].map(i=>voices[i]),["Piano","Finger Bass","Vibraphone","Drum Kit"]);
const sample = oldBlank.replace("bars 4","bars 4\n    C4:1/4");
for (const [i,name] of voices.entries()) {
  assert.match(name,/^[\w -]+$/);
  const {plan} = parse(sample.replace("Keys",name));
  assert.equal(plan.notes[0].voice,i);
  assert.equal(drumVoice(i),i===12 || i>=141);
  if (i<13) {
    const expected = parse(sample).plan;
    expected.notes[0].voice=i;
    assert.deepEqual(plan,expected);
  }
}
assert.deepEqual(parse(sample.replace("Keys","Grand Piano")).plan,parse(sample).plan);
for (const score of [oldBlank,oldBlank+" ",sample]) {
  storage.score=score;
  assert.equal(restoreScore(),score===oldBlank ? blank : score);
}
assert.equal(parse(blank).tracks[0].voice,13);
const follow = score => parse("midi_event 0 1 4 0 33\n"+score.replace("  mix","  follow_program\n  mix")).plan.notes[0].voice;
assert.equal(follow(sample),3);
assert.equal(follow(sample.replace("Keys","Piano")),46);
const assistant = read("assistant");
const change = Function("model",code + "\n"+assistant.slice(assistant.indexOf("function directArrangement("),assistant.indexOf("function arrangementChoices("))+
  '\nreturn (name,score)=>{model=parse(score);const t=model.tracks[0];return directArrangement(t,t.places[0],"音色を"+name)[0].after[0].trim()}');
const requestVoice = change();
for (const [input,expected] of [["ピアノ","Piano"],["Finger Bass","Finger Bass"],["フルート","Solo Flute"],
  ["Drums","Drums"],["ドラム","Drum Kit"],["Bass and Lead","Bass and Lead"],["Grand Piano","Keys"]])
  assert.equal(requestVoice(input,expected==="Keys" ? blank : sample),'instrument "' + expected + '"');
const app = read("app");
const check = Function("fetch","msg",app.slice(app.indexOf("let checkedRecordedSounds"),app.indexOf("let onlyHere"))+
  "\nreturn checkRecordedSounds");
const calls=[], messages=[];
const warn=check(async (url,options)=>{
  calls.push([url,options.method]);
  return {json:async()=>({recorded:false})};
},message=>messages.push(message));
warn(parse(sample).tracks);
assert.equal(calls.length,0);
Promise.all([warn(parse(blank).tracks),warn([{voice:141}])]).then(()=>{
  assert.deepEqual(calls,[["/sounds","POST"]]);
  assert.equal(messages.length,1);
  assert.match(messages[0],/近い音.*sounds/);
});
function imported(ch,program) {
  const data={tracks:[[{start:0,len:240,pitch:38,vel:90}]],channels:[ch],names:[[]],split:[false],
    firstPrograms:[program],controls:[],end:240,beats:4,denominator:4,meters:[],bpm:120,tempos:[],notices:[],original:"AQ=="};
  return parse(midiImport.build(data).source).plan.notes[0].voice;
}
for(let i=0;i<128;i++) assert.equal(imported(0,i),13+i);
for(const [i,n] of [0,8,16,24,25,32,40,48].entries()) assert.equal(imported(9,n),141+i);
assert.equal(imported(9,99),141);
assert.equal(imported(0,null),13);
const records=new Map();
const lib=soundPicker.library({read:k=>records.get(k) ?? [],save:(k,v)=>records.set(k,v)},false);
soundCatalog.list(batch=>lib.add(batch)).then(()=>{
  assert.equal(lib.matches("ピアノ")[0].voice,13);
  assert.equal(lib.matches("Finger Bass")[0].voice,46);
  assert.equal(lib.matches("木管")[0].voice,77);
  assert.equal(lib.matches("")[136].name,"シンセの鍵盤");
  assert.equal(new Set(lib.matches("").map(row=>row.voice)).size,149);
  lib.toggle("built-in:0");
  assert.equal(lib.matches("ピアノ")[0].voice,0);
  console.log("recorded voices OK");
});

const assert = require("node:assert/strict");
const fs = require("node:fs");
const code = ["language","pattern","functions","model","midi-import"]
  .map(file => fs.readFileSync(__dirname + "/../src/" + file + ".js","utf8")).join("\n");
const {midiImport,parse,voices} = Function(code + "\nreturn {midiImport,parse,voices}")();
assert.equal(midiImport.programs.length,128);
assert(midiImport.programs.every(v => voices.includes(v)));
assert.equal(midiImport.decode([0x83,0x73,0x83,0x41,0x83,0x6d]),"ピアノ");
assert.equal(midiImport.decode([0x81]),"");
const name = Buffer.from("弦 / 一");
const data = {
  tracks:[60,38,64,65].map(pitch => [{pitch,start:0,len:6000,vel:90}]),
  end:6010, beats:4, denominator:4, meters:[[3840,3,4]], bpm:120, tempos:[],
  channels:[0,9,1,2], names:[name,name,name,name], split:[true,true,false,false],
  firstPrograms:[40,null,77,107], notices:[], original:"AQ==",
  controls:[[0,0,0,7,64],[0,0,0,10,127],[0,0,4,0,40],[960,0,4,0,8]]
};
const {source,message} = midiImport.build(data);
const song = parse(source);
assert.deepEqual(song.tracks.map(t => t.name),["弦_一_ch1","弦_一_ch10","弦_一","弦_一_2"]);
assert.deepEqual(song.tracks.map(t => voices[t.voice]),["Strings","Drums","Shakuhachi","Koto"]);
assert.equal(song.tracks[0].gain,50);
assert.equal(song.tracks[0].pan,100);
assert.equal(song.plan.midi_mix,true);
assert.deepEqual(song.plan.controls,data.controls);
assert.equal(song.plan.original,data.original);
assert.equal(song.plan.notes.find(n=>n.track===1).pitch,38);
assert.equal(song.plan.end,6720);
assert.match(message,/4つのパート、2小節.*途中/);
data.end = 6720;
data.names = [[],[0x81],Buffer.from("長".repeat(90)),Buffer.from("長".repeat(90))];
const again = parse(midiImport.build(data).source);
assert.equal(again.plan.end,6720);
assert.equal(again.tracks[0].name,"Strings_ch1");
assert.equal(again.tracks[3].name.length,64);
assert.match(again.tracks[3].name,/_2$/);
console.log("midi import OK");

const readSource = file => fs.readFileSync(__dirname + "/../src/" + file + ".js","utf8");
const app = readSource("app");
const helpers = app.slice(app.indexOf("function trackLabel("),app.indexOf("function trackLabelFor("));
const api = Function("fflate",code+"\n"+helpers+"\n"+readSource("exchange")+"\n"+readSource("musicxml")+
  "\nreturn {trackLabel,midiPlan,writeMusicXML,exportDAW,trackText}")({
  strToU8:s=>Buffer.from(s),zipSync:files=>files
});
const expanded = parse(source+"\n"+api.trackText("Track_05").replace("bars 4","bars 1\n    C4:1/4"));
const exported = api.midiPlan(expanded);
assert.equal(exported.track_names[4],"Keys 5");
const restored = parse(midiImport.build({...data,tracks:[data.tracks[0]],names:[Buffer.from(exported.track_names[4])],
  split:[false],channels:[4],firstPrograms:[0]}).source);
assert.equal(api.trackLabel(restored.tracks[0]),"Keys 5");
expanded.tracks[4].meta = {display_name:'弦 & "声" <左>'};
assert.equal(api.midiPlan(expanded).track_names[4],'弦 & "声" <左>');
const escaped = '弦 &amp; &quot;声&quot; &lt;左&gt;';
assert(api.writeMusicXML(expanded).includes("<part-name>"+escaped+"</part-name>"));
api.exportDAW(expanded,false).then(files=>{
  assert(files["project.xml"].toString().includes('name="'+escaped+'"'));
  console.log("export labels OK");
}).catch(error=>{ console.error(error); process.exitCode=1; });

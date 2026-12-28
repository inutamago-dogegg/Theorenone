const fs=require("node:fs"), vm=require("node:vm"), assert=require("node:assert/strict");
const ctx=vm.createContext({assert});
for (const name of ["language","pattern","functions","model","bar-names","chord-model","song-reading"])
  vm.runInContext(fs.readFileSync("src/"+name+".js","utf8"),ctx,{filename:name});
vm.runInContext("("+function check(){
  const part=(name,notes,bars=4,voice="Piano")=>trackText(name,voice).replace("bars 4","bars "+bars+"\n"+notes.map(
    ([at,pitch,vel=90])=>"    at "+at+"/3840 "+pitch+":1/8(vel="+vel+")").join("\n"));
  const header="tempo 120\nmeter 4/4\n";
  const source=header+'bars_name 2 2 "サビ"\n'+[
    part("Chords",[[0,"E3"],[0,"G3"],[0,"C4"],[3840,"F3"],[3840,"A3"],[3840,"C4"]]),
    part("Drums",[[0,"C2"],[960,"D2",70]],4,"Drums"),
    part("Melody",[[0,"D5"],[960,"F5"]]),
    part("Bass",[[0,"C2",80]],4,"Bass")
  ].join("\n");
  const song=parse(source), reading=songReading(song);
  assert.equal(reading.total,4);
  assert.equal(reading.bpm,120);
  assert.deepEqual(reading.names,[[2,3,"サビ"]]);
  const first=reading.bars[0];
  assert.equal(first.length,3840);
  assert.deepEqual(first.chords.map(c=>c.root),["C","C","C","C"]);
  assert.deepEqual(first.chords[0],{beat:1,root:"C",tones:["E","G","C"],low:"E3"});
  assert.equal(reading.bars[1].chords[0].root,"F");
  assert.deepEqual(first.kick,[[1,90]]);
  assert.deepEqual(first.snare,[[2,70]]);
  assert.deepEqual(first.gaps,[[1.5,2],[2.5,5]]);
  assert.deepEqual(first.bass,[[1,"C2",480,80]]);
  assert.deepEqual(reading.bars.at(-1).numbers,[3,4]);
  // A chord rings 200 ticks into the next beat, and the one after comes in half a beat early.
  const played=[[0,2120,"C4 E4 G4"],[1920,1400,"F4 A4 C5"],[3360,2400,"G4 B4 D5"]].flatMap(([at,len,names])=>
    names.split(" ").map(p=>"    at "+at+"/3840 "+p+":"+len+"/3840(vel=80)")).join("\n");
  const loose=songReading(parse(header+trackText("Chords","Piano").replace("bars 4","bars 2\n"+played)));
  assert.deepEqual(loose.bars[0].chords.map(c=>c.root),["C","C","F","F"]);
  assert.equal(loose.bars[1].chords[0].root,"G");
  const either=songReading(parse(header+part("Chords",[[0,"G3"],[0,"B3"],[0,"D4"],[0,"E4"]])));
  assert.deepEqual([either.bars[0].chords[0].root,either.bars[0].chords[0].or],["G",["E"]]);
  const unknown=songReading(parse(header+part("Chords",[[0,"C4"],[0,"C#4"],[0,"D4"]])));
  assert.equal(unknown.bars[0].chords[0].root,undefined);
  assert.deepEqual(unknown.bars[0].chords[0].tones,["C","C#","D"]);
  const odd=songReading(parse(header+"meter_at 3840 3/4\n"+trackText("Empty")));
  assert.deepEqual(odd.meter,[[1,4,4],[2,3,4]]);
  assert.equal(odd.bars[1].length,2880);
  const empty=songReading(parse(blank));
  assert.deepEqual(empty.parts[0].bars,[]);
  assert.deepEqual(empty.bars[0].numbers,[1,2,3,4]);
  const hidden=parse(header+'bars_name 1 1 "a/b"\nbars_name 2 1 "secret-id"\n'+trackText("Token123"));
  hidden.tracks[0].meta={display_name:"a\\b"};
  assert.doesNotMatch(JSON.stringify(songReading(hidden)),/a.b|secret|Token123/);
  const many=Array.from({length:90},(_,i)=>[i*3840,"C2",i+1]);
  const long=parse(header+'bars_name 40 8 "サビ"\n'+part("Bass",many,90,"Bass")+"\n"+
    part("Chords",[[0,"C4"],[0,"E4"],[0,"G4"]],90)+"\n"+part("Drums",many,90,"Drums"));
  const all=songReading(long);
  assert.deepEqual(all.bars.flatMap(x=>x.numbers),many.map((_,i)=>i+1));
  assert(JSON.stringify(all).length<=24000,JSON.stringify(all).length+" chars");
  assert(all.bars.every(x=>x.bass && x.kick && x.snare && x.gaps && x.chords.length===4));
  const dense=parse(header+'bars_name 40 8 "サビ"\n'+part("Bass",many.flatMap(([at,p,v])=>
    Array.from({length:15},(_,i)=>[at+240*i,p,v])),90,"Bass"));
  const short=songReading(dense);
  assert.equal(short.bars.flatMap(x=>x.numbers).length,90);
  assert(short.bars.find(x=>x.numbers.includes(40)).bass);
  assert(JSON.stringify(short).length<=24000);
  assert.deepEqual(songReading(long,{bars:[40,41]}).bars.flatMap(x=>x.numbers),[38,39,40,41,42,43]);
}.toString()+")()",ctx);
console.log("song-reading OK");
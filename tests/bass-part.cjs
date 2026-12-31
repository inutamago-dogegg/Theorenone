const fs=require("node:fs"), vm=require("node:vm"), assert=require("node:assert/strict");
const ctx=vm.createContext({assert});
for (const name of ["language","pattern","functions","model","bar-names","chord-model","song-reading","bass-line","bass-part"])
  vm.runInContext(fs.readFileSync("src/"+name+".js","utf8"),ctx,{filename:name});
vm.runInContext("("+function check(){
  const header="tempo 120\nmeter 4/4\n";
  const part=(name,events,bars=4,voice="Piano")=>trackText(name,voice).replace("bars 4","bars "+bars+"\n"+
    events.flatMap(([at,pitches,len=3840])=>pitches.split(" ").map(p=>"    at "+at+"/3840 "+p+":"+len+"/3840(vel=81)")).join("\n"));
  const chords=part("Chords",[[0,"C4 E4 G4"],[3840,"F3 A3 C4"],[7680,"G3 B3 D4"],[11520,"C4 E4 G4"]]);
  const base=header+chords+"\n"+part("Melody",[[0,"A5"],[9000,"E5"]]);
  function edit(text,id="hold",bars=[2,2]) {
    const song=parse(text), a=song.grid.at(bars[0]), b=song.grid.at(bars[1]+1);
    const outside=s=>s.plan.notes.filter(n=>n.start<a || n.start>=b)
      .map(n=>[s.tracks[n.track].name,n.start,n.pitch,n.len,n.vel,n.offsetMs]).sort();
    const next=bassPart(text,song,{bars,id});
    assert.deepEqual(outside(parse(next)),outside(song));
    return next;
  }
  const bass=text=>parse(text).tracks.find(t=>["ベース","Bass"].includes(t.name));
  for (const id of Object.keys(BassLine.patterns)) {
    const text=edit(base,id,[2,3]), t=bass(text);
    assert.deepEqual(parse(text).tracks.map(t=>t.name),["Chords","ベース","Melody"]);
    assert.equal(voices[t.voice],"Finger Bass");
    assert.equal(t.places[0].stop-t.places[0].start,7680);
    assert(t.performance.length && t.performance.every(n=>n.len>0 && n.vel>0 && n.start>=3840 && n.start<11520));
    const again=bass(edit(text,"drive",[2,3]));
    assert.equal(again.clips.length,1);
    assert.equal(again.places.length,1);
    assert.equal(again.performance.length,14);
  }
  const old=part("Bass",[[0,"B1"],[3840,"D2"],[7680,"E2"],[11520,"F2"]]);
  const changed=edit(base+"\n"+old);
  assert.deepEqual(bass(changed).performance.map(n=>n.pitch).sort(),[35,29,40,41].sort());
  const shared=part("Bass",[[0,"B1"]],1).replace("use part1","use part1\n  at bar 2 use part1\n  at bar 4 use part1");
  assert.equal(bass(edit(base+"\n"+shared)).performance.length,3);
  const odd=header.replace("4/4","3/4")+part("Chords",[[3840,"C4 E4 G4",960]]);
  assert.deepEqual(bass(edit(odd,"kick")).performance.map(n=>n.start),[3840]);
  assert.equal(bass(edit(odd)).places[0].stop,5760);
  const either=header+part("Chords",[[0,"G3 B3 D4 E4"],[3840,"A3 C4 E4"]]);
  assert.equal(bass(edit(either,"hold",[1,1])).performance[0].pitch%12,4);
  const unknown=header+part("Chords",[[3840,"C4 C#4 D4"]]);
  assert.equal(bass(edit(unknown)).performance[0].pitch%12,0);
  const drums=part("Drums",[[3840,"C2",120],[4800,"D2",120],[5280,"C2",120]],4,"Drums");
  assert.deepEqual(bass(edit(base+"\n"+drums,"kick")).performance.map(n=>[n.start,n.len]),[[3840,900],[5280,2340]]);
  assert.throws(()=>edit(blank),/コード/);
  assert.throws(()=>edit(header+part("Melody",[[3840,"G5"]])),/コード/);
  const multi=base+"\n"+part("Bass2",[[3840,"B1"]])+"\n"+old;
  const replaced=parse(edit(multi));
  assert.equal(replaced.tracks[2].performance[0].pitch,35);
  assert.equal(replaced.tracks[3].performance.find(n=>n.start===3840).pitch,29);
  const gaps=header+part("Chords",[[0,"C4 E4 G4",960],[1920,"C4 E4 G4",960]]);
  assert.deepEqual(bass(edit(gaps,"kick",[1,1])).performance.map(n=>n.start),[0,1920]);
  const collision=base+"\n"+part("ベース",[[0,"C2",120]],4,"Drums");
  assert.equal(parse(edit(collision)).tracks[1].name,"ベース2");
  const text=base+"\n"+old;
  for (const [vst,reason] of [[{freeze:"f"},/フリーズ/],[{freeze:"-"},/外部/]]) {
    const song=parse(text);
    song.tracks.at(-1).vst=vst;
    assert.throws(()=>bassPart(text,song,{bars:[2,2],id:"hold"}),reason);
  }
  const generated="fn identity(root: Pitch) -> Pitch {\n return root\n}\n"+base+"\n"+
    trackText("Bass").replace(/clip part1 \{[^}]*\}/,"clip part1 = identity(C2)");
  assert.throws(()=>edit(generated,"hold",[1,1]),/自動生成/);
}.toString()+")()",ctx);
console.log("bass-part OK");

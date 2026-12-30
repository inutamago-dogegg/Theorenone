// 弾いた小節の形を、続きの和音に合わせて置く。元の音と、後ろにある音は変えない。
const fs=require("node:fs"), vm=require("node:vm"), assert=require("node:assert/strict");
const ctx=vm.createContext({assert});
for (const name of ["language","pattern","functions","model","bar-names","range-model","chord-model","song-reading","bass-line","bass-part","continue-bars"])
  vm.runInContext(fs.readFileSync("src/"+name+".js","utf8"),ctx,{filename:name});
vm.runInContext("("+function check(){
  const part=(name,events,bars=4,voice="Piano")=>trackText(name,voice).replace("bars 4","bars "+bars+"\n"+
    events.flatMap(([at,pitches,len=3840,vel=81])=>pitches.split(" ").map(p=>"    at "+at+"/3840 "+p+":"+len+"/3840(vel="+vel+")")).join("\n"));
  const header="tempo 120\nmeter 4/4\n";
  const chords=part("Chords",[[0,"C4 E4 G4"],[3840,"F4 A4 C5"],[7680,"A3 C4 E4"],[11520,"G3 B3 D4"]]);
  const run=(text,first,last)=>{
    const song=parse(text), made=ContinueBars.write(text,song,1,first,last), next=parse(made.source);
    const of=(s,t)=>s.plan.notes.filter(n=>n.track===t).map(n=>[n.start,n.pitch,n.len,n.vel]).sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
    assert.deepEqual(of(next,0),of(song,0));
    const before=of(song,1), after=of(next,1);
    for (const n of before) assert(after.some(m=>String(m)===String(n)),"元の音 "+n);
    return {before,after,clips:next.tracks[1].clips.length,text:made.source};
  };
  const bar=(r,i)=>r.after.filter(n=>n[0]>=i*3840 && n[0]<(i+1)*3840).map(n=>n[1]);
  // 根音、3度、5度と、間の音。強さと長さはそのまま。
  const line=[[0,"C2",900,100],[1440,"E2",400,60],[1920,"G2",900,90],[3360,"D2",400,70]];
  for (const bars of [1,4]) {
    const r=run(header+chords+"\n"+part("Bass",line,bars,"Finger Bass"),1,2);
    assert.deepEqual(bar(r,1),[41,45,48,43]);   // F A C G
    assert.deepEqual(bar(r,2),[33,36,40,35]);   // A C E B (短3度)
    assert.deepEqual(bar(r,3),[31,35,38,33]);   // G B D A
    assert.equal(r.clips,1);
    assert.deepEqual(r.after.slice(4,8).map(n=>n[3]),[100,60,90,70]);
  }
  // 2小節の形は、2小節ずつ交互に続く。
  const two=run(header+chords+"\n"+part("Bass",[[0,"C2",900],[3840,"F2",900],[4800,"F2",900]],2,"Finger Bass"),1,3);
  assert.deepEqual([bar(two,2).length,bar(two,3).length],[1,2]);
  // 後ろに弾いてある小節は、その手前で止まる。
  const kept=run(header+chords+"\n"+part("Bass",[[0,"C2",900],[11520,"D2",900]],4,"Finger Bass"),1,2);
  assert.deepEqual([bar(kept,1),bar(kept,2),bar(kept,3)],[[41],[33],[38]]);
  // ドラムは和音で高さを変えない。
  const kit=run(header+chords+"\n"+part("Kit",[[0,"C2",240,110],[960,"D2",240,70]],1,"Drums"),1,2);
  for (const i of [1,2,3]) assert.deepEqual(bar(kit,i),[36,38]);
  // 続ける音がない、もう続いている時は出さない。
  assert.equal(ContinueBars.plan(parse(kit.text),1,1,2),null);
  assert.equal(ContinueBars.plan(parse(header+chords+"\n"+part("Bass",[])),1,1,2),null);
  // 4小節の伴奏の上で8小節の旋律を弾いた後は、残りのパートをまとめて繰り返す。旋律の高さで和音を読み替えない。
  const tune=part("Tune",[0,1,2,3,4,5,6,7].map(i=>[i*3840,["E5","D5","F5","G5"][i%4],1900]),8);
  const four=header+tune+"\n"+chords+"\n"+part("Bass",line,4,"Finger Bass")+"\n"+part("Kit",[[0,"C2",240,110]],4,"Drums");
  const list=(text,t,from=0)=>parse(text).plan.notes.filter(n=>n.track===t && n.start>=from).map(n=>[n.start-from,n.pitch,n.len,n.vel].join()).sort();
  const song4=parse(four), all=ContinueBars.writeOthers(four,song4,0,1,5);
  assert.deepEqual(ContinueBars.others(song4,0,1,5),[1,2,3]);
  assert.deepEqual(list(all,0),list(four,0));
  for (const t of [1,2,3]) assert.deepEqual(list(all,t,4*3840),list(four,t));
  assert.deepEqual(ContinueBars.others(parse(all),0,1,5),[]);
  // 和音だけ先まで続いていれば、ベースはその和音に合わせる。
  const wide=header+tune+"\n"+part("Chords",[[0,"C4 E4 G4"],[3840,"F4 A4 C5"]],2)+"\n"+part("Bass",line,1,"Finger Bass");
  const fitted=ContinueBars.writeOthers(wide,parse(wide),1,1,2);
  assert.equal(list(fitted,2,3840)[0].split(",")[1],"41");
}+")()",ctx);
console.log("continue bars OK");

const assert=require("node:assert/strict"), fs=require("node:fs");
const read=f=>fs.readFileSync("src/"+f+".js","utf8");
const studio=read("studio");
const base=["feel-model","language","pattern","functions","model","volume-move","volume-line","bar-names","repeat-notes","repeat-changes","repeat-model","range-model","restore-bars","song-changes","clip-edit"].map(read).join("\n")+
  "\n"+studio.slice(studio.indexOf("const placeDefaults"),studio.indexOf("function transformPanel"))+"\nlet model;\n";
let touched=0;
const code=read("chord-model").replace("return {open,choice","return {sessions,weight,entry,distance,cost,kinds,open,choice")
  .replace("result.push(n)","(touch(),result.push(n))")
  .replace("parts[n.track].push(n)","touch(); parts[n.track].push(n)")
  .replace("const sound={","touch(); const sound={")
  .replace("local.filter(n=>","local.filter(n=>touch() || ")
  .replace("const left=n.start+start","touch(); const left=n.start+start")
  .replace("additions.push({start:a-start", "touch(), additions.push({start:a-start");
const {parse,blank,trackText,noteText,C}=Function("touch",base+code+"\nreturn {parse,blank,trackText,noteText,C:ChordModel}")(()=>{ touched++; });
const oldParse=Function(base+"return parse")();
const r={ti:0,pi:0,a:0,b:1920}, pick={root:0,kind:"",top:null,bass:null,replace:false};
const open=(src,range=r,refs=[])=>C.open(src,parse(src),range,refs);
const add=(src,notes)=>src.replace("bars 4","bars 4\n"+notes.map(n=>"    "+n).join("\n"));
const melody=notes=>blank+"\n"+add(trackText("Lead"),notes);
const phrase=["at 0/1 E4:1/4","at 1/4 G4:1/4"];
const one=open(melody(phrase)), d=C.sessions.get(one);
const value=(data,root,kind)=>C.weight(C.entry(root,kind),data.W,data.T,[0,2,4,5,7,9,11]);
assert.deepEqual([d.H[4],d.H[7],value(d,0,""),value(d,4,"m"),value(d,1,"dim")],[1920,960,138240,145920,103680]);
assert.deepEqual(one.choices.map(x=>x.name),["Em","C","Am","G","F","Dm"]);
assert.deepEqual(C.family(one,C.choice(one,0,"")).map(x=>x.name),["C","Cmaj7","Cadd9","C6","Csus4","Csus2"]);
const run=open(melody(["at 0/1 C4:1/8","at 1/8 D4:1/8","at 1/4 E4:1/8"]));
assert.equal(new Set(run.choices.map(c=>c.root)).size,6);
assert(run.choices.every(c=>["","m","dim"].includes(c.kind)));
assert.deepEqual(open(melody([...phrase].reverse())).choices,one.choices);
assert.deepEqual(C.choice(one,0,"").common,["ミ","ソ"]);
// 5つの高さだけの旋律は、最後に落ち着く音のキーで候補を出す。キーを書いてあれば、それに従う。
{
  const five=["F4","G4","A4","C5","D5","C5","A4"];
  const tune=(last,head="")=>head+melody([...five,last].map((n,i)=>"at "+i+"/4 "+n+":1/4"));
  const at={...r,a:3840,b:4800};
  const names=(text)=>open(text,at).choices.map(c=>c.name);
  assert(names(tune("F4")).includes("Bb") && !names(tune("F4")).includes("Bdim"),names(tune("F4")).join());
  assert(!names(tune("F4","key C\n")).includes("Bb"),names(tune("F4","key C\n")).join());
  assert(names(tune("D4")).includes("Bb"),names(tune("D4")).join());
}
const two=open(melody(["at 7/8 C4:1/4"]),{...r,a:3840,b:4800},
  [{bar:2,symbol:"C"},{bar:2,symbol:"?"},{bar:2,symbol:"N.C."},{bar:1,symbol:"F"}]);
const e=C.sessions.get(two);
assert.deepEqual([e.H[0],e.R[0],e.R[4],e.R[7],e.W[0],e.T,value(e,0,"")],[960,240,240,240,4800,6720,85440]);
const before=[55,60,64], am={...pick,root:9,kind:"m"};
const prev=add(blank,before.map(pitch=>noteText({start:0,len:960,pitch,vel:88})));
const three=open(prev,{...r,a:960});
for (const [v,dist,cost] of [[[57,60,64],2,34],[[52,60,69],8,114],[[52,57,60],10,119]]) {
  assert.equal(C.distance(v,before),dist);
  assert.equal(C.cost(v,before,[]),cost);
}
assert.equal(three.previousTop,64);
assert.deepEqual(C.preview(three,{...am,top:64}).pitches,[57,60,64]);
assert.deepEqual(C.preview(three,{...am,bass:4}).pitches,[52,60,69]);
assert.throws(()=>C.preview(three,{...am,bass:4,top:64}),{code:"VOICE"});
const four=open(blank);
assert.deepEqual(C.preview(four,pick).pitches,[60,64,67]);
assert.equal(C.preview(four,{...pick,bass:7}).pitches[0]%12,7);
assert.equal(C.preview(four,{...pick,top:60}).pitches.at(-1),60);
assert.equal(C.preview(open(add(blank,["at 0/1 G3:1/4"]),{...r,a:960}),pick).pitches[0]%12,0);
assert.equal(C.cost(before,[],[]),18);
assert.equal(C.cost([60,64,67],[],[]),18);
assert.deepEqual(four.choices.map(x=>x.name),["C","Am","F","G","Dm","Em"]);
assert.deepEqual(C.choice(four,6,"").tones,["ファ♯","ラ♯","ド♯"]);
assert.deepEqual(C.choice(open("key F\n"+blank),10,"m").tones,["シ♭","レ♭","ファ"]);
assert.equal(C.held([64,67,72,76],"C"),"C/E");
assert.equal(C.held([60,67],"C"),"—");
assert.equal(C.held([57,60,64,67],"C"),"Am7");
assert.deepEqual(C.names(three.song,[r,{...r,a:960}]),["C/G",""]);
const nextOnly=open(prev.replaceAll("at 0/3840","at 1920/3840"));
assert.deepEqual(C.preview(nextOnly,am).pitches,[57,60,64]);
const both=open(add(prev,before.map(pitch=>noteText({start:1920,len:960,pitch,vel:88}))),{...r,a:960});
assert.deepEqual(C.preview(both,am).pitches,[57,60,64]);
const later=open(prev,{...r,a:1200});
assert.equal(later.previousTop,null);
const voiced=(start,ps)=>ps.map(pitch=>noteText({start,len:960,pitch,vel:88}));
const tied=add(blank,[...voiced(0,[60,64,67]),...voiced(960,[57,60,64])]);
assert.deepEqual(C.names(parse(tied),[r,{...r,a:480}]),["C","Am"]);
assert.deepEqual(C.names(parse(tied.replace("E4","F#4")),[{...r,b:960}]),["—"]);
assert.throws(()=>C.choice(one,12,""),{code:"VALUE"});
assert.throws(()=>C.write(one,pick,blank),{code:"STALE"});
assert.throws(()=>open(blank,{...r,b:16000}),{code:"RANGE"});
const changed=open("meter_at 3840 3/8\n"+melody(["at 1/1 D4:1/4"]),{...r,a:3840,b:4800});
assert.equal(C.sessions.get(changed).H[2],1440);

const sound=plan=>plan.notes.map(({track,start,len,pitch,vel,voice,gain,pan,detune,offsetMs})=>
  [track,start,len,pitch,vel,voice,gain,pan,detune,offsetMs]);
function roundtrip(src,range=r,p=pick) {
  const s=open(src,range), snapshot=JSON.stringify(s.song);
  const preview=C.preview(s,p), next=C.write(s,p,src), song=parse(next);
  assert.deepEqual(sound(preview.plan),sound(song.plan));
  assert.equal(preview.plan.end,song.plan.end);
  assert.equal(JSON.stringify(s.song),snapshot);
  assert.deepEqual(s.song.plan,oldParse(src).plan);
  return {next,song,preview};
}
const single=add(blank,["at 0/3840 D4:2880/3840(vel=71,+12c,offset=8ms,played=-21)"]);
const replace={...pick,replace:true}, middle={...r,a:960};
const shared=single.replace("use part1","use part1  /* hi */  // keep\n  at bar 5 use part1")+"\n"+trackText("Other");
const result=roundtrip(shared,middle,replace);
assert.equal(result.next.replace(/ override=\S+/g,""),shared);
assert.deepEqual(result.song.tracks[0].places[0].clip.notes.filter(n=>n.pitch===62)
  .map(n=>[n.start,n.len,n.vel,n.cents,n.offsetMs,n.played]),[[0,960,71,12,8,-21],[1920,960,71,12,8,-21]]);
roundtrip(result.next,r,replace);
const custom=single.replace("use part1","use part1 override=0:62:0=- override=extra0=0:59:2400:77:0");
assert.match(roundtrip(custom,middle,replace).next,/override=extra/);
assert.equal(open(custom).notice,"");
assert.equal(open(shared).notice,"このクリップだけ変わります");
assert.equal(open(single+"\n"+trackText("Other")).notice,"");
const globalClip=single.match(/  clip part1 \{[^}]*\}/)[0];
const across=single.replace(globalClip,"").replace("track Track_01",globalClip+"\ntrack Track_01")+
  "\n"+trackText("Other").replace(/  clip part1 \{[^}]*\}/,"");
assert.equal(open(across).notice,"このクリップだけ変わります");
assert.equal(roundtrip(across,middle,replace).next.replace(/ override=\S+/g,""),across);
const multiline=single.replace("played=-21)","played=-21) /* first\n last */");
assert.match(roundtrip(multiline,middle,replace).next,/override=/);
let fourBars=blank;
for (let a=0;a<15360;a+=3840) fourBars=roundtrip(fourBars,{...r,a,b:a+3840}).next;
assert.doesNotMatch(fourBars,/override=/);
assert.equal(fourBars.match(/^ +at \d+\/3840 /gm).length,12);
const annotated=add(single,["at 1000/3840 E4:1/8 // gone","at 3000/3840 F4:1/8   // untouched"])
  .replace(" D4:", " /* inside */ D4:").replaceAll("\n","\r\n");
const split=roundtrip(annotated,middle,replace);
assert.doesNotMatch(split.next,/override=|(?<!\r)\n|E4:1\/8/);
assert.match(split.next,/\/\* inside \*\//);
assert.match(split.next,/\/\/ gone/);
assert.ok(split.next.includes("    at 3000/3840 F4:1/8   // untouched\r\n"));
assert.deepEqual(sound(split.song.plan).filter(n=>n[3]===62),sound(result.song.plan).filter(n=>n[3]===62 && n[1]<3840));
const generated="fn identity(root: Pitch) -> Pitch {\n return root\n}\n"+
  blank.replace(/clip part1 \{[^}]*\}/,"clip part1 = identity(C4)");
assert.match(roundtrip(generated).next,/origin \{ identity\(C4\) \}/);
assert.doesNotMatch(roundtrip(blank.replace("bars 4","bars 4\n    span 2400")).next,/override=/);
const implicit=single.replace("  at bar 1 use part1\n","");
assert.doesNotMatch(roundtrip(implicit,middle,replace).next,/at bar|override=/);
for (const src of [implicit,blank,blank.replaceAll("part1","chord1")]) {
  const gap=roundtrip(src,{...r,pi:null,a:15840,b:16320});
  assert.equal(gap.song.tracks[0].places[1].clip.notes[0].start,480);
}
for (const keys of ["tight=0","bounce=100","scatter=65","borrow=A%2FB feelMap=20,-10",
  "tight=45 bounce=50 scatter=77 roll=8 borrow=A%2FB feelMap=8,-12"]) {
  const src="tempo_at 3840 1000000\n"+single.replace("use part1","use part1 "+keys);
  for (const replace of [true,false]) roundtrip(src,{...r,a:480},{...pick,replace});
}
const loop=single.replace("at bar 1 use part1","at verse use part1 fill=loop")+"\narrangement {\n section verse 8bars\n}";
assert.throws(()=>open(loop),{code:"LOCKED"});
const follow="chords test { C Am F G }\n"+blank+"\n"+trackText("Lead").replace("mix 80","follow test\n  mix 80");
roundtrip(follow);
assert.throws(()=>open(follow,{...r,ti:1}),{code:"LOCKED"});
for (const keys of ["scale=80","transpose=1","reverse=1","invert=60"])
  assert.throws(()=>open(single.replace("use part1","use part1 "+keys)),{code:"LOCKED"});
for (const src of [melody(phrase).replace('instrument "Piano"\n  mix 80 0 0 0\n  clip part1 {\n    bars 4\n    at','instrument "Drums"\n  mix 80 0 0 0\n  clip part1 {\n    bars 4\n    at'),
  melody(phrase).replaceAll("mix 80 0 0 0","mix 80 0 1 0"),melody(phrase).replace("mix 80 0 0 0","mix 80 0 0 1"),single])
  assert.equal(C.sessions.get(open(src)).T,0);
let seed=178;
function random(n) {
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  return Math.floor(seed/4294967296*n);
}
for (let i=0;i<1000;i++) {
  const a=random(3800), b=a+1+random(3840-a), root=i%12, kind=C.kinds[Math.floor(i/12)%12];
  const notes=Array.from({length:random(10)},(_,j)=>{
    const start=random(3840);
    return {start,len:1+random(3840-start),pitch:30+j,vel:1+random(127)};
  });
  const src=add(blank,notes.map(noteText)), s=open(src,{...r,a,b});
  const p={...pick,root,kind,replace:!!random(2)};
  const {pitches,plan}=C.preview(s,p), next=C.write(s,p,src), actual=parse(next).plan;
  assert.doesNotMatch(next,/override=/);
  assert.equal(plan.end,actual.end);
  assert.deepEqual(sound(plan),sound(actual));
  assert.deepEqual(pitches.map(x=>x%12).sort(),C.entry(root,kind).pcs.slice().sort());
  assert.ok(pitches.every(x=>x>=48 && x<=72));
  const expected=pitches.map(x=>[x,a,b-a,88]);
  for (const {start,len,pitch,vel} of notes) {
    const end=start+len;
    if (!p.replace || end<=a || start>=b) expected.push([pitch,start,len,vel]);
    else {
      if (start<a) expected.push([pitch,start,a-start,vel]);
      if (end>b) expected.push([pitch,b,end-b,vel]);
    }
  }
  assert.deepEqual(actual.notes.map(({pitch,start,len,vel})=>{
    assert.ok([pitch,start,len,vel].every(Number.isInteger) && start>=0 && len>0 && start+len<=3840);
    return [pitch,start,len,vel];
  }).sort(),expected.sort());
}
// 調を決めていない曲で転調しても、同じ所のコードの黒鍵を、♯と♭のどちらかにそろえて読む。
for (const [up,want] of [[0,"C G Am F"],[1,"Db Ab Bbm Gb"],[4,"E B C#m A"],[9,"A E F#m D"],[8,"Ab Eb Fm Db"]]) {
  const roots=[[0,4,7],[7,11,14],[9,12,16],[5,9,12]];
  const moved=parse(blank.replace("bars 4","bars 4\n"+roots.flatMap((tones,i)=>tones.map(x=>"    at "+i+"/1 "+"C C# D D# E F F# G G# A A# B".split(" ")[(x+up)%12]+(4+Math.floor((x+up)/12))+":1/1")).join("\n")));
  assert.equal(C.names(moved,roots.map((_,i)=>({ti:0,a:i*3840,b:(i+1)*3840}))).join(" "),want);
}
// Use only the fixture generator, never the page benchmark.
const fixture=fs.readFileSync("tests/long-song.js","utf8");
const big=Function(fixture.slice(fixture.indexOf("const names="),fixture.indexOf("const out="))+"return s")();
const song=parse(big), range={ti:20,pi:30,a:120*3840,b:121*3840};
assert.equal(song.plan.notes.length,51200);
function measure(label,fn,n=21) {
  const times=[];
  let result;
  for (let i=0;i<n;i++) {
    touched=0;
    const start=performance.now();
    result=fn(i);
    times.push(performance.now()-start);
  }
  console.log(label,times.sort((a,b)=>a-b)[n>>1].toFixed(3),"ms",touched,"notes");
  return result;
}
measure("cold",()=>C.open(big,song,range,[]),1);
const session=measure("open",()=>C.open(big,song,range,[]));
measure("preview",i=>C.preview(session,{...pick,root:i%12}));
measure("write",()=>C.write(session,pick,big));
measure("replace",()=>C.write(session,replace,big));
measure("names",()=>C.names(song,[range]));
console.log("chord-model OK");

const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const code = ["language","pattern","functions","model","volume-move","volume-line","bar-names","repeat-notes","repeat-changes","repeat-model","range-model","song-changes"]
  .map(f=>fs.readFileSync(path.join(__dirname,"../src",f+".js"),"utf8")).join("\n");
let reads=0;
const {parse,blank,trackText,songChanges,rangeEditor,repeatBars}=Function("count",code.replace("function parse(source) {","function parse(source) {count();")+
  "\nreturn {parse,blank,trackText,songChanges,rangeEditor,repeatBars}")(()=>reads++);
let tests=0;
function expect(a,b,text) {
  const result=songChanges(a,b);
  assert.equal(result.text,text);
  tests++;
  return result.changes;
}
function part(name,notes) {
  return trackText(name).replace("bars 4","bars "+notes.length+
    [...notes].map((n,i)=>n==="-"?"":"\n    at "+i+"/1 "+n+"4:1/4").join(""));
}
const song=(notes,name="Bass")=>"tempo 120\nmeter 4/4\n"+part(name,notes);
const a=song("CDEF"), b=song("CGEF");
expect(a,a,"今と同じ");
assert.equal(reads,1);
const old=parse(a), now=parse(b);
assert.deepEqual(expect(old,now,"Bass 2小節目"),[{kind:"音",track:"Bass",first:2,last:2}]);
assert.equal(reads,3);
expect(b,a,"Bass 2小節目");
expect(blank,blank,"今と同じ");
expect(blank,song("CDEF","Track_01"),"ピアノ 1 1〜4小節");
expect(a,"?","今の曲を読み取れません");
expect("?",b,"前の形を読み取れません");
expect({},now,"曲の情報が足りず比べられません");
expect(a,a.replace("mix","  mix").replaceAll("part1","verse"),"音は同じ");
expect(a,a.replace("Bass","Lead"),"音は同じ");
expect(a,a.replace("C4:1/4","C4:1/8"),"Bass 1小節目");
expect(a,a.replace("at 1/1 D4:1/4\n    at 2/1 E4:1/4","at 2/1 E4:1/4\n    at 1/1 D4:1/4"),"音は同じ");
const shared=song("C").replace("\n}","\n  at bar 2 use part1\n}");
const split=shared.replace("at bar 2 use part1","clip other {\n bars 1\n at 0/1 C4:1/4\n }\n at bar 2 use other");
expect(shared,split,"音は同じ");
expect(song("CC"),split,"音は同じ");
expect(song("CCCCCCCC"),song("DCCCDDDD"),"Bass 1、5〜8小節");
const named='bars_name 2 1 "サビ"\n';
expect(named+a,named+b,"Bass 2小節目（サビ）");
expect(named+a,b,"Bass 2小節目、小節の名前");
expect(named+a,named.replace("サビ","A")+b,"Bass 2小節目、小節の名前");
expect(named+a,named+song("CGGF"),"Bass 2〜3小節");
const duo=a+"\n"+part("Pad","CDEF");
expect(a,duo,"Pad を追加");
expect(duo,a,"Pad を削除");
expect(duo,duo.replaceAll("D4","G4"),"全パート 2小節目");
expect(duo,song("CDEF","Pad")+"\n"+part("Bass","CDEF"),"音は同じ");
const twins=duo.replaceAll("instrument",'// @track-meta {"display_name":"弦"}\n  instrument');
expect(twins,twins.replace("D4","G4"),"弦（Bass） 2小節目");
expect(a,b.replace("Piano","Pad"),"Bass 2小節目、Bass の音色");
for (const [mix,kind] of [["70 0 0 0","音量"],["80 -5 0 0","左右"],["80 0 1 0","ミュート"],["80 0 0 1","ソロ"]])
  expect(duo,duo.replace("80 0 0 0",mix),"Bass の"+kind);
expect(a,a.replace("mix","fx 20000 1 0 0 0 0\n  mix"),"Bass のエフェクト");
expect(a,a.replace("mix","level 0 40 0\n  mix"),"Bass の音量の線");
expect(a,a.replace("120","110"),"テンポ");
expect(song("C---"),song("C---").replace("4/4","3/4"),"拍子");
expect(a,"song_volume 75\n"+a,"全体の音量");
expect(a,"chords song { C | G | }\n"+a,"コード進行");
expect(a,named+a,"小節の名前");
expect(a,song("CDEF-"),"5小節目を追加");
expect(a,song("CGDEF"),"2小節目を追加");
expect(song("CGDEF"),a,"2小節目を削除");
expect(a,song("FCDE"),"4小節目を曲の頭へ移動");
expect(song("FCDE"),a,"1小節目を4小節目へ移動");
expect(a,song("FGDE"),"Bass 1〜4小節");
expect(a,song("CCDEF"),"1小節目をもう一回");
const many=arr=>arr.map((notes,i)=>i?part("P"+i,notes):song(notes)).join("\n");
expect(many(["CCCC","CCCC","CCCC","CCCC","CCCC"]),many(["DCCC","DDDD","DDDC","DDCC","DCCC"]),
  "P1 1〜4小節、P2 1〜3小節、P3 1〜2小節、ほか2件");

expect(a,a.replace("Bass","Lead").replace("Piano","Pad"),"Lead の音色");
expect(a,b.replace("Bass","Lead"),"Bass を削除、Lead を追加");
expect(song("CCCCCCCCC"),song("DCDCDCDCD"),"Bass 1、3、5小節、ほか2か所");
expect(a,a.replace("at 0/1 C4:1/4","at 0/3840 C4:1/4(vel=70)"),"Bass 1小節目");
expect(a,a.replace("at 0/1 C4:1/4","at 0/3840 C4:1/4(vel=96,+25c)"),"Bass 1小節目");
expect(a,a.replace("at 0/1 C4:1/4","at 0/3840 C4:1/4(vel=96,offset=10ms)"),"Bass 1小節目");
expect(a,a.replace("mix","region "+"a".repeat(32)+" 4000 30 4410\n mix"),"Bass 2小節目");
expect(a,song("CGEF").replace("120","95"),"Bass 2小節目、テンポ");
expect(a,song("EFCD"),"3〜4小節を曲の頭へ移動");

const intro='bars_name 1 4 "イントロ"\n', chorus='bars_name 5 4 "サビ"\n';
const full=intro+chorus+song("CDEFGABC")+"\n"+part("Pad","GABCCDEF");
const change=(op,first,last,at)=>rangeEditor()(full,op,first,last,at).source;
const moved=change("move",5,9,1);
assert.deepEqual(expect(full,moved,"サビを曲の頭へ移動"),
  [{kind:"移動",track:null,first:5,last:8,to:1}]);
expect(full,moved.replace("サビ","大サビ"),"サビを曲の頭へ移動、小節の名前");
expect(full,moved.replace("mix 80","mix 70").replace("Piano","Pad"),"サビを曲の頭へ移動、Bass の音色、Bass の音量");
const removed=change("delete",5,9);
expect(full,removed,"サビを削除");
expect(removed,full,"サビを追加");
expect(full,change("space",2,4),"2〜3小節を追加");
expect(full,change("delete",2,3),"2小節目を削除");
const copy=rangeEditor();
copy(full,"copy",5,9);
expect(full,copy(full,"paste",1,2,1).source,"1〜4小節を追加");
expect(full,repeatBars(full,1,5),"1〜4小節をもう一回");
expect(full,repeatBars(full,5,9).replace("mix 80","mix 60"),"5〜8小節をもう一回、Bass の音量");
expect(full,full.replace("G4:1/4","D4:1/4").replace("A4:1/4","D4:1/4").replace("B4:1/4","D4:1/4").replace("at 7/1 C4","at 7/1 D4"),"Bass 5〜8小節（サビ）");
expect(song("CCCC"),song("CCCCC"),"Bass 5小節目、曲の長さ");
const similar=intro+chorus+song("CDEFCGAF");
expect(similar,rangeEditor()(similar,"move",5,9,1).source,"サビを曲の頭へ移動");
expect(full,removed.replace("イントロ","A"),"サビを削除、小節の名前");
expect(full,change("space",2,3).replace("mix 80","mix 75"),"2小節目を追加、Bass の音量");
expect(a,song("CGEF-"),"Bass 2小節目、曲の長さ");
expect(named+a,named+b.replace("Piano","Pad"),"Bass 2小節目（サビ）、Bass の音色");
console.log(tests+" checks passed");
const big=song("C").split("  clip")[0]+Array.from({length:500},(_,i)=>
  "clip c"+i+" {\n bars 1\n at 0/1 C4:1/4\n }\n at bar "+(i+1)+" use c"+i).join("\n")+"\n}";
const other=big.replace("C4","D4");
const l=parse(big),r=parse(other);
assert.equal(l.tracks[0].clips.length,500);
expect(l,r,"Bass 1小節目");
for (const [name,x,y] of [["parsed",l,r],["one parse",big,r],["two parses",big,other]]) {
  const samples=[];
  for(let i=0;i<65;i++){
    const start=performance.now();
    expect(x,y,"Bass 1小節目");
    if(i>=5) samples.push(performance.now()-start);
  }
  console.log(name,samples.sort((a,b)=>a-b)[30].toFixed(2),"ms median");
}

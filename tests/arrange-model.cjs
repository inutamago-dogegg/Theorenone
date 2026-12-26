// Clips split away from the bar line must survive every change to a range of bars.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const read = f=>fs.readFileSync(path.join(__dirname,"../src",f+".js"),"utf8");
const studio = read("studio");
const code = ["language","pattern","functions","model","volume-move","volume-line",
  "repeat-notes","repeat-changes","repeat-model","range-model","clip-edit"].map(read).join("\n")+
  "\n"+studio.slice(studio.indexOf("const placeDefaults"),studio.indexOf("function transformPanel"));
const {parse,blank,rangeEditor,repeatBars,clipProposal} =
  Function(code+"\nlet model;\nreturn {parse,blank,rangeEditor,repeatBars,clipProposal}")();
const bar = 3840;
const text = blank.replace("bars 4","bars 4\n"+[0,1,2,3].map(i=>
  "    at "+i+"/1 "+"CDEF"[i]+"4:1/4\n    at "+(2*i+1)+"/2 "+"CDEF"[i]+"5:1/4").join("\n"));
function clip(source,options) {
  const [change] = clipProposal(source,{track:"Track_01",placement:1,...options});
  const lines = source.split("\n");
  lines.splice(change.line-1,change.before.length,...change.after);
  return lines.join("\n");
}
const notes = s=>parse(s).plan.notes.map(n=>[n.start,n.pitch,n.len]).sort((a,b)=>a[0]-b[0]);
const places = s=>parse(s).tracks[0].places.map(q=>[q.start,q.stop]).sort((a,b)=>a[0]-b[0]);
const meter = "meter_at 3840 3/4\n";
for (const [base,at] of [[text,bar+960],[text,2*bar+1200],[meter+text,bar+960]]) {
  const cut = clip(base,{action:"split",tick:at});
  assert.deepEqual(notes(cut),notes(base));
  assert.deepEqual(notes(repeatBars(cut,1,2)),notes(repeatBars(base,1,2)));
  assert.deepEqual(notes(repeatBars(cut,2,4)),notes(repeatBars(base,2,4)));
  for (const [op,a,b,to] of [["move",1,2,5],["move",3,5,1],["delete",1,2],["delete",2,3],
    ["space",1,3],["copy",1,2]]) {
    const run = s=>{
      const edit = rangeEditor(), next = edit(s,op,a,b,to).source;
      return op==="copy" ? edit(next,"paste",a,b,1).source : next;
    };
    assert.deepEqual(notes(run(cut)),notes(run(base)),op+" "+a+" "+b+" at "+at);
  }
}
const cut = clip(text,{action:"split",tick:bar+960});
const later = places(repeatBars(cut,1,2));
assert.equal(later.at(-1)[0],2*bar+960);
console.log("arrange-model OK");

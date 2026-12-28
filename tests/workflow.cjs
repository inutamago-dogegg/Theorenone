const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const read=name=>fs.readFileSync("src/"+name+".js","utf8").replace(/\r/g,"");
const app=read("app"), slice=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert(i>=0&&j>i);return s.slice(i,j)};
const fields={noteLength:{value:"960"}}, ctx={assert,$:id=>fields[id],s:240,x:301,unit:1,rowHeight:20,pitch:60};
const run=code=>vm.runInNewContext(code,ctx);
run(read("commands"));
run(slice(app,"function inputLength","const drumTrack"));
const place=()=>run("(()=>{"+app.match(/let n = \{ start: Math.floor\(x \/ unit.*;/)[0]+"return n})()");
assert.equal(place().len,960);
assert.equal(place().start,240);
run("rememberLength(480)");
assert.equal(place().len,480);
fields.noteLength.value="-1";
assert.equal(place().len,960);
for(const tagName of ["I","DIV"]){
 const target={tagName},el={style:{},firstChild:{},querySelector:()=>tagName==="I"?target:{},setPointerCapture(){},hasPointerCapture:()=>false};
 Object.assign(ctx,{el,e:{target,clientX:0,clientY:0},src:"song",selected:9,past:[],n:{start:0,len:960,pitch:60},max:3840,clamp:(v,l,h)=>Math.min(h,Math.max(l,v)),draw(){el.style={}},document:{}});
 const win={addEventListener(){},removeEventListener(){}};
 Object.assign(el,{isConnected:true,ownerDocument:{defaultView:win}});
 Object.assign(ctx,{setInterval,clearInterval,model:{},p:{},onlyHere:false,showA:false,original:null,
   gridNotes:[ctx.n],c:{},selectedNotes:()=>[ctx.n],gridShift:()=>0,gridLabel:String});
 fields.noteLayer={children:[el]};
 run("(()=>{"+read("note-tools")+"\nNoteTools.drag(e,el,n,unit,s,max)})();");
 el.onpointermove({clientX:240,clientY:20});
 assert.equal(tagName==="I"?el.style.width:el.style.left,tagName==="I"?"1200px":"294px");
 run(slice(app,"document.onkeydown = (e) => {","  if (e.defaultPrevented")+"};");
 ctx.document.onkeydown({key:"Escape",preventDefault(){}});
 el.onpointerup?.();
 assert.equal(el.onpointerup,null);
 assert.equal(ctx.selected,9);
 assert.equal(ctx.past.length,0);
 assert.equal(ctx.src,"song");
}
const assistant=read("assistant");
let calls=0;
fields.execute={click(){calls++}};
ctx.field={value:"draft",style:{},focus(){}};
ctx.example={textContent:"example"};
ctx.box={querySelectorAll:()=>[ctx.example]};
Object.assign(ctx,{requestDraft:"",excludedTracks:new Set(),chosenTracks:new Set(),showProtection(){}});
run(slice(assistant,"field.oninput =","  const engine ="));
for(const [ctrlKey,isComposing] of [[false,false],[true,true],[true,false]])ctx.field.onkeydown({key:"Enter",ctrlKey,isComposing,preventDefault(){}});
assert.equal(calls,1);
ctx.example.onclick();
assert.equal(ctx.field.value,"draft");
run(slice(read("instruments"),"function applyComparison","function voicePalette"));
const track={end:1,places:[{row:0,bar:1,transpose:2},{row:1,bar:4}]}, lines=["a","b"];
Object.assign(ctx,{patch:(l,i,v)=>l[i]=v,placeText:p=>String(p.transpose)});
ctx.applyComparison(lines,track,"pitch",-6,track.places[0]);
assert.deepEqual(lines,["-4","b"]);
ctx.applyComparison(lines,track,"gain",-6);
assert.equal(lines[1],"  processor gain -6 0");
assert.throws(()=>ctx.applyComparison(lines,track,"gain",13));
assert.throws(()=>ctx.applyComparison(lines,track,"pitch",2,{section:"A"}));
assert.throws(()=>ctx.applyComparison(lines,{inserts:Array(16)},"gain",2));
Object.assign(fields,{source:{value:"draft",oninput(){}},error:{},restoreDraft:{}});
let retired;
Object.assign(ctx,{draftBase:"song",personalRecords:{
  value:()=>retired,write:(_,id,v)=>{retired=v;return true;},
  failure:"保存できませんでした。ディスクの空きを確かめてください",
},clearDraft(){},click:(id,f)=>ctx[id]=f});
run(slice(app,"function keepSource",'click("close"'));
ctx.revert();
assert.equal(fields.source.value,"song");
ctx.restoreDraft();
assert.equal(fields.source.value,"draft");
ctx.personalRecords.write=()=>false;
ctx.revert();
assert.equal(fields.source.value,"draft");
assert.match(fields.error.textContent,/下書きを別に残せません/);
// Run the edits through the score parser with the same undo path as the editor.
const song=vm.createContext({assert});
const scoreRun=code=>vm.runInContext(code,song);
for(const f of ["language","pattern","functions","model"])scoreRun(read(f));
scoreRun(slice(read("studio"),"const placeDefaults","function transformPanel"));
scoreRun(slice(read("instruments"),"function applyComparison","function voicePalette"));
scoreRun(`let src=blank.replace("bars 4","bars 4\\n    C4"),model=parse(src),past=[],future=[],showA=false;
const initial=src, handlers={}, click=(key,fn)=>handlers[key]=fn;
function update(next,record=true){const score=parse(next);if(record)past.push(src);src=next;model=score;return true;}`);
scoreRun(slice(app,"function edit(fn)",'click("compare"'));
scoreRun(`for (const mode of ["gain","pitch"]) {
  edit(lines=>applyComparison(lines,model.tracks[0],mode,-6));
  assert.equal(past.length,1);
  if(mode==="pitch") assert.equal(model.plan.notes[0].pitch,54);
  else assert.equal(model.tracks[0].inserts.at(-1).state,-6);
  handlers.undo();
  assert.equal(src,initial);
}`);
scoreRun(`
for (const [start,end,expected] of [
  [3840,11520,[[0,1],[3840,.5],[11520,1]]],
  [0,15360,[[0,.5],[15360,1]]],
]) {
  edit(lines=>applyBarGain(lines,model.tracks[0],start,end,-6));
  assert.deepEqual(model.plan.channels[0].automation.map(x=>[x.tick,x.value]),expected);
  handlers.undo();
  assert.equal(src,initial);
}
update(initial.replace("at bar 1 use part1","level 0 80 1\\n  level 7680 60 1\\n  at bar 1 use part1"));
edit(lines=>applyBarGain(lines,model.tracks[0],3840,11520,-6));
assert.deepEqual(model.plan.channels[0].automation.map(x=>[x.tick,x.value]),[[0,.8],[3840,.4],[7680,.3],[11520,.6]]);
assert.throws(()=>edit(lines=>applyBarGain(lines,model.tracks[0],0,3840,12)),/200%/);
`);
async function verifySave(){
  const requests=[], title={value:"Song"};
  const state={model:{},src:"content",songIdentity:1,activeFile:null,saving:false,takeRail:{active:false},
    $:()=>title,removeSavedDraft(){},markSong(){},msg(){},confirm(){return false},
    async songRequest(action,meta,body){
      requests.push({action,meta,body});
      return [{id:"song",version:"v1",path:"chosen.theo"}];
    }};
  vm.runInNewContext(slice(app,"async function saveSong",'click("save",'),state);
  await state.saveSong(false);
  assert.equal(requests[0].meta.id,undefined);
  await state.saveSong(false);
  assert.equal(requests[1].meta.id,"song");
  assert.equal(requests[1].meta.version,"v1");
  await state.saveSong(true);
  assert.equal(requests[2].meta.id,undefined);
  const before=state.activeFile;
  state.src="edited";
  state.songRequest=async()=>{throw Error("disk full")};
  await state.saveSong(false);
  assert.equal(state.activeFile,before);
  assert.equal(state.src,"edited");
  assert.equal(state.saving,false);
}
verifySave().catch(error=>{console.error(error);process.exitCode=1});

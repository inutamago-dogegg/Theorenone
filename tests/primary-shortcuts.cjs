const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const source = fs.readFileSync(__dirname + "/../src/commands.js", "utf8");
const theocore=require("./theocore.cjs");
const core=fs.readFileSync(theocore+"/js/keys.js","utf8").replaceAll("export function ","function ");
const defaults=new Map([...fs.readFileSync(theocore+"/src/keys.rs","utf8").matchAll(/"([^"]+)" => \(\s*"[^"]+",\s*"[^"]+",\s*"([^"]+)",?\s*\)/g)].map(([,id,keys])=>[id,keys.split(" ")]));
for (const platform of ["Win32", "MacIntel", "Linux x86_64"]) {
  const mac = platform === "MacIntel";
  const ctx = {navigator:{platform}, localStorage:{shortcuts:'{"custom":"Ctrl+Alt+KeyB"}'}};
  ctx.TheoKeys=vm.runInNewContext("(()=>{"+core+";return {chord,find,focus,label}})()");
  ctx.rows=[...defaults].map(([id,keys])=>({id,scopes:[],keys:keys.map(key=>({key}))}));
  ctx.rows.push({id:"custom",scopes:[],keys:[{key:"Mod+Alt+B"}]});
  vm.runInNewContext(source+"\ncommandRows=rows", ctx);
  const {primaryModifier, shortcutLabel, commandChord, shortcutTarget} = ctx;
  const ctrl = {ctrlKey:true}, cmd = {metaKey:true}, main = mac ? cmd : ctrl;
  assert.equal(primaryModifier(cmd), mac);
  assert.equal(primaryModifier(ctrl), true);
  assert.equal(primaryModifier({type:"pointerdown", ...ctrl}), !mac);
  assert.equal(primaryModifier({type:"pointerdown", ...cmd}), mac);
  for (const type of ["wheel","pointermove"]) {
    assert.equal(primaryModifier({type,...ctrl}), true);
    assert.equal(primaryModifier({type,...cmd}), mac);
  }
  for (const [code,id] of Object.entries({KeyZ:"undo",KeyS:"save",KeyK:"commands",KeyO:"open"})) {
    assert.equal(shortcutTarget({...main,code}), id);
    assert.equal(shortcutTarget({...ctrl,code}), id);
    assert.equal(shortcutTarget({...cmd,code}), mac ? id : null);
  }
  for (const code of ["KeyD","KeyE"]) assert.equal(commandChord({...main,code}), "Mod+"+code.slice(-1));
  const option = {...main,altKey:true,key:"∫",code:"KeyB"};
  assert.equal(commandChord(option),"Mod+Alt+B");
  assert.equal(shortcutTarget(option),"custom");
  if (!mac) assert.equal(commandChord({...option,getModifierState:k=>k==="AltGraph"}),null);
  assert.equal(shortcutTarget({...main,shiftKey:true,code:"KeyZ"}),"redo");
  assert.equal(shortcutTarget({...main,code:"KeyS",isComposing:true}), null);
  assert.equal(shortcutTarget({...main,code:"KeyK",keyCode:229}), null);
  for (const code of ["KeyQ","KeyH","Space"]) assert.equal(shortcutTarget({...cmd,code,key:code==="Space"?" ":code.slice(-1)}),null);
  for (const [label,display] of [["Ctrl+KeyK","⌘K"],["検索 Ctrl K","検索 ⌘K"],
    ["Ctrl+Shift+KeyS","⌘Shift+S"],["Ctrl＋ホイール","⌘ホイール"],["Ctrl+E","⌘E"]])
    assert.equal(shortcutLabel(label),mac ? display : label);
}
// Build the same catalogue as the palette, including actions without a default.
const html=fs.readFileSync("src/index.html","utf8");
const buttons=[...html.matchAll(/<button\s+id="([^"]+)"/g)].map(([,id])=>({id,textContent:id,onclick:true,closest:()=>null}));
const fields={workspace:{querySelectorAll:()=>[]},listening:{backstep:()=>backstep}};
const old=JSON.stringify({undo:"Ctrl+KeyZ",redo:"Ctrl+KeyR",del:"F7",saveAs:"F8",copy:"F9"});
let backstep=true, removed=0;
const env={localStorage:{shortcuts:old},document:{querySelectorAll:s=>s.includes("data-view") ? [] : buttons,querySelector:()=>null},
  $:id=>fields[id],releaseKeys(){},boardCommands:["テスト"],model:{tracks:[{}],lines:[]},ti:0,
  TheoKeys:vm.runInNewContext("(()=>{"+core+";return {chord,find,focus,label}})()")};
const run=s=>vm.runInNewContext(s,env);
run(source);
run(fs.readFileSync("src/song-tools.js","utf8"));
run(fs.readFileSync("src/finish-tools.js","utf8"));
assert.deepEqual({...env.previousKeys()},{redo:"Ctrl+KeyR",delete:"F7","save-as":"F8",clipDuplicate:"F9"});
assert.equal(env.localStorage.shortcuts,old);
const actions=env.commandActions(), ids=new Set(actions.map(a=>a.id));
assert.equal(ids.size,actions.length);
// 「表示」の一部は、同じ所を開く元のボタンの名前で一度だけ並ぶ。
const same={viewAI:"control",viewReset:"resetLayout"}, tabs={viewRoll:'data-view="Arrange"',viewMix:'data-view="Mix"',viewEffects:'id="effectsTab"'};
for (const b of buttons) {
  if (tabs[b.id]) assert(html.includes(tabs[b.id]),b.id);
  else assert(ids.has(run("commandId("+JSON.stringify(same[b.id] ?? b.id)+")")),b.id);
}
for (const id of ["cut","copy","paste","duplicate","delete","select-all","focus.pan","panel.テスト","song.fit"]) assert(ids.has(id),id);
for (const id of ["fresh","find","saveAs","del"]) assert(!ids.has(id));
env.rows=actions.map(({id})=>({id,scopes:[],keys:(defaults.get(id)||run("localCommandKeys")[id]||[]).map(key=>({key}))}));
const keys=env.rows.flatMap(r=>r.keys.map(k=>k.key));
assert.equal(new Set(keys).size,keys.length);
run("commandRows=rows");
assert.equal(env.commandLabel("song.fit"),"Shift+X");
for (const [id,letter] of Object.entries({cut:"X",copy:"C",paste:"V",duplicate:"D","select-all":"A"})) {
  const row=env.rows.find(r=>r.id===id);
  const original={key:letter.toLowerCase(),code:"Key"+letter,ctrlKey:true};
  assert.equal(env.shortcutTarget(original),id);
  row.keys=[{key:"Alt+"+letter}];
  assert.equal(env.shortcutTarget(original),null);
  assert.equal(env.shortcutTarget({...original,ctrlKey:false,altKey:true}),id);
}
assert.equal(env.commandLabel("redo"),"Ctrl+Y / Ctrl+Shift+Z");
assert.equal(env.commandLabel("delete"),"Delete / Backspace");
const app=fs.readFileSync("src/app.js","utf8");
run(app.slice(app.indexOf("function spacePlays"),app.indexOf("function runEditCommand")));
env.runEditCommand=id=>{assert.equal(id,"delete");removed++;return true};
const press=target=>env.document.onkeydown({target,key:"Backspace",code:"Backspace",preventDefault(){}});
press({});
assert.equal(removed,0);
backstep=false;
let entering=true, picked=[];
Object.assign(env,{selectedNotes:()=>picked,repeatSelection:{range:()=>null},AudioLanes:{selectedIndex:()=>-1}});
fields.listening.entering=()=>entering;
press({});
assert.equal(removed,0);
picked=[{}];
press({});
assert.equal(removed,1);
picked=[]; removed=0; entering=false;
run("pressedControl=null");
assert(env.spacePlays({code:"Space",key:" ",target:{tagName:"INPUT",type:"number",matches:s=>s.includes("number")}}));
for (const type of ["text","number"]) press({tagName:"INPUT",type});
assert.equal(removed,0);
press({});
assert.equal(removed,1);
console.log("primary shortcuts OK");

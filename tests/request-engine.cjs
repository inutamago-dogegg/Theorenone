const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const load = (file, name, env = {}) =>
  vm.runInNewContext(fs.readFileSync("src/"+file+".js","utf8")+"\n"+name,env);
const usesAI = load("assistant","requestUsesAI");
const listeners = {}, messages = [];
const panel = {addEventListener(type,fn){listeners[type]=fn;}};
const elements = {aiContent:panel,engine:{selectedIndex:1},provider:{value:"codex",getClientRects:()=>[{}]}};
const watch = load("codex","watchCodexPanel",{
  $:id=>elements[id], document:{addEventListener(){}}, window:{addEventListener(){}},
  MutationObserver:class {observe(){}}, getComputedStyle:()=>({visibility:"visible"}),
  queueMicrotask:fn=>fn(),fetch:async path=>{messages.push(path);return {ok:true,text:async()=>""};},
});
watch();
assert.deepEqual(messages,[]);
function fire(type,id) {
  listeners[type]({type,target:{id,closest:css=>css.split(",").includes("#"+id)}});
}
fire("focusin","engine");
assert.deepEqual(messages,[]);
fire("focusin","prompt");
fire("click","speakRequest");
elements.provider.value="local";
fire("change","provider");
elements.provider.value="codex";
fire("click","speakRequest");
assert.deepEqual(messages,["/codex/prepare","/codex/hide","/codex/prepare"]);
for (const [engine,chosen,expected] of [
  [undefined,undefined,true],["command",undefined,true],["command","1",false],
  ["ai",undefined,true],["ai","1",true],
]) assert.equal(usesAI(Object.freeze({requestEngine:engine,requestEngineChosen:chosen})),expected);

(async()=>{
  const calls = [], document = {};
  const input = load("speech","speechInput",{document,fetch:async(path,options)=>{
    assert.equal(options.method,"POST");
    assert.equal(options.headers["X-Theorenone"],"1");
    assert.equal(options.body,undefined);
    calls.push(path);
    return {ok:true,text:async()=>"yes"};
  }});
  const field = {value:"途中🎵",focus(){document.activeElement=this;},
    setSelectionRange(a,b){assert.deepEqual([a,b],[4,4]);}};
  assert(await input.ready());
  assert(await input.ready());
  assert(await input.start(field));
  document.activeElement = null;
  assert.equal(await input.start({...field,focus(){}}),false);
  assert.deepEqual(calls,["/speech/ready","/speech/start"]);
  console.log("request engine and speech OK");
})();

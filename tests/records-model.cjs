const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const storage = new Map(), messages = [], calls = [];
let channel, fail = false, doc = {version:1, rows:[], source:""};
const env = vm.createContext({
  structuredClone, crypto:require("node:crypto").webcrypto, requestAnimationFrame(){},
  notice:s=>messages.push(s),
  localStorage:{getItem:k=>storage.get(k), setItem:(k,v)=>storage.set(k,v)},
  BroadcastChannel:class {constructor(){channel=this} postMessage(){}},
  XMLHttpRequest:class {
    open(method,url){this.url=url}
    setRequestHeader(){}
    send(body){
      const data = JSON.parse(body);
      calls.push(data);
      this.status = fail ? 400 : 200;
      if (!fail && data.legacy) doc = {...doc,rows:data.legacy,source:data.source};
      this.responseText = JSON.stringify(doc);
    }
  }
});
vm.runInContext(fs.readFileSync("src/records.js","utf8"),env);
const {getList,saveList} = env;
const legacy = JSON.stringify([{name:"a",voice:3},{name:"a",voice:3}]);
storage.set("voiceLibrary",legacy);
const sounds = getList("voiceLibrary");
assert.equal(JSON.stringify(sounds),legacy);
assert.notEqual(doc.rows[0].id, doc.rows[1].id);
channel.onmessage({data:"voiceLibrary"});
getList("voiceLibrary");
assert.equal(calls.filter(c=>c.legacy).length,1);
assert(saveList("voiceLibrary",sounds.slice(1),sounds));
assert.deepEqual(calls.at(-1),{put:[],remove:[doc.rows[0]]});
assert.equal(storage.get("voiceLibrary"),legacy);
doc = {version:1, rows:[{id:"x",value:{uuid:"x",text:"old"}}]};
const prefs = getList("preferences");
prefs[0].text = "new";
fail = true;
assert.equal(saveList("preferences",prefs),false);
assert.equal(getList("preferences")[0].text,"old");
assert.equal(messages.at(-1),"保存できませんでした。ディスクの空きを確かめてください");
assert.deepEqual(calls.at(-1),{put:[{id:"x",value:{uuid:"x",text:"new"}}],remove:[]});
const count = calls.length;
assert(saveList("references",[{uuid:"r"}]));
assert.equal(getList("references")[0].uuid,"r");
assert.equal(calls.length,count);
fail = false;
const damaged = '["start,1",broken,"end",{"x":';
storage.set("soundStars", damaged);
assert.equal(JSON.stringify(getList("soundStars")), '["start,1","end"]');
assert.equal(storage.get("soundStars"),damaged);
// A partial import retried with the same input must assign the same identities.
const drafts = JSON.stringify([{name:"example",text:"abc"},{name:"example",text:"abc"},false,false,null]);
storage.set("songDrafts",drafts);
doc = {version:1,rows:[],source:""};
const original = getList("songDrafts");
assert.equal(original.length,4);
assert.equal(new Set(original.map(d=>d.key)).size,4);
assert.deepEqual(Array.from(original.slice(1),d=>d.unreadable),[false,false,null]);
doc = {version:1,rows:[],source:""};
assert.equal(JSON.stringify(getList("songDrafts")),JSON.stringify(original));
assert.equal(storage.get("songDrafts"),drafts);
fail = true;
const missing = getList("songDrafts");
const failedRead = calls.length;
assert.equal(saveList("songDrafts",[...missing,{key:"added",text:"x"}]),false);
assert.equal(calls.length,failedRead);
const records = vm.runInContext("personalRecords",env);
assert.equal(records.write("codex","reply",{prompt:"example"},"song"),false);
assert.equal(records.value("codex","reply","song").prompt,"example");
// Exercise the real input and close handlers with a controllable timer.
const source = {value:""}, editor = {addEventListener(){},close(){}};
const writes = [], events = {}, timers = new Set();
const app = fs.readFileSync("src/app.js","utf8");
const editorContext = vm.createContext({
  titleTimer:0,crypto:env.crypto,src:"base", $:id=>id==="source"?source:id==="editor"?editor:{},
  personalRecords:{value(){},write(...args){ writes.push(args); return true; }},
  setTimeout(fn,ms){ assert.equal(ms,300); timers.add(fn); return fn; },
  clearTimeout(fn){ timers.delete(fn); },
  document:{hidden:true,addEventListener:(id,fn)=>events[id]=fn},
  window:{addEventListener:(id,fn)=>events[id]=fn},click:(id,fn)=>events[id]=fn,
});
vm.runInContext(app.slice(app.indexOf("let draftBase,"),app.indexOf('click("apply",',app.indexOf("let draftBase,")))+
  '\ndraftBase = src;',editorContext);
for (const text of ["a","ab","abc"]) { source.value = text; source.oninput(); }
assert.equal(writes.length,0);
assert.equal(timers.size,1);
events.close();
assert.equal(timers.size,0);
assert.equal(writes.length,1);
assert.equal(writes[0][2].text,"abc");
assert.equal(writes[0][2].base,"base");
source.value = "next";
source.oninput();
events.visibilitychange();
events.pagehide();
assert.equal(writes.length,2);
assert.equal(writes[1][2].text,"next");
console.log("records model OK");

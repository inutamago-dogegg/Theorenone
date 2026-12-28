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
console.log("records model OK");

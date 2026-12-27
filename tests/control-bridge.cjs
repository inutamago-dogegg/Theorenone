const fs = require("node:fs"), vm = require("node:vm"), assert = require("node:assert/strict");
let calls = 0, ticket = true, disconnected = 0;
let hide, closed = false;
const ctx = vm.createContext({
  addEventListener(name,fn){ if(name==="pagehide") hide=fn; },
  async fetch(path,options){
    if (path === "/control/poll") return {ok:false,async text(){return "接続キーを確認してください"}};
    closed=path==="/control/disconnect" && options.keepalive;},
  setTimeout, Blob, notices:[], msg(text){ ctx.notices.push(text); }, $:()=>null,
  crypto:require("node:crypto"), theoTakes:{closing:false},
  diskDraft(body,path) {
    if (path === "/control/disconnect") { disconnected++; return ""; }
    assert.equal(path,"/control/start");
    assert.equal(JSON.parse(body).id,"ticket");
    const ok=ticket; ticket=false; return JSON.stringify(ok);
  },
  counted(){ calls++; return {ok:true}; }
});
const run = code => vm.runInContext(code,ctx);
run(fs.readFileSync("src/control.js","utf8"));
run('operate=counted; token="active"');
const deliver = () => run('controlDelivery("active",{id:"ticket",data:{}},0)');
assert.ok(deliver().ok);
assert.equal(deliver(),undefined);
ticket=true;
run('token="other"'); assert.equal(deliver(),undefined);
run('token="active"; theoTakes.closing=true'); assert.equal(deliver(),undefined);
run('theoTakes.closing=false; approvalEpoch++'); assert.ok(deliver().error);
run('disconnectControl()'); assert.equal(deliver(),undefined);
assert.equal(disconnected,1);
run('token="active"; approvalEpoch=0');
hide();
assert.equal(closed,true);
assert.equal(deliver(),undefined);
assert.equal(calls,1);
// Another screen connected: this one stops and says so once.
run('token="old"');
run("poll()").then(()=>{
  assert.equal(run("token"),null);
  assert.equal(run("connected"),false);
  assert.deepEqual(ctx.notices,["別の画面で接続しました"]);
  console.log("control-bridge OK");
}).catch(e=>{console.error(e);process.exitCode=1});
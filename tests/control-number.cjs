const fs = require("node:fs"), vm = require("node:vm"), assert = require("node:assert/strict");
let writes = [], effects = [], reply = "conflict";
const context = vm.createContext({
  crypto:require("node:crypto"), src:"old", original:null, showA:false,
  diskVersion:4, draftVersion:6, rescueInPlace:false,
  tr:{name:"one"}, p:{name:"clip",bar:1}, protection:null,
  document:{querySelector:()=>null}, clipProposal:(_, changes)=>changes,
  parse:text=>({text,plan:{notes:[]}}), protect(){},
  diskDraft(body,path) {
    assert.equal(path,"/control/commit");
    writes.push(JSON.parse(body));
    if (reply instanceof Error) throw reply;
    return reply;
  },
  mirrorDraft(){throw Error("quota")},
  $:id=>({click(){effects.push(id)}}),
  showProposed(){},
  update(text,record,keep,commit){effects.push([text,commit.parsed.text]);return true},
  msg(){},
});
vm.runInContext(fs.readFileSync("src/control.js","utf8"),context);
const run = () => vm.runInContext('operate({method:"propose",base:revision,changes:[{line:1,before:["old"],after:["new"]}]},"ticket")',context);
assert.throws(run,/別の画面/);
reply = Error("full");
assert.throws(run,/full/);
assert.deepEqual(effects,[]);
assert.equal(context.diskVersion,4);
assert.equal(context.draftVersion,6);
assert.equal(vm.runInContext("review",context),null);
reply = '{"pending":true,"revision":"prior"}';
assert.equal(run().revision,"prior");
assert.deepEqual(effects,[]);
reply = "";
assert.equal(run().pending,true);
assert.equal(context.diskVersion,7);
assert.deepEqual(effects,["compare",["new","new"]]);
const {draft} = writes.at(-1);
assert.equal(draft.score,"old");
assert.equal(JSON.parse(draft.pending).review.expected,"new");
vm.runInContext("automatic=true",context);
assert.equal(run().pending,false);
assert.equal(writes.at(-1).draft.score,"new");
assert.equal(writes.at(-1).draft.pending,null);
console.log("control-number OK");

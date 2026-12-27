const fs = require("node:fs"), assert = require("node:assert/strict");
// Adapter-specific: replace this check when the exec transport changes.
function checkExec(args) {
  assert.deepEqual(args,["exec","--sandbox","read-only","--ephemeral","--skip-git-repo-check","--color","never","-"]);
}
checkExec(process.argv.slice(2));

// Keep these isolation checks for every transport.
assert.deepEqual(fs.readdirSync("."),[]);
assert.equal(process.env.THEORENONE_SESSION,undefined);
const input = JSON.parse(fs.readFileSync(0,"utf8").split("\n").at(-1));
const {request,score,correction} = input;
if (request === "login" || request === "limit" || request === "network") {
  console.error({login:"401 Unauthorized",limit:"usage limit",network:"offline"}[request]);
  process.exit(1);
}
if (request === "shutdown") {
  const child = require("node:child_process").spawn(process.execPath,["-e","setTimeout(()=>{},15000)"],
    {stdio:"ignore",windowsHide:true});
  child.once("spawn",()=>fs.writeFileSync(process.env.THEORENONE_TEST_READY,process.pid+" "+child.pid));
} else if (request === "broken") {
  console.log("{{bad response");
} else if (request === "timeout") {
  setTimeout(()=>{},30000);
} else {
  const outside = request === "outside" || request === "protected" || (request === "repair" && !correction);
  const [line,original] = score.find(([,s]) => outside ? s.startsWith("tempo ") : s.trim().startsWith("mix "));
  function idea(gain) {
    return {name:"音量"+gain,summary:"伴奏の音量を"+gain+"にします",
      changes:[{line,before:[original],after:[outside ? "tempo 140" : original.replace(/mix \d+/,"mix "+gain)]}]};
  }
  if (request.startsWith("記号")) assert.equal(request,"記号 & echo INJECTED > marker ; $(exit 1) | %PATH%");
  const first = idea(60);
  if (request==="partial") {
    for (const [n,s] of score.filter(([,s])=>s.trim().startsWith("mix ")).slice(1))
      first.changes.push({line:n,before:[s],after:[s.replace(/mix \d+/,"mix 45")]});
  }
  setTimeout(()=>console.log(JSON.stringify({ideas:["two","partial"].includes(request) ? [first,idea(50)] : [first]})),
    request.startsWith("wait") ? 950 : 0);
}

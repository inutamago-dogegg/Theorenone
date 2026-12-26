const fs = require("node:fs"), assert = require("node:assert/strict");
const args = process.argv.slice(2);
assert.deepEqual(args,["exec","--sandbox","read-only","--ephemeral","--skip-git-repo-check","--color","never","-"]);
assert.deepEqual(fs.readdirSync("."),[]);
assert.equal(process.env.THEORENONE_SESSION,undefined);
const input = JSON.parse(fs.readFileSync(0,"utf8").split("\n").at(-1));
const {request,score,correction} = input;
if (request === "login" || request === "limit" || request === "network") {
  console.error({login:"401 Unauthorized",limit:"usage limit",network:"offline"}[request]);
  process.exit(1);
}
if (request === "broken") {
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
  setTimeout(()=>console.log(JSON.stringify({ideas:request==="two" ? [idea(60),idea(50)] : [idea(60)]})),
    request.startsWith("wait") ? 950 : 0);
}

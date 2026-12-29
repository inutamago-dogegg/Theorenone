const fs = require("node:fs"), assert = require("node:assert/strict");
// Keep these isolation checks for every transport.
assert.deepEqual(fs.readdirSync("."),[]);
assert.equal(process.env.THEORENONE_SESSION,undefined);
const input = JSON.parse(fs.readFileSync(0,"utf8").split("\n").at(-1));
const {request,score,correction} = input;
if (request === "login" || request === "limit" || request === "network") {
  console.error({login:"401 Unauthorized",limit:"usage limit",network:"offline"}[request]);
  process.exit({login:10,limit:11,network:12}[request]);
}
if (request === "shutdown") {
  // Epoch milliseconds: when the system started this process and when the script got to run.
  fs.writeFileSync(process.env.THEORENONE_TEST_READY+".times",Math.round(performance.timeOrigin)+" "+Date.now());
  const child = require("node:child_process").spawn(process.execPath,["-e","process.stdin.resume()"],
    {stdio:["pipe","ignore","ignore"],windowsHide:true});
  child.once("spawn",()=>fs.writeFileSync(process.env.THEORENONE_TEST_READY,process.pid+" "+child.pid));
} else if (request === "broken") {
  console.log("{{bad response");
} else if (request === "timeout") {
  setTimeout(()=>{},30000);
} else if (request.startsWith("歪ませ")) {
  // Give the last part drive, or raise the drive it already has.
  const fx = score.findLast(([,s]) => /^\s*fx /.test(s)), mix = score.findLast(([,s]) => s.trim().startsWith("mix "));
  const [line,before] = fx ?? mix, wanted = "  fx 22000 "+(fx ? 80 : 40)+" 0 0 0 0";
  console.log(JSON.stringify({ideas:[{name:"太く唸る",summary:"歪みを足します",
    changes:[{line,before:[before],after:fx ? [wanted] : [before,wanted]}]}]}));
} else if (request.startsWith("ベース")) {
  // Add a bass to a four-bar song, then change only its last bar.
  const last = score.at(-1)[0], row = score.findIndex(([,s]) => s.startsWith("track Bass"));
  const changes = row < 0 ? [{line:last+1,before:[],after:['track Bass {','  instrument "Finger Bass"','  mix 76 0 0 0',
    '  clip bass {','    bars 4',...[0,1,2,3].map(n => "    at "+n+"/1 C2:1/2"),'  }','  at bar 1 use bass','}']}]
    : score.slice(row).filter(([,s]) => s.includes("at 3/1 ")).map(([line,s]) =>
      ({line,before:[s],after:["    at 3/1 C2:1/4","    at 13/4 G2:1/4"]}));
  setTimeout(()=>console.log(JSON.stringify({ideas:[{name:row < 0 ? "ルートを2拍ずつ" : "最後だけ5度へ",summary:row < 0 ? "1〜4小節に、2拍ずつ伸ばすベースを足します" : "4小節目の後半を5度上へ動かします",changes}]})),
    request.includes("ゆっくり") ? 950 : 0);
} else {
  const outside = request === "outside" || request === "protected" || (request === "repair" && !correction);
  const [line,original] = score.find(([,s]) => outside ? s.startsWith("tempo ") : s.trim().startsWith("mix "));
  function idea(gain) {
    return {name:"音量"+gain,summary:"伴奏の音量を"+gain+"にします",
      changes:[{line,before:[original],after:[outside ? "tempo 140" : original.replace(/mix \d+/,"mix "+gain)]}]};
  }
  if (request.startsWith("記号")) assert.equal(request,"記号 & echo INJECTED > marker ; $(exit 1) | %PATH%");
  const first = idea(request==="wait quieter" ? 55 : 60);
  if (request==="partial") {
    for (const [n,s] of score.filter(([,s])=>s.trim().startsWith("mix ")).slice(1))
      first.changes.push({line:n,before:[s],after:[s.replace(/mix \d+/,"mix 45")]});
  }
  setTimeout(()=>console.log(JSON.stringify({ideas:["two","partial"].includes(request) ? [first,idea(50)] : [first]})),
    request.startsWith("wait") ? 950 : 0);
}

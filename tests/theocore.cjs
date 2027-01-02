// 参照しているTheocoreのフォルダ。版は Cargo.lock が決める。
const {execFileSync} = require("node:child_process"), os = require("node:os"), path = require("node:path");
// 試験は自分用のHOMEで動く。cargoだけは、入れてある場所を本来のHOMEから探す。
const env = process.platform === "win32" ? process.env : {...process.env, HOME:os.userInfo().homedir};
// 一つのOSの分だけを調べ、要らない部品の取り寄せを減らす。
const graph = JSON.parse(execFileSync("cargo", ["metadata","--format-version","1","--locked","--filter-platform","x86_64-unknown-linux-gnu"],
  {cwd:path.join(__dirname,".."),env,encoding:"utf8",maxBuffer:1<<28}));
module.exports = path.dirname(graph.packages.find(p => p.name === "theocore").manifest_path);

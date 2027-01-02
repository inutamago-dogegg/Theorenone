// 参照しているTheocoreのフォルダ。版は Cargo.lock が決める。
const {execFileSync} = require("node:child_process"), path = require("node:path");
const graph = JSON.parse(execFileSync("cargo", ["metadata","--format-version","1","--locked"], {cwd:path.join(__dirname,".."),encoding:"utf8",maxBuffer:1<<28}));
module.exports = path.dirname(graph.packages.find(p => p.name === "theocore").manifest_path);

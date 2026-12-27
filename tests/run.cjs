const path = require("node:path");
let names = process.argv.slice(2);
if (!names.length) throw Error("node tests/run.cjs model save-server … または --all、--part 1/4");
// 一覧は suites.json。--part 2/4 は、四つに分けた二つ目だけを流す。
if (names[0] === "--all") names = require("./suites.json");
else if (names[0] === "--part") {
  const [part, parts] = names[1].split("/").map(Number);
  names = require("./suites.json").filter((_, i) => i % parts === part - 1);
}
const files = names.map(arg => {
  const name = arg.replace(/\.cjs$/, "");
  if (!/^[\w-]+$/.test(name) || ["run","app","fake-codex","save-request","native-save"].includes(name))
    throw Error("Invalid suite: " + name);
  return path.join(__dirname, name + ".cjs");
});
require("./app.cjs").run(files).catch(error => { console.error(error); process.exitCode = 1; });

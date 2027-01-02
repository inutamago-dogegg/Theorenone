const path = require("node:path");
let names = process.argv.slice(2);
if (!names.length) throw Error("node tests/run.cjs model save-server … または --all、--part 1/4、--near origin/main 1/2");
// 一覧は suites.json。--part 2/4 は、四つに分けた二つ目だけを流す。
if (names[0] === "--all") names = require("./suites.json");
else if (names[0] === "--part") {
  const [part, parts] = names[1].split("/").map(Number);
  names = require("./suites.json").filter((_, i) => i % parts === part - 1);
}
// 変えた所の近くと、作る人の一連の操作だけを流す。全部は公開の前に一度流す。
else if (names[0] === "--near") {
  const near = require("./near.cjs"), [part, parts] = (names[2] ?? "1/1").split("/").map(Number);
  names = near.pick(near.changed(names[1])).filter((_, i) => i % parts === part - 1);
  console.log("流す試験", names.length, names.join(" "));
}
const files = names.map(arg => {
  const name = arg.replace(/\.cjs$/, "");
  if (!/^[\w-]+$/.test(name) || ["run","theocore","app","near","fake-codex","save-request","native-save","native-refs","native-keep"].includes(name))
    throw Error("Invalid suite: " + name);
  return path.join(__dirname, name + ".cjs");
});
require("./app.cjs").run(files).catch(error => { console.error(error); process.exitCode = 1; });

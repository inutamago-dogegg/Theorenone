const path = require("node:path");
const names = process.argv.slice(2);
if (!names.length) throw Error("node tests/run.cjs model save-server …");
const files = names.map(arg => {
  const name = arg.replace(/\.cjs$/, "");
  if (!/^[\w-]+$/.test(name) || ["run","app","fake-codex","save-request","native-save"].includes(name))
    throw Error("Invalid suite: " + name);
  return path.join(__dirname, name + ".cjs");
});
require("./app.cjs").run(files).catch(error => { console.error(error); process.exitCode = 1; });

// 途中のpushで流す試験を選ぶ: 作る人の一連の操作と記録の守り(core.json)、変えた試験、変えたソースと同じ名で始まる試験。
const {execFileSync} = require("node:child_process");
const fs = require("node:fs"), path = require("node:path");
const all = require("./suites.json"), core = require("./core.json");

exports.pick = changed => {
  const text = new Map(all.map(name => [name, fs.readFileSync(path.join(__dirname, name + ".cjs"), "utf8")]));
  const names = new Set(core);
  for (const file of changed) {
    const base = path.basename(file).replace(/\.\w+$/, ""), word = base.split(/[-_]/)[0];
    for (const [name, code] of text) {
      if (file.startsWith("tests/") ? name === base || code.includes("./" + base)
        : file.startsWith("src/") && base !== "main" && base !== "app" && base !== "index" &&
          (name.split("-")[0] === word || code.includes('"' + base + '"') || code.includes("src/" + path.basename(file))))
        names.add(name);
    }
  }
  return all.filter(name => names.has(name));
};

exports.changed = base => execFileSync("git", ["diff", "--name-only", base + "...HEAD"], {encoding:"utf8"}).split("\n").filter(Boolean);

// Every script shares one page, so a second function of the same name silently replaces the first.
const fs = require("node:fs"), assert = require("node:assert/strict");
const html = fs.readFileSync("src/index.html", "utf8");
const files = [...html.matchAll(/<script src="\/([\w-]+\.js)"/g)].map(m => m[1])
  .filter(file => fs.existsSync("src/" + file)); // fflate comes from node_modules
assert(files.length > 20);
const owner = new Map(), twice = [];
for (const file of files) {
  const text = fs.readFileSync("src/" + file, "utf8");
  for (const [, name] of text.matchAll(/^(?:async )?(?:function\*?|const|let|class) ([\w$]+)/gm)) {
    if (owner.has(name)) twice.push(name + ": " + owner.get(name) + ", " + file);
    owner.set(name, file);
  }
}
assert.deepEqual(twice, []);
console.log("globals OK", owner.size);

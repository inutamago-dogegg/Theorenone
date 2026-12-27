const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const source = fs.readFileSync(__dirname + "/../src/commands.js", "utf8");
for (const platform of ["Win32", "MacIntel", "Linux x86_64"]) {
  const mac = platform === "MacIntel";
  const ctx = {navigator:{platform}, localStorage:{shortcuts:'{"custom":"Ctrl+Alt+KeyB"}'}};
  vm.runInNewContext(source, ctx);
  const {primaryModifier, shortcutLabel, chordName, shortcutTarget, reservedShortcut} = ctx;
  const ctrl = {ctrlKey:true}, cmd = {metaKey:true}, main = mac ? cmd : ctrl;
  assert.equal(primaryModifier(cmd), mac);
  assert.equal(primaryModifier(ctrl), true);
  assert.equal(primaryModifier({type:"pointerdown", ...ctrl}), !mac);
  assert.equal(primaryModifier({type:"pointerdown", ...cmd}), mac);
  for (const type of ["wheel","pointermove"]) {
    assert.equal(primaryModifier({type,...ctrl}), true);
    assert.equal(primaryModifier({type,...cmd}), mac);
  }
  for (const [code,id] of Object.entries({KeyZ:"undo",KeyS:"save",KeyK:"commands",KeyO:"open"})) {
    assert.equal(shortcutTarget({...main,code}), id);
    assert.equal(shortcutTarget({...ctrl,code}), id);
    assert.equal(shortcutTarget({...cmd,code}), mac ? id : null);
  }
  for (const code of ["KeyD","KeyE"]) assert.equal(chordName({...main,code}), "Ctrl+"+code);
  const option = {...main,altKey:true,key:"∫",code:"KeyB"};
  assert.equal(chordName(option),"Ctrl+Alt+KeyB");
  assert.equal(shortcutTarget(option),"custom");
  assert.equal(shortcutTarget({...main,shiftKey:true,code:"KeyZ"}),"redo");
  assert.equal(shortcutTarget({...main,code:"KeyS",isComposing:true}), null);
  assert.equal(shortcutTarget({...main,code:"KeyK",keyCode:229}), null);
  for (const code of ["KeyQ","KeyH","Space"]) assert(reservedShortcut({...cmd,code}));
  for (const [label,display] of [["Ctrl+KeyK","⌘K"],["検索 Ctrl K","検索 ⌘K"],
    ["Ctrl+Shift+KeyS","⌘Shift+S"],["Ctrl＋ホイール","⌘ホイール"],["Ctrl+E","⌘E"]])
    assert.equal(shortcutLabel(label),mac ? display : label);
}
console.log("primary shortcuts OK");

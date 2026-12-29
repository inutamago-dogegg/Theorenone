const assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm");
const read = file => fs.readFileSync(file, "utf8");
// Exercise the palette's filtering and click targets without opening a window.
let clicked;
const rows = [], search = {focus(){}};
const fields = {
  keyNotice:{}, commands:{}, commandSearch:search, commandList:{replaceChildren(){rows.length=0},append(go){rows.push(go)}},
  palette:{showModal(){},close(){}}, defaultKeys:{textContent:"キーの割り当てを初期設定に戻す"}, workspace:{querySelectorAll:()=>[]},
  pan:{scrollIntoView(){},focus(){clicked="pan"}}
};
const buttons = [...read("src/index.html").matchAll(/<button\s+id="(\w+)"[^>]*>\s*([^<]*)</g)]
  .map(([,id,textContent])=>({id,textContent,onclick:true,closest:s=>s.startsWith("dialog") && id==="resetLayout",click(){clicked=id}}));
const document = {querySelectorAll:s=>s.includes("data-view") ? [] : buttons,createElement:()=>({
  setAttribute(name,value){this[name]=value},
  append(go,bind){if(bind) Object.assign(this,{go,bind}); else this.detail=go}
})};
vm.runInNewContext(read("src/song-tools.js")+"\n"+read("src/finish-tools.js")+"\n"+read("src/commands.js")+"\ncommandPalette()", {XMLHttpRequest:class {open(){} setRequestHeader(){} send(){this.responseText='{"all":[],"skipped":[]}'}},model:{tracks:[{}],lines:[]},ti:0,$:id=>fields[id],document,localStorage:{},boardCommands:[],releaseKeys(){clicked="allOff"}});
for (const [term,id,label] of [
  ["共有コピー","link","連動コピー"],
  ["共有を解除","unlink","連動を解除"],
  ["ソース","code","曲をテキストで編集"], ["楽曲ソース","code","曲をテキストで編集"],
  ["定位","pan","パン"], ["音を左右に振る","pan","パン"],
  ["取り消し","undo","元に戻す"], ["やり直し","redo","やり直す"],
  ["消す","remove","クリップを削除"], ["配置を削除","remove","クリップを削除"],
  ["配置を初期化","resetLayout","画面の並びを初期状態に戻す"],
  ["すべての鍵盤を離す","allOff","鳴り続ける音を止める"],
  ["今の曲を残して聴き比べる","compare","今の曲を残して比較を始める"]
]) {
  search.value=term;
  search.oninput();
  clicked=null;
  const row=rows.find(r=>r.go.textContent===label);
  assert.ok(row,term);
  if(id==="pan") {
    assert.match(row.detail.textContent,/左右/);
    assert.equal(row.go["aria-describedby"],row.detail.id);
  }
  if(id==="undo") assert.equal(row.detail,undefined);
  row.go.onclick();
  assert.equal(clicked,id);
}
for(const [term,expected] of [["残響",/余韻/],["ディレイ",/繰り返し/],["ドライブ",/ひずみ/]]) {
  search.value=term;
  search.oninput();
  assert.match(rows.find(r=>r.go.textContent.startsWith("音量や効果を線で変える")).detail.textContent,expected);
}
for (const term of ["転調","移調","キーを上げる","キーを下げる","半音"]) {
  search.value=term;
  search.oninput();
  const labels=rows.map(r=>r.go.textContent);
  for (const verb of ["上げる","下げる"])
    assert.equal(labels.includes("選んだ小節を半音"+verb),!term.startsWith("キー") || term.endsWith(verb));
}
search.value="ざらつき";
search.oninput();
assert.equal(rows.length,0);
console.log("words OK");

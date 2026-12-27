const assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm");
const read = file => fs.readFileSync(file, "utf8");
const table = read("docs/Wording.md").split("## 文言だけでは直らないもの")[0];
let count = 0;
for (const [,file,old,next] of table.matchAll(/^\|((?:src|tools)\/[^:]+):\d+\|([^|]+)\|([^|]+)\|/gm)) {
  if (old.startsWith("1小節目") || (next === "要確認" && old !== "すべての鍵盤を離す")) continue;
  const label = next.replace("曲の文を編集","曲をテキストで編集").replaceAll("曲の文","曲のテキスト")
    .replace("余韻を残すには、終了位置を曲の最後にしてください","余韻を上限の")
    .replace("ゲーム用ZIPには通常のWAVを選び、余韻をオフにしてください","ゲーム用ZIPには通常のWAVを選んでください")
    .replace("配置を削除","クリップを削除").replace("画面の配置を元に戻す","画面の並びを初期状態に戻す")
    .replace("MIDIに変換","旋律を音符にする")
    .replace("要確認","鳴り続ける音を止める");
  if (label==="全パートの小節を直後に複製（Ctrl+D）") {
    assert.ok(read("src/repeat-bars.js").includes('action.title=commandHint("'+label.split("（")[0]+'","duplicate")'));
    assert.ok(read(file).includes('id="repeatBars" title="全パートの小節を直後に複製"'));
  } else assert.ok(read(file).includes(label), file + " " + label);
  count++;
}
assert.equal(count,177);
// The earlier audit and the additional table cover some of the same controls.
const changes = read("docs/Wording.md").split("## 画面文言の追加変更（60件）")[1]
  .trim().split(/\r?\n/).filter(line => /^\|[^|]+:\d+\|/.test(line));
assert.equal(changes.length,60);
const contexts = new Map([
  ["適用",'id="applyRamp">適用<'], ["取消",'value="cancel">取消<'],
  ["今の音",'aria-label="今の音"'], ["音源",'id="sound">音源<'],
  ["決定",'row.rename.textContent = "決定"'], ["今",'id="takeNow">今<'],
  ["前",'id="takeBefore">前<'], ["本人の明言",'>本人の明言</option>'],
  ["配置の変換",'label.textContent = title;'], ["〈名前〉の星",'row.name + "の星"'],
]);
for (const line of changes) {
  const [,locations,scene,old,label] = line.split("|");
  for (const location of new Set(locations.split("、").map(s=>s.split(":")[0]))) {
    const code = read("src/"+location);
    for (const part of label.split("／")) {
      const expected = part.replace("〈名前〉","").replace("…",scene==="結合" ? '"+removed+"' : scene==="ミキサー" ? '" + bus + "' : "…");
      assert.ok(code.includes(expected),location+" "+expected);
    }
    const before = contexts.get(old) ?? (scene==="演奏の長さ" && location==="model.js"
      ? 'tails <= 20000000, "'+old+'"' : old.includes("…") && scene==="結合"
      ? old.replace("…",'"+removed+"') : scene==="ミキサー" ? "送り → Bus "
      : label.includes(old) ? '"'+old+'"' : old);
    assert.ok(!code.includes(before),location+" "+before);
  }
}
assert.ok(read("src/reference.js").includes('<option value="本人の明言">自分で伝えた好み</option>'));
assert.ok(read("src/index.html").includes('id="link" title="片方を直すと、もう片方も変わります">連動コピー'));
assert.ok(read("src/sound-panel.js").includes('lib.stars.has(row.key) ? "の星を外す" : "に星を付ける"'));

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
const document = {querySelectorAll:()=>buttons,createElement:()=>({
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
console.log("words OK",count,"+ additional",changes.length);

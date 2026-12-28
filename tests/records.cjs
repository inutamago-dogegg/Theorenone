if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const root = path.join(process.env.THEORENONE_TEST_DIR,
  process.platform === "darwin" ? "Library/Application Support" : "", "Theorenone", "records");
const score = {id:"pref-17", text:"note-17", start:12};
const analysis = {tags:"tag-17", summary:"sum-17", profile:[1,2,3,4]};
const lists = {
  preferences:[{uuid:score.id, text:"pref-17", archived:true}],
  voiceLibrary:[{name:"voice-17",voice:1},{name:"voice-17",voice:1}],
  insertChains:[{name:"chain-17",effects:[{plugin:"fx-17"}]}],
  presets:[{name:"view-17",layout:{name:"view-a"}}],
  soundStars:["star-17"], soundRecent:["recent-17"]
};
async function sources({lists, score, analysis, seed}) {
  const local = {};
  for (const [kind, values] of Object.entries(lists)) {
    if (seed) localStorage.setItem(kind, JSON.stringify(values, null, 2));
    local[kind] = localStorage.getItem(kind);
  }
  async function entry(database, store, key, value) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(database, 1);
      open.onerror = () => reject(open.error);
      open.onupgradeneeded = () => open.result.createObjectStore(store,
        store === "named" ? {keyPath:"id"} : undefined);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(store, seed ? "readwrite" : "readonly");
        const target = tx.objectStore(store);
        if (seed) store === "named" ? target.put(value) : target.put(value, key);
        const req = target.get(key);
        tx.oncomplete = () => resolve(JSON.stringify(req.result));
        tx.onabort = () => reject(tx.error);
        db.close();
      };
    });
  }
  return {local, score:await entry("theorenone-preference-scores","named",score.id,score),
    analysis:await entry("theorenone-sound-index","analysis","key-17",analysis)};
}
(async () => {
  const browser = await chromium.launch({channel:"msedge", args:["--mute-audio"]});
  try {
    const context = await browser.newContext(), p = await context.newPage();
    const url = require("./app.cjs").url;
    // Seed before any application script runs.
    await p.route(url + "/", route => route.fulfill({contentType:"text/html", body:"<html></html>"}), {times:1});
    await p.goto(url);
    const input = {lists, score, analysis};
    const original = await p.evaluate(sources, {...input, seed:true});
    async function check() {
      for (const [kind, rows] of Object.entries(lists))
        assert.deepEqual(await p.evaluate(k => getList(k), kind), rows);
      assert.deepEqual(await p.evaluate(id => personalRecords.getScore(id), score.id), score);
      assert.deepEqual(await p.evaluate(async () => [...await personalRecords.tags()]), [["key-17",analysis.tags]]);
    }
    await p.reload();
    await check();
    await p.reload();
    await check();
    assert.deepEqual(await p.evaluate(sources, input), original);
    await p.evaluate(() => {
      const old = getList("voiceLibrary");
      if (!saveList("voiceLibrary", old.slice(1), old)) throw Error("delete failed");
      const values = JSON.parse(localStorage.voiceLibrary);
      values.push({name:"voice-18",voice:2});
      localStorage.voiceLibrary = JSON.stringify(values);
    });
    lists.voiceLibrary[1] = {name:"voice-18",voice:2};
    await p.reload();
    await check();
    await p.evaluate(() => localStorage.clear());
    await p.reload();
    await check();
    const q = await context.newPage();
    await q.goto(url);
    for (const page of [p,q]) await page.evaluate(() => { window.savedBase = getList("soundStars"); });
    await p.evaluate(() => {
      const chunk = "x".repeat(32768);
      for (const size of [32768,1024,1]) {
        try { for (let i=0;;i++) localStorage.setItem("fill"+size+"-"+i,chunk.slice(0,size)); } catch {}
      }
    });
    const add = (page, id) => page.evaluate(id =>
      saveList("soundStars", [...savedBase,id], savedBase), id);
    assert.deepEqual(await Promise.all([add(p,"star-a"),add(q,"star-b")]), [true,true]);
    await p.waitForFunction(() => getList("soundStars").length === 3);
    assert.deepEqual(await p.evaluate(() => getList("soundStars").sort()), ["star-17","star-a","star-b"]);
    await p.evaluate(() => localStorage.clear());
    await q.close();
    const file = path.join(root,"soundStars.json");
    const previous = JSON.parse(fs.readFileSync(path.join(root,"soundStars.bak"),"utf8"));
    assert.equal(previous.rows.length,3);
    fs.writeFileSync(file,"{");
    await p.reload();
    assert.deepEqual(await p.evaluate(() => getList("soundStars")), previous.rows.map(r=>r.value));
    assert.deepEqual(JSON.parse(fs.readFileSync(file,"utf8")),previous);
    assert.equal(await p.evaluate(() => logs.filter(l =>
      l.message === "記録が壊れていたため、最後の控えから戻しました").length),1);
    assert(fs.existsSync(file+".bad-0"));
    console.log("records OK");
  } finally { await browser.close(); }
})().catch(e => {console.error(e); process.exitCode=1;});

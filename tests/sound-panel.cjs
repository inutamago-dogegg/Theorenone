const assert = require("node:assert/strict");
const picker = require("../src/sound-panel.js");

async function modelOnly() {
  const data = new Map();
  const store = {read:k => data.get(k) ?? [], save:(k,v) => data.set(k,v)};
  const rows = Array.from({length:20000}, (_,i) => ({
    key:String(i), name:"音" + i, source:"Ｐｉａｎｏ", kind:"built-in"
  }));
  rows[4].name = "ﾊﾟｯﾄﾞ";
  const lib = picker.library(store, false);
  lib.add([...rows, rows[1], {kind:"vst3"}]);
  assert.equal(lib.matches("pIANO").length, rows.length);
  assert.equal(lib.matches("パッド")[0].key, "4");
  assert.deepEqual(lib.matches("missing"), []);
  lib.toggle("3");
  lib.toggle("4");
  lib.toggle("4");
  lib.remember("3");
  lib.remember("2");
  const next = picker.library(store, false);
  next.add(rows);
  assert.deepEqual(next.matches("").slice(0,4).map(r=>r.key), ["3","2","0","1"]);

  let release, commits = 0, cancels = 0, base = "0", current = base;
  const preview = {begin({track, clip, onStatus}) {
    assert.equal(track, 1);
    assert.equal(clip, 2);
    return {
      async select(key) {
        onStatus(key, "loading");
        if (key === "1") await new Promise(resolve => release = resolve);
        if (key === "2") return {key,status:"failed",reason:"再生できません"};
        return {key,status:"playing"};
      },
      async commit() { commits++; },
      cancel() { cancels++; current = base; }
    };
  }};
  const player = picker.audition(preview, {track:1,clip:2}, ()=>{}, key => {
    base = current = key;
    next.remember(key);
  });
  const before = data.get("soundRecent");
  const slow = player.choose(rows[1]);
  await player.accept();
  assert.equal(commits, 0);
  await player.choose(rows[2]);
  assert.equal(player.errors.get("2"), "再生できません");
  assert.equal(player.ready, false);
  await player.choose(rows[4]);
  release();
  await slow;
  assert.equal(player.active.key, "4");
  assert.equal(data.get("soundRecent"), before);
  await Promise.all([player.accept(), player.accept()]);
  assert.equal(commits, 1);
  assert.equal(data.get("soundRecent")[0], "4");
  await player.choose(rows[5]);
  player.cancel();
  assert.equal(current, "4");
  assert.equal(cancels, 1);
  await player.choose({...rows[6], problem:"利用できません"});
  assert.equal(player.ready, false);
  assert.equal(player.errors.get("6"), "利用できません");
  await player.finish("4");
  await player.finish("4");
  const loading = player.choose(rows[1]);
  await player.finish("4");
  release();
  await loading;
  await player.choose(rows[4]);
  await player.finish("4");
  assert.equal(commits,1);
  await player.choose(rows[5]);
  await player.finish("4");
  assert.equal(commits,2);
  assert.equal(current,"5");
}

if (process.argv.includes("--model-only")) {
  modelOnly().catch(error => { console.error(error); process.exitCode = 1; });
  return;
}
if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright");
(async () => {
  await modelOnly();
  const browser = await chromium.launch({channel:"msedge", args:["--mute-audio"]});
  try {
    for (const width of [980,1366]) {
      const page = await browser.newPage({viewport:{width,height:800}});
      await page.goto(require("./app.cjs").url);
      const before = await page.evaluate(() => {
        window.calls = [];
        // Stars and recent sounds outlive a browser profile, so start each width empty.
        for (const kind of ["soundStars","soundRecent"]) saveList(kind,[],getList(kind));
        update(blank.replace("bars 4","bars 4\n    C4:1/4"));
        Object.assign(soundCatalog, {async list(batch) {
          batch([{name:"Bell", key:"a", source:"Pad",kind:"built-in"},
            {name:"Bass", key:"b", source:"Pad",kind:"built-in"}]);
        }});
        soundPreview.begin = ()=>({
          async select(key) { calls.push(key); return {key,status:"playing"}; },
          commit() { calls.push("accept"); },
          cancel() { calls.push("undo"); }
        });
        inspect();
        return [src, selected, $("roll").scrollLeft, $("roll").scrollTop];
      });
      await page.press("#openSoundList","Enter");
      const field = page.locator("#soundQuery");
      await field.fill("ＰＡＤ");
      await page.waitForSelector(".soundRow");
      await field.press("ArrowDown");
      await field.dispatchEvent("keydown",{key:"Enter",isComposing:true});
      assert.deepEqual(await page.evaluate(()=>calls),["a"]);
      await field.press("Alt+Enter");
      await field.press("Enter");
      await field.press("ArrowDown");
      await field.press("Escape");
      assert.ok(await field.isVisible());
      await field.press("Escape");
      assert.ok(await field.isHidden());
      assert.deepEqual(await page.evaluate(()=>calls),["a","accept","b","undo"]);
      assert.deepEqual(await page.evaluate(()=>[src,selected,$("roll").scrollLeft,$("roll").scrollTop]),before);
      await page.click("#openSoundList");
      await page.waitForSelector('.soundRow [aria-pressed="true"]');
      await field.fill("missing");
      await page.getByText("検索の文字を消す").click();
      assert.equal(await field.inputValue(),"");
      await field.press("ArrowDown");
      await page.evaluate(() => {
        const other = {...tr, voice:3};
        tr = other;
        inspect();
      });
      assert.equal(await page.evaluate(()=>calls.at(-1)), "undo");
      assert.match(await page.textContent("#soundNow"), /シンセのベース/);
      await page.click("#soundClose");
      await page.close();
    }
    // 1トラックの2チャンネルを開き、小節末とレンダー結果を確かめる。
    const midiPage = await browser.newPage();
    await midiPage.goto(require("./app.cjs").url);
    const events = [0,255,3,3,...Buffer.from("弦"),0,192,40,0,144,60,90,0,153,38,90,
      0x87,0x40,128,60,0,0,137,38,0,0,255,47,0];
    const buffer = Buffer.from([...Buffer.from("MThd"),0,0,0,6,0,0,0,1,3,192,
      ...Buffer.from("MTrk"),0,0,0,events.length,...events]);
    await midiPage.setInputFiles("#file",{name:"parts.mid",mimeType:"audio/midi",buffer});
    await midiPage.waitForFunction(()=>$("status").textContent.includes("2パート、1小節"));
    assert.deepEqual(await midiPage.evaluate(()=>model.tracks.map(t=>[t.name,voices[t.voice],t.clips[0].span])),
      [["弦_ch1","Violin",3840],["弦_ch10","Drum Kit",3840]]);
    const [wav] = await Promise.all([midiPage.waitForEvent("download"),require("./menu.cjs").press(midiPage,"wav")]);
    assert(require("node:fs").readFileSync(await wav.path()).subarray(44).some(v=>v));
    await midiPage.close();
    // 日本語で探して Enter を押せば決まり、そのまま鍵盤で弾ける。
    const page = await browser.newPage({viewport:{width:1366,height:800}});
    await page.goto(require("./app.cjs").url);
    await page.evaluate(()=>{update(blank);select(0,0)});
    await page.click("#openSoundList");
    await page.fill("#soundQuery","ベース");
    await page.press("#soundQuery","Enter");
    await page.waitForFunction(()=>voices[tr.voice]==="Acoustic Bass" && document.activeElement===document.body);
    await page.keyboard.press("KeyA");
    await page.waitForFunction(()=>c.notes.length===1);
    assert.notEqual(await page.inputValue("#soundQuery"),"ベースa");
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

if (require("./app.cjs").standalone(module)) return;
// 曲を開き直した時、直していたパートと小節、縮尺から続けられる。曲の中身は変わらない。
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const p = await browser.newPage();
    await p.goto(require("./app.cjs").url);
    const text = await p.evaluate(()=>{
      const part = name=>`track ${name} {\n  instrument "Keys"\n  clip a {\n    bars 4\n    unit 1/4\n    C4 E4 G4 C5\n  }\n  at bar 1 use a\n  at bar 21 use a\n}`;
      const text = "tempo 120\nmeter 4/4\n"+["One","Two","Three"].map(part).join("\n")+"\n";
      setSong(text,"続き",null,null,"place-song");
      select(2,1);
      seek(model.bar*22,false);
      $("plus").click(); $("plus").click();
      return src;
    });
    const place = ()=>p.evaluate(()=>({track:tr.name,start:p.start,tick,zoom:Math.round(zoom),
      seen:$("timeline").scrollLeft>0,text:src,undo:past.length}));
    const left = await place();
    assert.equal(left.track,"Three");
    await p.evaluate(()=>{ keepPlace(); });
    await p.reload();
    assert.deepEqual(await place(),{...left,undo:0});
    assert.equal(left.text,text);
    // 別の曲へ移って戻っても同じ。知らない曲は先頭から。
    await p.evaluate(()=>setSong(blank,"別",null,null,"other-song"));
    assert.equal((await place()).tick,0);
    await p.evaluate(text=>setSong(text,"続き",null,null,"place-song"),text);
    assert.equal((await place()).track,"Three");
    assert.equal((await place()).tick,left.tick);
    // 外で直されてパートが無くなっていても、開ける。
    await p.evaluate(text=>{ setSong(blank,"別",null,null,"other-song");
      setSong(text.slice(0,text.indexOf("track Three")),"続き",null,null,"place-song"); },text);
    assert.equal((await place()).track,"One");
    console.log("song-place OK");
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });

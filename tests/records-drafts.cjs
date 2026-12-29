if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const root = path.join(process.env.THEORENONE_TEST_DIR,
  process.platform === "darwin" ? "Library/Application Support" : "", "Theorenone", "records");
const file = name => JSON.parse(fs.readFileSync(path.join(root,name+".json"),"utf8"));
const key = "song-27";
const reply = {key,prompt:"案27",base:"base27",ideas:[]};
const point = {id:"point-27",name:"復旧27",title:"曲27",time:27,text:"text27"};
const old = {
  songDrafts:JSON.stringify([{name:"曲28",text:"text28"},{key:"k29",name:"曲29",text:"text29"},null,42,42],null,2),
  draft:"draft27",base:"base27",retiredDraft:JSON.stringify({text:"old27",base:"base26"}),
  ["codex.draft."+key]:"依頼27",["codex.reply."+key]:JSON.stringify(reply),title:"曲27",
};
(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const context = await browser.newContext(), p = await context.newPage();
    const url = require("./app.cjs").url;
    await p.goto(url);
    await p.evaluate(async ({old,key,point})=>{
      persist();
      Object.assign(localStorage,old,{songDraftKey:key});
      await bookmarks("readwrite",s=>s.put(point));
    },{old,key,point});
    await p.reload();
    const original = async () => {
      assert.deepEqual(await p.evaluate(keys=>Object.fromEntries(keys.map(k=>[k,localStorage[k]])),Object.keys(old)),old);
      assert.deepEqual(await p.evaluate(()=>bookmarks("readonly",s=>s.getAll())),[point]);
    };
    const inspect = () => p.evaluate(async key=>({
      drafts:songDrafts(),active:sourceDraft(),retired:personalRecords.value("source","retired"),
      reply:personalRecords.value("codex","reply",key),prompt:personalRecords.value("codex","draft",key),
      points:await personalRecords.points(),point:await personalRecords.point("point-27"),title:$("title").value,
    }),key);
    const first = await inspect();
    assert.equal(first.drafts.length,5);
    assert.equal(new Set(first.drafts.map(d=>d.key)).size,5);
    assert.deepEqual(first.drafts.map(d=>d.text ?? d.unreadable),["text28","text29",null,42,42]);
    assert.deepEqual(first.active,{text:old.draft,base:old.base});
    assert.deepEqual(first.retired,JSON.parse(old.retiredDraft));
    assert.deepEqual(first.reply,reply);
    assert.equal(first.prompt,"依頼27");
    assert.equal(first.points.length,1);
    assert.deepEqual(first.point,point);
    assert.equal(first.title,old.title);
    await original();
    // 案が待っている間に書いた次の頼みは、画面を離れても、開き直しても残る。
    await p.evaluate(()=>keepAsk());
    assert.equal((await inspect()).prompt,"依頼27");
    await p.reload();
    assert.deepEqual(await inspect(),first);
    await p.evaluate(()=>storeDrafts(songDrafts().slice(1)));
    await p.reload();
    assert.deepEqual((await inspect()).drafts,first.drafts.slice(1));
    await original();
    await p.evaluate(()=>localStorage.clear());
    await p.reload();
    assert.deepEqual(await inspect(),{...first,drafts:first.drafts.slice(1)});
    await p.evaluate(()=>{
      openSource();
      $("source").value = "x".repeat(3000000);
      $("source").oninput();
      $("close").click();
    });
    const active = file("source").rows.find(r=>r.id==="active").value;
    assert.equal(active.text,"x".repeat(3000000));
    assert.equal(active.base,old.base);
    const q = await context.newPage();
    await q.goto(url);
    for (const page of [p,q]) await page.evaluate(()=>{ window.testRows = songDrafts(); });
    await Promise.all([p,q].map((page,i)=>page.evaluate(i=>{
      const key = "new-"+i;
      if (!storeDrafts([{key,name:key,text:key},...window.testRows])) throw Error("write");
    },i)));
    await p.reload();
    // The last window to type wins, without a complaint about the disk.
    for (const [page,text] of [[p,"first"],[q,"second"],[p,"third"]]) {
      await page.evaluate(text=>{ openSource(); $("source").value = text; $("source").oninput(); $("close").click(); },text);
      assert.equal(await page.evaluate(()=>$("error").textContent === personalRecords.failure),false);
      assert.equal(file("source").rows.find(r=>r.id==="active").value.text,text);
    }
    // A name set once still belongs to the song after many edits, and edits do not rewrite its file.
    await p.evaluate(()=>{ $("title").value = "曲30"; $("title").oninput(); flushSourceDraft(); });
    const titled = fs.readFileSync(path.join(root,"title.json"),"utf8");
    await p.evaluate(()=>{ for (let i=1;i<4;i++) update(blank.replace("bars 4","bars "+(4+i))); });
    assert.equal(fs.readFileSync(path.join(root,"title.json"),"utf8"),titled);
    await p.evaluate(()=>{ personalRecords.value("codex","reply","never-asked"); localStorage.clear(); });
    assert.equal(fs.readdirSync(path.join(root,"codex")).some(n=>n.includes(Buffer.from("never-asked").toString("hex"))),false);
    await p.reload();
    assert.equal((await inspect()).title,"曲30");
    const keys = (await inspect()).drafts.map(d=>d.key);
    assert.equal(keys.length,6);
    assert(keys.includes("new-0") && keys.includes("new-1"));
    await p.evaluate(async()=>{ await personalRecords.removePoint("point-27"); });
    await p.reload();
    assert.deepEqual((await inspect()).points,[]);
    console.log("records-drafts OK");
  } finally { await browser.close(); }
})().catch(e=>{ console.error(e); process.exitCode=1; });

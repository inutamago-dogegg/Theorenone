if (require("./app.cjs").standalone(module)) return;
const songs = require("./large-song.cjs");
const fs = require("node:fs"), path = require("node:path");
const file = path.join(process.env.THEORENONE_TEST_DIR, "round.theo");
const score = songs.longSong(songs.engine());
const added = "bars 100\n    at 240/3840 D4:120/3840(vel=80)";
fs.writeFileSync(file, score);

(async () => {
  const browser = await require("playwright").chromium.launch({channel:"msedge",headless:true,args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    await page.goto(require("./app.cjs").url);
    const samples = await page.evaluate(async ({score,filePath,added}) => {
      const entry = (await songRequest("list", {})).find(item => item.path === filePath);
      if (!entry?.id) throw Error("missing perf fixture");
      const results = {};
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
      const record = (name, value) => (results[name] ??= []).push(value);
      let parts;
      const wrap = (name, fn) => function(...args) {
        const at = performance.now();
        try { return fn.apply(this,args); }
        finally { if (parts) parts[name] += performance.now()-at; }
      };
      parse = wrap("parse",parse);
      draw = wrap("draw",draw);
      saveDraft = wrap("draft",saveDraft);
      async function measure(name, action) {
        await frame();
        parts = {parse:0,draw:0,draft:0};
        const at = performance.now();
        await action();
        await frame();
        await frame();
        record(name,performance.now()-at);
        for (const [key,value] of Object.entries(parts)) if (value) record(name+"."+key,value);
        parts = null;
      }
      for (let i=0; i<3; i++) {
        const previous = songIdentity;
        await measure("open", () => loadSong(entry.id));
        if (previous === songIdentity || src !== score) throw Error("open");
        await measure("note", () => update(src.replace("at 0/3840","at 120/3840")));
        if (model.plan.notes.filter(n => n.start === 120).length !== 1) throw Error("note");
        await measure("add", () => update(src.replace("bars 100",added)));
        if (model.plan.notes.length !== 15001 || !model.plan.notes.some(n => n.start === 240)) throw Error("add");
        await measure("text", () => update(src.replace("tempo 120","tempo 121")));
        if (!src.startsWith("tempo 121")) throw Error("text");
        await measure("part", () => select(i+1,0));
        await measure("clip", () => select(i+1,1));
        if (ti !== i+1 || pi !== 1) throw Error("selection");
        seek(0);
        await measure("play", async () => {
          const until = performance.now()+15000;
          start();
          while (!nodes.length) {
            if (!playing || performance.now()>until) throw Error("first buffer");
            await frame();
          }
        });
        stop();
        if (!activeFile?.id) throw Error("missing test file");
        await measure("save", () => saveSong(false));
        if (activeFile.text !== src) throw Error("save");
        if (i<2) {
          update(score);
          await saveSong(false);
          if (activeFile.text !== score) throw Error("reset");
        }
      }
      return results;
    },{score,filePath:file,added});
    songs.report(samples);
    require("node:assert/strict").ok(fs.readFileSync(file,"utf8") === score.replace("at 0/3840","at 120/3840").replace("bars 100",added).replace("tempo 120","tempo 121"));
  } finally { await browser.close(); }
})();

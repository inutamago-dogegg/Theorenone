const assert = require("node:assert/strict"), fs = require("node:fs");
if (process.argv.includes("--unit")) {
  const source = fs.readFileSync(require.resolve("../src/export-tail.js"), "utf8");
  const { trimExport, extendExport } = Function("pedalPlayback",
    source + "\nreturn {trimExport, extendExport}")(p => ({ ...p, gate: p.end }));
  const tm = { seconds: t => t / 1920, tick: s => s * 1920 };
  for (const seconds of [2, 895, 900]) {
    const plan = { end: seconds * 1920 };
    const extended = extendExport(plan, tm);
    assert.equal(extended.gate, plan.end);
    assert.equal(extended.end, Math.min(900, seconds + 10) * 1920);
  }
  for (const rate of [44100, 48000, 88200, 96000]) {
    const frames = 107;
    const run = (offset, value) => {
      const wav = new ArrayBuffer(44 + 4 * (frames + 11 * rate));
      const samples = new Int16Array(wav, 44);
      samples[0] = 123;
      samples[(frames + offset) * 2 + 1] = value;
      const result = Buffer.from(trimExport(wav, frames, rate));
      assert.equal(result.readInt16LE(44), 123);
      assert.equal(result.readUInt32LE(4), result.length - 8);
      assert.equal(result.readUInt32LE(40), result.length - 44);
      return (result.length - 44) / 4 - frames;
    };
    assert.equal(run(0, 32), 0);
    assert.equal(run(0, -33), rate / 100);
    assert.equal(run(rate * 8, 33), rate * 8 + rate / 100);
    assert.equal(run(rate * 10 - 1, 33), rate * 10);
    assert.equal(run(rate * 10, 33), 0);
  }
  // Exercise the real job and range code without launching a browser or server.
  const read = name => fs.readFileSync(require.resolve("../src/" + name + ".js"), "utf8");
  const buttons = { title: { value: "Song" }, wav: { dataset: {} }, status: {} };
  const song = { tracks: [{}], grid: { number: t => 1 + t / 3840, at: n => (n - 1) * 3840 }, plan: { end: 3840, channels: [], inserts: [],
    outputFx: {}, notes: [], regions: [] } };
  let saved, repeat = false;
  const runJob = Function("$", "timeline", "pedalPlayback", "request", "download", "notice",
    source + "\n" + read("studio").match(/function wavBytes[\s\S]*?\n}/)[0] +
    "\n" + read("export-loudness") + read("bounce") + "\nreturn {exportAudio, job: () => lastBounce, wavBytes};"
  )(id => buttons[id], () => tm, p => p, async (_, plan) => {
    const wav = runJob.wavBytes(Math.floor(tm.seconds(plan.end) * 44100));
    const data = new Int16Array(wav, 44);
    data[0] = 123;
    if (repeat) data[44100 * 6 + 1] = 100;
    return wav;
  }, data => { saved = Buffer.from(data); }, () => {});
  async function save(options, screen, cancel = false) {
    saved = null;
    runJob.exportAudio(song, options, screen);
    if (cancel) runJob.job().cancelled = true;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(runJob.job().state, cancel ? "cancelled" : "done", runJob.job().error);
    return saved;
  }
  (async () => {
    const original = await save({});
    assert.deepEqual(await save({ tail: true }, "wav"), original);
    repeat = true;
    assert.equal((await save({ tail: true }, "wav")).length, 44 + 4 * (44100 * 3 + 441));
    assert.equal((await save({ tail: true })).length, 44 + 4 * 44100 * 4);
    assert.equal((await save({ from: 107, to: 44207 }, "range")).length, 44 + 44100 * 4);
    assert.equal(await save({ tail: true }, "wav", true), null);
    assert.equal(song.plan.end, 3840);
    console.log("export tail unit OK");
  })().catch(error => { console.error(error); process.exitCode = 1; });
  return;
}
if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch({ channel: "msedge", args: ["--mute-audio"] });
  try {
    const p = await browser.newPage({ viewport: { width: 1366, height: 800 } });
    await p.goto(require("./app.cjs").url);
    const save = async selector => {
      const [d] = await Promise.all([p.waitForEvent("download"), require("./menu.cjs").press(p,selector.slice(1))]);
      const bytes = fs.readFileSync(await d.path());
      assert.ok((await p.textContent("#status")).includes(d.suggestedFilename()));
      return bytes;
    };
    const dry = await p.evaluate(async () => {
      const plan = model.plan;
      plan.channels = [{ track: 0, lowpass: 22000, drive: 0, send: 0, delay: 0,
        mono: false, invert: false, bus_gain: 1, automation: [] }];
      plan.notes = [60, 64, 67, 71].map(pitch => ({
        track: 0, pitch, start: 0, len: plan.end, vel: 100, gain: 1, pan: 0, voice: 1, detune: 0,
      }));
      return Array.from(new Uint8Array(await request("wav", plan)));
    });
    assert.deepEqual(await save("#wav"), Buffer.from(dry));
    await p.evaluate(() => { model.plan.channels[0].send = 80; });
    const wet = await save("#wav");
    assert.ok(wet.length > dry.length && wet.length <= dry.length + 441000 * 4);
    const peak = bytes => {
      let max = 0;
      for (let i = 0; i < bytes.length; i += 2) max = Math.max(max, Math.abs(bytes.readInt16LE(i)));
      return max;
    };
    assert.ok(peak(wet.subarray(dry.length)) > peak(wet.subarray(-441 * 4)));
    // 書き出している間は、右上の同じ所から止められ、その後また書き出しの画面を開ける。
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await p.route("**/audio/**", async route => { await held; await route.continue(); });
    const name = await p.textContent("#render");
    await require("./menu.cjs").press(p,"wav");
    await p.waitForFunction(() => $("render").dataset.cancel);
    await p.click("#render");
    release();
    await p.waitForFunction(() => lastBounce.state === "cancelled");
    await p.waitForFunction(old => $("render").textContent === old, name);
    await p.unroute("**/audio/**");
    await p.setViewportSize({ width: 980, height: 800 });
    await require("./menu.cjs").press(p,"render");
    await p.selectOption("#exportWhere",{label:"曲全体"});
    assert.ok(await p.isChecked("#tail"));
    await p.uncheck("#tail");
    assert.equal((await save("#bounce")).length, dry.length);
    // 曲全体は曲名だけ、一部なら小節、パートごとなら画面に出ている名前がファイルに付く。
    const named = async (where, from, to, stem = "-1") => {
      await p.selectOption("#exportWhere",{label:where});
      if (from) { await p.fill("#fromBar",from); await p.fill("#toBar",to); }
      await p.selectOption("#stem",stem);
      await Promise.all([p.waitForEvent("download"),p.click("#bounce")]);
      await p.waitForFunction(() => lastBounce.state === "done");
      // 言語の設定がない機械では、ブラウザーが日本語のファイル名を「download」に変えるので、知らせの名前を見る。
      return (await p.textContent("#status")).trim().split(/\s+/).at(-1);
    };
    const title = await p.inputValue("#title"), part = await p.evaluate(() => trackLabel(model.tracks[0]));
    assert.equal(await named("曲全体"), title + ".wav");
    assert.equal(await named("小節で指定","2","3"), title + "-2〜3小節.wav");
    assert.equal(await named("小節で指定","4","4"), title + "-4小節.wav");
    assert.equal(await named("曲全体",null,null,"0"), title + "-" + part + ".wav");
    await p.selectOption("#stem","-1");
    // 「配信の曲に合わせる」は、測った大きさを−14 LUFSへ寄せ、山を−1 dBまでに収める。
    const loudness = () => p.evaluate(list => {
      const data = new Int16Array(Uint8Array.from(list).buffer,44), n = data.length/2;
      const side = c => Float32Array.from({length:n},(_,i)=>data[2*i+c]/32768);
      return [measureLoudness(side(0),side(1),44100),data.reduce((a,v)=>Math.max(a,Math.abs(v)),0)/32768];
    },Array.from(kept));
    // 規格の基準: 左右とも−23 dBFSの1 kHzは−23 LUFS。
    assert(Math.abs(await p.evaluate(()=>{
      const s=Float32Array.from({length:480000},(_,i)=>10**(-23/20)*Math.sin(2*Math.PI*1000*i/48000));
      return measureLoudness(s,s,48000);
    })+23)<0.1);
    await p.evaluate(()=>{ for (const n of model.plan.notes) n.vel = 45; });
    let kept = await save("#bounce");
    const [before] = await loudness();
    // 大きすぎない曲は、「曲のまま」と一つも違わない音で出る。
    await p.selectOption("#exportLoud","asIs");
    assert.deepEqual([...await save("#bounce")],[...kept]);
    // 大きすぎる曲は、濁り始める手前まで下げて、下げた量を知らせる。選べばそのまま出せる。
    const level = data => { const a=new Int16Array(Uint8Array.from(data).buffer,44);return a.reduce((m,v)=>Math.max(m,Math.abs(v)),0); };
    await p.evaluate(()=>{ window.wasVel=model.plan.notes.map(n=>n.vel);window.wasVolume=model.plan.song_volume;for (const n of model.plan.notes) { n.vel=127;n.gain*=2; }model.plan.song_volume=150;});
    const hot = await save("#bounce");
    const least = Math.tanh(10**(3/20))*32767;
    if (level(hot)<=least+2) throw Error("試験の曲が小さく、確かめられない: "+level(hot));
    assert(!(await p.textContent("#status")).includes("下げました"));
    await p.selectOption("#exportLoud","");
    const eased = await save("#bounce");
    assert.equal(eased.length,hot.length);
    assert(Math.abs(level(eased)-least)<=2,level(hot)+" -> "+level(eased));
    assert.match(await p.textContent("#status"),/\d\.\d dB下げました/);
    await p.evaluate(()=>{ model.plan.notes.forEach((n,i)=>{ n.vel=wasVel[i];n.gain/=2; });model.plan.song_volume=wasVolume; });
    await p.selectOption("#exportLoud","1");
    const quiet = kept.length;
    kept = await save("#bounce");
    const [after,top] = await loudness();
    assert.equal(kept.length,quiet);
    assert(Math.abs(after+14)<0.5 && Math.abs(before+14)>1,before+" -> "+after);
    assert(top<=10**(-1/20)+1e-4,String(top));
    await p.selectOption("#stem","-2");
    assert(await p.isDisabled("#exportLoud"));
    await p.selectOption("#stem","-1");
    await p.selectOption("#exportLoud","");
    await p.selectOption("#exportWhere",{label:"小節で指定"});await p.click("#frameOptions summary");
    await p.fill("#fromFrame", "107");
    await p.fill("#toFrame", "44207");
    assert.ok(await p.isEnabled("#tail"));
    assert.ok(!await p.isChecked("#tail"));
    assert.equal((await save("#bounce")).length, 44 + 44100 * 4);
  } finally {
    await browser.close();
  }
})();

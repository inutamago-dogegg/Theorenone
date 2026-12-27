const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = name => fs.readFileSync("src/" + name, "utf8");

async function test() {
  const calls = [];
  let installed = false;
  const help = read("encode.rs").match(/pub const HELP: &str = "([^"]+)"/)[1];
  const context = vm.createContext({
    navigator: {platform:"Win32"}, fetch: async (path, options) => {
      calls.push([path, options.body]);
      return {ok: installed, text: async () => "WAV以外の書き出しにはFFmpegが必要です。" + help};
    },
    OfflineAudioContext: class {
      async decodeAudioData() { throw Error("spawn ENOENT"); }
    },
  });
  const run = code => vm.runInContext(code, context);
  run(read("bounce.js").split("function exportAudio")[0]);
  run(read("codex.js").split("async function codexPost")[0]);
  const studio = read("studio.js");
  run(studio.slice(studio.indexOf("async function decodeNewAudio"), studio.indexOf("async function insertAudioFiles")));
  await run('checkExportTools(["wav"], false)');
  assert.equal(calls.length, 0);
  await assert.rejects(run('checkExportTools(["wav","mp3","flac"], false)'), /ffmpeg\.org.*WAV/);
  await assert.rejects(run('checkExportTools(["wav"], true)'), /FFmpeg/);
  assert.deepEqual(calls, [["/encode/check","mp3,flac"], ["/encode/check","mp3"]]);
  installed = true;
  await run('checkExportTools(["mp3"], false)');
  assert.equal(calls.length, 3);
  await run('checkExportTools(["mp3"], false, 48000)');
  await run('checkExportTools(["wav"], true, 44100)');
  assert.deepEqual(calls.slice(-2).map(c => c[1]), ["mp3@48000","mp3@44100"]);
  await assert.rejects(run("decodeNewAudio(null)"), /WAV（16ビットPCM）/);
  assert.match(run("codexErrors.missing"), /developers\.openai\.com.*ログイン/);
  const worker = read("library.rs").match(/pub const WORKER_HELP: &str = "([^"]+)"/)[1];
  assert.match(worker, /Python 3\.12.*python\.org.*Setup-VST/);
  for (const message of [worker, help, run("codexErrors.missing")])
    assert.doesNotMatch(message, /ENOENT|spawn|pip/);
  console.log("new PC OK");
}

async function screen() {
  if (require("./app.cjs").standalone(module)) return;
  const browser = await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(30000);
    let ready = false, checks = 0, audio = 0;
    await page.route("**/encode/check", route => {
      checks++;
      return route.fulfill(ready ? {status:200,body:""} : {status:400,body:"WAV以外の書き出しにはFFmpegが必要です。"});
    });
    await page.route("**/encode/mp3", route => route.fulfill({status:200,body:"mp3"}));
    page.on("request", r => { if (r.url().includes("/audio/")) audio++; });
    await page.goto(require("./app.cjs").url);
    await page.waitForFunction(() => typeof model !== "undefined" && model);
    await page.evaluate(() => {
      update('tempo 120\nmeter 4/4\ntrack One {\n instrument "Keys"\n mix 60 0 0 0\n clip a {\n bars 1\n at 0/3840 C4:1/2\n }\n at bar 1 use a\n}');
      renderPanel();
    });
    const formats = await page.locator("#format option").count();
    await page.selectOption("#format","mp3");
    audio = 0;
    await page.click("#bounce");
    await page.waitForFunction(() => document.querySelector("#notice").textContent.includes("FFmpegが必要"));
    assert.equal(audio,0);
    assert.equal(checks,1);
    assert.equal(await page.locator("#format option").count(),formats);
    // 入れた後は、画面を開き直さずに続けられる。
    ready = true;
    await Promise.all([page.waitForEvent("download"),page.click("#bounce")]);
    // WAVだけなら確かめない。
    const before = checks;
    await page.selectOption("#format","wav");
    await Promise.all([page.waitForEvent("download"),page.click("#bounce")]);
    assert.equal(checks,before);
    console.log("new PC screen OK");
    if (process.platform === "win32" && process.env.THEORENONE_TEST_NO_FFMPEG === "1") {
      await page.unroute("**/encode/check");
      await page.unroute("**/encode/mp3");
      const check = body => page.evaluate(async body => {
        const r = await fetch("/encode/check", {method:"POST",body});
        return r.ok ? "" : await r.text();
      },body);
      assert.match(await check("flac,mp3"), /FFmpegが必要/);
      const reason = await check("mp3@44100");
      if (reason) {
        console.log("流していない: Windows MP3 " + reason);
        return;
      }
      await page.evaluate(() => { document.querySelector("#title").value = "夜の散歩"; });
      await page.selectOption("#format","mp3");
      const [file] = await Promise.all([page.waitForEvent("download"),page.click("#bounce")]);
      assert.match(file.suggestedFilename(), /^夜の散歩.*\.mp3$/);
      const path = require("node:path").join(process.env.THEORENONE_TEST_DIR,file.suggestedFilename());
      await file.saveAs(path);
      const duration = await page.evaluate(async bytes => {
        const ctx = new OfflineAudioContext(2,1,44100);
        return (await ctx.decodeAudioData(Uint8Array.from(bytes).buffer)).duration;
      },Array.from(fs.readFileSync(path)));
      assert.ok(Math.abs(duration-2)<0.2, String(duration));
      console.log("Windows MP3 OK",duration);
    }
  } finally { await browser.close(); }
}
test().then(() => process.argv.includes("--model-only") ? undefined : screen())
  .catch(error => { console.error(error); process.exitCode = 1; });

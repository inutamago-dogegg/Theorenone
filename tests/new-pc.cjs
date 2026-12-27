const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const read = name => fs.readFileSync("src/" + name, "utf8");

async function test() {
  const calls = [];
  let installed = false;
  const help = read("encode.rs").match(/pub const HELP: &str = "([^"]+)"/)[1];
  const context = vm.createContext({
    fetch: async (path, options) => {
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
  } finally { await browser.close(); }
}
test().then(() => process.argv.includes("--model-only") ? undefined : screen())
  .catch(error => { console.error(error); process.exitCode = 1; });

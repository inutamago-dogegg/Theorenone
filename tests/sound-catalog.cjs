const assert = require("node:assert/strict");
const fs = require("node:fs"), vm = require("node:vm");
const source = fs.readFileSync("src/sound-catalog.js", "utf8");
const old = "a".repeat(32), next = "b".repeat(32), bank = "c".repeat(32);
const vst = {plugin: "P.vst3", state: old, freeze: "-", row: 4};
const saved = [{name: "Piano", voice: 2, vst}, {name: "Again", voice: 2, vst},
  {name: "Alias", voice: 0}, {name: "Sample", voice: 1, zones: [{id: old, row: 3}]}];
const catalog = {result: {"P.vst3": {sounds: [{file: "one", name: "One"}]},
  "Fx.vst3": {effect: true}, "Unknown.vst3": {}, "Blocked.vst3": {}}, blocked: ["Blocked.vst3"]};
function setup(platform = "Win32", storage = new Map()) {
  const calls = [], loads = [];
  const env = vm.createContext({
    navigator: {platform}, console, structuredClone, setInterval, clearInterval,
    safeMode: "normal", ti: 0, getList: () => saved, stateKey: v => v.state,
    enabledStates: new Set([old]), zoneText: z => "sample " + z.id,
    localStorage: {getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v)},
    soundBanks: async () => [{name: "SF", id: bank, presets: [{bank: 0, program: 1, name: "Soft"}]}],
    fetch: async (url, {body}) => {
      assert.equal(url, "/plugin");
      calls.push(JSON.parse(body));
      return {ok: true, json: async () => catalog};
    },
    plugin: async args => {
      loads.push(args);
      return {id: next, result: {instrument: args.plugin !== "Unknown.vst3"}};
    },
  });
  for (const name of ["language", "pattern", "functions", "model"])
    vm.runInContext(fs.readFileSync("src/" + name + ".js", "utf8"), env);
  const api = vm.runInContext(source + "\nsoundCatalog", env);
  return {env, api, calls, loads, storage};
}

async function modelOnly() {
  const {api, env, calls, loads, storage} = setup();
  const batches = [], done = api.list(b => batches.push(b));
  assert(batches[0].some(x => x.name === "Piano"));
  assert.equal(loads.length, 0);
  await done;
  const rows = batches.flat(), find = name => rows.find(r => r.name === name);
  assert.equal(new Set(rows.map(r => r.key)).size, rows.length);
  assert(!find("Again") && !find("Alias") && !find("Fx"));
  assert(find("Blocked").problem);
  assert.equal(loads.length, 0);
  assert.equal(api.current({vst}), find("Piano").key);
  assert.equal(api.current({voice: 1, zones: [{id: old, row: 93}]}), find("Sample").key);
  assert.equal(api.current({vst: {...vst, state: bank}}), null);
  for (const name of ["シンセの鍵盤", "Soft", "Piano"]) {
    const key = find(name).key, sound = await api.prepare(key, {});
    env.assignment = (await sound.commit()).join("\n  ");
    const track = vm.runInContext('parse(blank.replace(/instrument "[^"]+"/, assignment)).tracks[0]', env);
    assert.equal(api.current(track), key);
    await sound.dispose();
  }
  assert.equal(loads[0].state, old);
  assert.equal(vst.state, old);
  assert.deepEqual(calls.at(-1), {action: "adopt", id: next});
  assert(!env.enabledStates.has(next));
  const sample = await api.prepare(find("Sample").key);
  sample.zones[0].id = next;
  assert.equal(saved.at(-1).zones[0].id, old);
  const choice = await api.prepare(find("One").key);
  assert.equal(loads.at(-1).file, "one");
  await choice.dispose();
  await choice.dispose();
  assert.deepEqual(calls.at(-1), {action: "discard", id: next});
  await assert.rejects(choice.commit());
  env.enabledStates.clear();
  await assert.rejects(api.prepare(find("Piano").key), /有効/);
  await assert.rejects(api.prepare(find("Blocked").key), /停止/);
  env.safeMode = "source";
  await assert.rejects(api.prepare(find("P").key), /復旧/);
  env.safeMode = "normal";
  await assert.rejects(api.prepare(find("Unknown").key), /効果/);
  const cached = setup("Win32", storage), again = [];
  cached.env.soundBanks = cached.env.fetch = async () => { throw Error("offline"); };
  const wait = cached.api.list(b => again.push(...b));
  assert(again.some(x => x.name === "One") && again.some(x => x.name === "Soft"));
  assert(!again.some(x => x.name === "Unknown"));
  await wait;
  let resolve;
  env.plugin = () => new Promise(r => { resolve = r; });
  const token = {}, late = api.prepare(find("P").key, token);
  token.cancelled = true;
  await assert.rejects(late, /中止/);
  resolve({id: bank, result: {instrument: true}});
  await new Promise(r => setImmediate(r));
  assert.deepEqual(calls.at(-1), {action: "discard", id: bank});
  env.getList = () => [];
  await api.list(() => {});
  assert.equal(api.current({vst}), null);
  await assert.rejects(api.prepare(find("Piano").key), /見つかりません/);
  for (const platform of ["Linux x86_64", "MacIntel"]) {
    const other = setup(platform, storage), items = [];
    await other.api.list(b => items.push(...b));
    assert(!items.some(x => x.kind === "vst3" || x.name === "Piano"));
    assert(items.some(x => x.name === "Soft"));
    assert.equal(other.calls.length, 0);
  }
  console.log("sound-catalog model OK");
}

async function browser() {
  const b = await require("playwright").chromium.launch({channel: "msedge"});
  try {
    const page = await b.newPage();
    await page.route("**/*", route => route.fulfill({contentType: "text/html", body: "<main></main>"}));
    await page.goto("https://fixture.invalid/");
    await page.addScriptTag({content: 'const voices=["Keys"], recordedVoices=[], voiceLabel=i=>voices[i], zoneText=z=>JSON.stringify(z), getList=()=>[], soundBanks=async()=>[], fetch=async()=>({ok:true,json:async()=>({result:{}})})'});
    await page.addScriptTag({content: source});
    await page.evaluate(() => soundCatalog.list(batch => {
      for (const row of batch) document.querySelector("main").append(row.name);
    }));
    assert.equal(await page.locator("main").innerText(), "Keys");
  } finally { await b.close(); }
}
modelOnly().then(() => process.argv.includes("--model-only") || browser())
  .catch(e => { console.error(e); process.exitCode = 1; });

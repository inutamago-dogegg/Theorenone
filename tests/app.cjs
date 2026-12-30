const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const {setTimeout: wait} = require("node:timers/promises");
const port = "17946";
exports.url = "http://127.0.0.1:" + port;
exports.desktop = "http://127.0.0.1:" + 17846;

// page.route で通信を差し替えている間、前の頁の通信が残ったまま読み直すと、Playwrightが次の頁を出さなくなることがある。
// 通信が0.2秒途切れてから読み直すための待ち。開く前に作っておく。
exports.quiet = page => {
  const open = new Set();
  let last = Date.now();
  page.on("request", r => { open.add(r); last = Date.now(); });
  for (const end of ["requestfinished","requestfailed"]) page.on(end, r => { open.delete(r); last = Date.now(); });
  // 前の頁の通信は、頁が替わると終わりが届かないことがある。
  page.on("framenavigated", f => { if (f === page.mainFrame()) open.clear(); });
  return async () => {
    const limit = Date.now()+10000;
    while (open.size || Date.now()-last < 200) {
      if (Date.now() > limit) throw Error("通信が終わりません: "+[...open].map(r => r.method()+" "+r.url()).join(", "));
      await wait(50);
    }
  };
};

exports.standalone = mod => {
  if (process.send && process.env.THEORENONE_TEST_DIR) {
    const dir = process.env.THEORENONE_TEST_DIR;
    if (process.env.THEORENONE_PORT !== port || process.env.LOCALAPPDATA !== dir ||
        !path.basename(dir).startsWith("theo-test-") || process.env.HOME !== dir ||
        process.env.XDG_DATA_HOME !== dir) throw Error("Unsafe test profile");
    if (process.connected) process.disconnect();
    return false;
  }
  exports.run([mod.filename], process.argv.slice(2)).catch(fail);
  return true;
};
function fail(error) { console.error(error); process.exitCode = 1; }

exports.run = async (files, args = []) => {
  for (const name of ["moments-crash.cjs","moments.cjs","slow-reference.cjs","sound-index.cjs"]) {
    const file=files.find(f=>path.basename(f)===name);
    if (file && files.length>1) {
      await exports.run(files.filter(f=>f!==file),args);
      return exports.run([file],args);
    }
  }
  const takes = files.find(f => path.basename(f) === "takes-store.cjs");
  if (takes && files.length > 1) {
    await exports.run(files.filter(f => f !== takes),args);
    return exports.run([takes],args);
  }
  const restart = files.find(f => path.basename(f) === "keep-played.cjs");
  if (restart && !args.length) {
    const other = files.filter(f => f !== restart);
    if (other.length) await exports.run(other);
    for (const mode of ["kill","close"])
      for (const delay of ["0","5000"]) await exports.run([restart], [mode,delay]);
    return;
  }
  if (process.env.THEORENONE_PORT !== undefined && process.env.THEORENONE_PORT !== port ||
      process.env.THEORENONE_TEST_DIR !== undefined) throw Error("Unsafe test environment");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "theo-test-"));
  const root = path.join(dir, process.platform === "darwin" ? "Library/Application Support" : "", "Theorenone");
  const env = {...process.env, LOCALAPPDATA:dir, HOME:dir, XDG_DATA_HOME:dir,
    THEORENONE_TEST_DIR:dir, THEORENONE_PORT:port, THEORENONE_TEST_CODEX:"1"};
  let app, child;
  const stop = () => { child?.kill(); app?.kill(); };
  process.once("exit", stop);
  let interrupted = false;
  for (const signal of ["SIGINT","SIGTERM","SIGHUP"]) process.once(signal, () => {
    interrupted = true;
    process.exitCode = 1;
    stop();
  });
  const results = [];
  try {
    fs.mkdirSync(root, {recursive:true});
    if (files.some(f => ["save-server.cjs","perf.cjs"].includes(path.basename(f)))) {
      const file = path.join(dir, "round.theo");
      fs.writeFileSync(path.join(root,"recent-songs.json"), JSON.stringify([file]));
    }
    if (!restart && !takes && !files.some(f=>path.basename(f)==="moments-crash.cjs")) {
      const server = {...env};
      if (process.platform === "win32" && env.THEORENONE_TEST_NO_FFMPEG === "1") {
        for (const key of Object.keys(server)) if (/^path$/i.test(key)) delete server[key];
        server.PATH = env.SystemRoot + "\\System32";
      }
      app = exports.launch(server);
    }
    let failure;
    app?.on("error", e => failure = e);
    app?.on("exit", () => { failure = Error("Test app stopped"); child?.kill(); });
    for (let i=0; app; i++) {
      if (interrupted) break;
      if (failure) throw failure;
      if (i === 60) throw Error("Test app unavailable");
      const res = await fetch(exports.url+"/health",{redirect:"error",signal:AbortSignal.timeout(400)}).catch(()=>null);
      if (res?.headers.get("X-Theorenone-Pid") === String(app.pid) && await res.text() === "Theorenone") break;
      await wait(100);
    }
    for (const filename of files) {
      for (const end of ["next1","next2","json"]) fs.rmSync(path.join(root, "draft."+end), {force:true});
      fs.rmSync(path.join(root, "records"), {recursive:true,force:true});
      if (interrupted) break;
      if (failure) throw failure;
      if (path.basename(filename) === "save-server.cjs") fs.writeFileSync(path.join(dir, "round.theo"), "before");
      const start = Date.now();
      const label = [path.basename(filename), ...args].join(" ");
      console.log("Running", label);
      child = spawn(process.execPath, [filename,...args], {env,windowsHide:true,stdio:["ignore","inherit","inherit","ipc"]});
      let expired = false;
      const timer = setTimeout(() => { expired = true; child.kill(); }, path.basename(filename)==="measure-moments.cjs" ? 630000 : 180000);
      const [code] = await once(child,"exit").finally(() => clearTimeout(timer));
      child = null;
      const status = expired ? "TIMEOUT" : code === 0 ? "PASS" : "FAIL";
      if (status !== "PASS") {
        process.exitCode = 1;
        // 読み込みが止まった時に、アプリとブラウザーのどちらで止まったかを分ける。
        const asked = Date.now();
        const answer = app && await fetch(exports.url+"/",{signal:AbortSignal.timeout(5000)}).then(async r => r.status+" "+(await r.text()).length,e => e.name);
        console.log("失敗の直後の応答",answer,Date.now()-asked+"ms");
      }
      results.push([status,label,((Date.now()-start)/1000).toFixed(2)+"s"].join(" "));
    }
  } finally {
    if (results.length) console.log(results.join("\n"));
    if (app?.pid && app.exitCode === null && !app.signalCode) {
      const done = once(app,"exit");
      app.kill();
      await done;
    }
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});
  }
};
exports.launch = env => spawn(path.resolve("target/release/theorenone" + (process.platform === "win32" ? ".exe" : "")),
  ["--headless"], {env, windowsHide:true, stdio:["pipe","ignore","inherit"]});

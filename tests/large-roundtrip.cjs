const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const {randomUUID} = require("node:crypto");
const songs = require("./large-song.cjs");
const app = require("./app.cjs");

module.exports = async function roundtrip(cli) {
  const browser = await require("playwright").chromium.launch({channel:"msedge",headless:true});
  try {
    const page = await browser.newPage();
    await page.goto(app.url);
    async function timed(name, operation) {
      const at = performance.now();
      try { return await operation(); }
      finally { console.log(cli ? "CLI" : "HTTP", name, ((performance.now()-at)/1000).toFixed(3), "s"); }
    }
    const source = songs.largeSong(songs.engine());
    await timed("open", () => page.evaluate(text =>
      openProjectFile(new File([text],"large.theo")),source));
    for (const selector of ["#control","#aiMore > summary","#external > summary","#bridge"]) await page.click(selector);
    const token = await page.textContent("#token");
    await page.keyboard.press("Escape");
    async function call(method, args = {}, refusal = false) {
      if (cli) {
        const flags = method === "status" ? ["--request",args.request,"--time",String(args.time)] : ["--json","-"];
        const exe = require("node:path").resolve("target/release/theorenone"+(process.platform==="win32"?".exe":""));
        const child = spawnSync(exe,[method,...flags],{
          input:method==="status" ? "" : JSON.stringify(args),encoding:"utf8",windowsHide:true,
          maxBuffer:20000000,timeout:40000,env:{...process.env,THEORENONE_SESSION:token}
        });
        if (child.error) throw child.error;
        const value = JSON.parse(child.stdout);
        if (refusal) {
          assert.notEqual(child.status,0);
          assert.match(value.message,/大きすぎ/);
        } else assert.equal(child.status,0,value.message);
        return method === "propose" && !refusal ? value.result : value;
      }
      const status = method === "status";
      const {input,...meta} = args;
      const body = JSON.stringify(status ? {token,...meta} : {token,data:{method,...meta,...input}});
      const res = await fetch(app.url+(status?"/control/status":"/control/run"),{
        method:"POST",headers:{"X-Theorenone":"1"},body
      });
      if (res.status===413 && refusal) return;
      assert.ok(res.ok,"HTTP "+res.status);
      const value = await res.json();
      if (refusal) assert.match(value.error,/大きすぎ/);
      else assert.ok(!value.error,value.error);
      return value;
    }
    const inspect = async expected => {
      const reply = await timed("inspect", () => call("inspect"));
      assert.ok(reply.source === expected,"source mismatch");
      assert.equal(reply.comparing,false);
      return reply.revision;
    };
    const base = await inspect(source);
    const number = {request:randomUUID(),time:Date.now()};
    const change = {line:1,before:["tempo 120"],after:["tempo 121"],purpose:"tempo"};
    const lines = source.split("\n");
    const before = lines.at(-2), after = before.replace("音","曲");
    assert.equal(Buffer.byteLength(before),7500002);
    const comment = {line:lines.length-1,before:[before],after:[after],purpose:"comment"};
    const edit = {base,...number,input:{changes:[change,comment],preview:true}};
    const first = await timed("propose", () => call("propose",edit));
    assert.equal(first.pending,true);
    await timed("accept", () => page.click("#accept"));
    const expected = source.replace("tempo 120","tempo 121").replace("音","曲");
    const revision = await inspect(expected);
    assert.notEqual(revision,base);
    assert.deepEqual(await timed("status", () => call("status",number)),
      {status:"applied",stamp:first.revision,result:first});
    assert.deepEqual(await timed("retry", () => call("propose",edit)),first);
    assert.equal(await inspect(expected),revision);
    for (const padding of [" ", "a".repeat(16000001)]) {
      const bad = {...change,before:["tempo 121"],after:["tempo 122"+padding]};
      await timed("oversize "+padding.length, () => call("propose",{
        base:revision,request:randomUUID(),time:Date.now(),input:{changes:[bad]}
      },true));
      assert.equal(await inspect(expected),revision);
    }
  } finally { await browser.close(); }
};

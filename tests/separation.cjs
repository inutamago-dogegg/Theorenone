if (require("./app.cjs").standalone(module)) return;
// Tiny ONNX Identity graph with float32 stereo in/out and a dynamic sample axis.
const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
const bytes = (...x) =>
  Buffer.concat(
    x.map((v) =>
      Buffer.isBuffer(v) ? v : Buffer.from(Array.isArray(v) ? v : [v]),
    ),
  );
function field(n, data) {
  if (typeof data === "number") return bytes(n * 8, data);
  const b = Buffer.from(data);
  return bytes(
    n * 8 + 2,
    b.length < 128 ? b.length : [(b.length & 127) | 128, b.length >> 7],
    b,
  );
}
const shape = bytes(
  ...[1, 2, "time"].map((x) =>
    field(1, field(typeof x === "number" ? 1 : 2, x)),
  ),
);
const info = (x) =>
  bytes(field(1, x), field(2, field(1, bytes(field(1, 1), field(2, shape)))));
const graph = bytes(
  field(1, bytes(field(1, "in"), field(2, "out"), field(4, "Identity"))),
  field(2, "test"),
  field(11, info("in")),
  field(12, info("out")),
);
const model = bytes(field(1, 8), field(8, field(2, 13)), field(7, graph));
(async () => {
  const b = await chromium.launch({
    channel: "msedge",
    args: ["--mute-audio"],
  });
  try {
    const p = await b.newPage();
    await p.goto(require("./app.cjs").url);
    const result = await p.evaluate(async (model) => {
      const frames = 10001,
        signal = new Float32Array(frames * 2);
      signal[400] = 0.5;
      signal[frames + 9000] = -0.25;
      const outcomes = [];
      for (const gpu of [0, 1]) {
        const request = new Blob([
          new Uint32Array([model.length, frames, gpu]),
          new Uint8Array(model),
          signal,
        ]);
        const id = crypto.randomUUID().replaceAll("-", "");
        const response = await fetch("/separate/start/" + id, {
          method: "POST",
          body: request,
        });
        if (!response.ok) throw Error(await response.text());
        const data = await response.arrayBuffer(),
          i = 4 + new DataView(data).getUint32(0, true);
        const header = JSON.parse(new TextDecoder().decode(data.slice(4, i))),
          output = new Float32Array(data.slice(i));
        if (
          output.length !== signal.length ||
          !output.every((v, i) => Math.abs(v - signal[i]) < 1e-6)
        )
          throw Error("stem mismatch");
        outcomes.push(header.provider);
      }
      return outcomes;
    }, Array.from(model));
    const stopped = await p.evaluate(async (model) => {
      const id = crypto.randomUUID().replaceAll("-", "");
      const frames = 44100;
      const body = new Blob([
        new Uint32Array([model.length, frames, 0]),
        new Uint8Array(model),
        new Float32Array(frames * 2),
      ]);
      const work = fetch("/separate/start/" + id, { method: "POST", body });
      const timer = setInterval(
        () => fetch("/separate/stop/" + id, { method: "POST" }),
        60,
      );
      try {
        return await (await work).text();
      } finally {
        clearInterval(timer);
      }
    }, Array.from(model));
    assert.match(stopped, /中止/);
    await require("./menu.cjs").press(p,"library");
    await p.setInputFiles("#refFile", "src/tick.wav");
    await p.waitForFunction(() => $("metrics").textContent.includes("RMS"));
    await p.click("#partTools summary");
    await p.selectOption("#partMethod", "onnx");
    await p.setInputFiles("#partModel", {
      name: "identity.onnx",
      mimeType: "application/octet-stream",
      buffer: model,
    });
    await p.click("#extractParts");
    await p.waitForSelector("#partResults");
    assert.equal(await p.locator("#partChoice option").count(), 1);
    assert.match(await p.textContent("#partStatus"), /identity.onnx/);
    assert.equal(result[0], "CPUExecutionProvider");
    console.log("Local ONNX identity", result);
  } finally {
    await b.close();
  }
})();

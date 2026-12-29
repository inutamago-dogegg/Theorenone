import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";
import helpers from "./extension/message.js";
const { message, inspectPage, picture, imageLimit } = helpers;

const tab = { title: "窓", url: "https://example.invalid/a" };
const source = name => readFileSync(new URL("./extension/" + name, import.meta.url));

test("公開鍵から決まる番号、権限、印の寸法", () => {
  const manifest = JSON.parse(source("manifest.json"));
  const id = createHash("sha256").update(Buffer.from(manifest.key, "base64"))
    .digest("hex").slice(0, 32).replace(/./g, c => String.fromCharCode(97 + parseInt(c, 16)));
  assert.equal(id, "gfolefapbpcmpgpahgddlkdahcnakbgn");
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "contextMenus", "nativeMessaging"]);
  assert.equal(manifest.host_permissions, undefined);
  for (const n of [16, 32, 48, 128]) {
    const png = source(manifest.icons[n]);
    assert.equal(png.readUInt32BE(16), n);
    assert.equal(png.readUInt32BE(20), n);
  }
});

test("ページを読めなくても一通送り、成功と失敗の印を戻す", async () => {
  const badges = [];
  let click, reset, sent;
  const chrome = {
    action: {
      onClicked: { addListener: fn => { click = fn; } },
      setBadgeText: async ({ text }) => { badges.push(text); },
    },
    scripting: { executeScript: async () => { throw Error(); } },
    contextMenus: { onClicked: { addListener() {} } },
    runtime: {
      onInstalled: { addListener() {} },
      sendNativeMessage: async (name, data) => {
        sent = [name, data];
        return { ok: true, picture: false };
      },
    },
  };
  const context = vm.createContext({
    chrome, clearTimeout() {}, setTimeout(fn) { reset = fn; },
    importScripts(name) { vm.runInContext(source(name).toString(), context); },
  });
  vm.runInContext(source("worker.js").toString(), context);
  await click({ ...tab, id: 1 });
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), ["com.theo.references", tab]);
  reset();
  chrome.runtime.sendNativeMessage = async () => { throw Error(); };
  await click({ ...tab, id: 1 });
  reset();
  assert.deepEqual(badges, ["✓", "", "!", ""]);
});

test("通常の一押しでは時刻を送らない", () => {
  assert.deepEqual(message(tab, {}), tab);
  const page = { title: "題", site: "庭", author: "人", cover: tab.url };
  assert.deepEqual(message(tab, {}, { ...page, at: 12 }), { ...tab, ...page });
  assert.deepEqual(message(tab, { menuItemId: "picture", srcUrl: tab.url }), { ...tab, image: tab.url });
});

test("見えている面積で選び、動画がなければページを残す", t => {
  const info = { menuItemId: "moment" };
  const video = (left, right, currentTime) => ({
    getBoundingClientRect: () => ({ left, right, top: 0, bottom: 100 }),
    checkVisibility: () => true, currentTime,
  });
  const videos = [video(-500, 10, 7), video(0, 80, 0), video(50, 300, 3)];
  Object.assign(globalThis, { innerWidth: 100, innerHeight: 100, document: {
    title: "", querySelector: () => null, querySelectorAll: () => videos,
  } });
  t.after(() => { delete globalThis.document; delete globalThis.innerWidth; delete globalThis.innerHeight; });
  assert.equal(message(tab, info, inspectPage(true)).at, 0);
  videos.length = 0;
  assert.deepEqual(message(tab, info, inspectPage(true)), tab);
  assert.deepEqual(message(tab, info, { at: Infinity }), tab);
});

test("小さい絵だけを送る", async t => {
  const server = createServer((req, res) => {
    if (req.url === "/large") res.setHeader("content-length", imageLimit + 1);
    res.end(Buffer.from([137, 80, 78, 71]));
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  assert.equal(await picture(url + "/large"), undefined);
  // Node には FileReader がないので、読み取った Blob だけを変換する。
  globalThis.FileReader = class {
    async readAsDataURL(blob) {
      this.result = "data:;base64," + Buffer.from(await blob.arrayBuffer()).toString("base64");
      this.onload();
    }
  };
  t.after(() => { delete globalThis.FileReader; });
  assert.equal(await picture(url), "iVBORw==");
});

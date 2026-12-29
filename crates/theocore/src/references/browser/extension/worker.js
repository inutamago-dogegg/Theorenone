importScripts("message.js");

const host = "com.theo.references";
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: "picture", title: "絵を残す", contexts: ["image"] });
  chrome.contextMenus.create({ id: "moment", title: "この時刻を残す", contexts: ["video", "page"] });
});

const timers = new Map();
async function save(tab, info = {}) {
  const tabId = tab.id;
  let text = "!";
  try {
    const frames = await chrome.scripting.executeScript({
      target: { tabId }, func: inspectPage, args: [info.menuItemId === "moment"],
    }).catch(() => []);
    const data = message(tab, info, frames[0]?.result);
    if ("image" in data) data.bytes = await picture(info.srcUrl).catch(() => undefined);
    const reply = await chrome.runtime.sendNativeMessage(host, data);
    if (reply.ok && (!("image" in data) || reply.picture)) text = "✓";
  } catch {
    // 受け手が未登録の時も印で知らせる。
  }
  clearTimeout(timers.get(tabId));
  await chrome.action.setBadgeText({ tabId, text });
  timers.set(tabId, setTimeout(() => {
    timers.delete(tabId);
    chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
  }, 3000));
}

chrome.action.onClicked.addListener(tab => save(tab));
chrome.contextMenus.onClicked.addListener((info, tab) => save(tab, info));

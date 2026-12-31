const imageLimit = 45 * 1024 * 1024;

function message(tab, info, page = {}) {
  const result = {
    url: info.pageUrl || tab.url,
    title: (page.title || tab.title || "").slice(0, 1024),
  };
  for (const field of ["author", "site", "cover"]) {
    if (page[field] && (field !== "cover" || page[field].length <= 16384)) {
      result[field] = field === "cover" ? page[field] : page[field].slice(0, 1024);
    }
  }
  if (info.menuItemId === "moment" && Number.isFinite(page.at) && page.at >= 0) {
    result.at = page.at;
  }
  if (info.menuItemId === "picture") {
    result.image = /^https?:\/\//i.test(info.srcUrl) && info.srcUrl.length <= 65536 ? info.srcUrl : "";
  }
  return result;
}

function said(info, data, reply) {
  if (!reply?.ok) return "残せませんでした";
  if ("image" in data) return reply.picture ? "絵を残しました" : "絵は取れず、ページだけ残しました";
  if (info.menuItemId === "moment") {
    if (!("at" in data)) return "時刻は取れず、ページだけ残しました";
    // まだ再生していない。
    if (data.at < 1) return "動画を残しました";
    const s = Math.floor(data.at), two = n => String(n).padStart(2, "0");
    const clock = s < 3600 ? Math.floor(s / 60) : Math.floor(s / 3600) + ":" + two(Math.floor(s / 60) % 60);
    return clock + ":" + two(s % 60) + " を残しました";
  }
  return reply.already ? "もう残してあります" : "残しました";
}

// これもページに写す。ページの見た目とは混ざらない。
function tell(words) {
  document.getElementById("theo-said")?.remove();
  const box = document.createElement("div");
  box.id = "theo-said";
  box.style.cssText = "all:initial;position:fixed;top:16px;right:16px;z-index:2147483647;pointer-events:none";
  const line = document.createElement("div");
  line.setAttribute("role", "status");
  line.style.cssText = "font:14px/1.5 system-ui,sans-serif;color:#fff;background:#222;" +
    "border:1px solid #666;border-radius:6px;padding:8px 14px;box-shadow:0 2px 10px #0006";
  line.textContent = words;
  box.attachShadow({ mode: "closed" }).append(line);
  document.documentElement.append(box);
  setTimeout(() => box.remove(), 3000);
}

// executeScript が関数だけをページに写す。
function inspectPage(moment) {
  const meta = key => document.querySelector(
    `meta[property="${key}"],meta[name="${key}"]`
  )?.content?.trim();
  const page = {
    title: document.title.trim() || meta("og:title"),
    author: meta("author") || meta("article:author"),
    site: meta("og:site_name"),
  };
  const image = meta("og:image");
  if (image && URL.canParse(image, document.baseURI)) {
    page.cover = new URL(image, document.baseURI).href;
  }
  if (moment) {
    let largest = 0;
    for (const video of document.querySelectorAll("video")) {
      const r = video.getBoundingClientRect();
      const width = Math.min(innerWidth, r.right) - Math.max(0, r.left);
      const height = Math.min(innerHeight, r.bottom) - Math.max(0, r.top);
      const area = Math.max(0, width) * Math.max(0, height);
      if (area > largest && video.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
        largest = area;
        page.at = video.currentTime;
      }
    }
  }
  return page;
}

async function picture(url) {
  if (!/^(https?:|data:image\/|blob:)/i.test(url)) return;
  if (url.startsWith("data:") && url.length > imageLimit * 4 / 3 + 256) return;
  const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
  const reader = response.body?.getReader();
  if (!reader) return;
  const chunks = [];
  let size = 0;
  if (!response.ok || Number(response.headers.get("content-length")) > imageLimit) {
    await reader.cancel();
    return;
  }
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > imageLimit) {
      await reader.cancel();
      return;
    }
    chunks.push(value);
  }
  return new Promise((resolve, reject) => {
    const file = new FileReader();
    file.onload = () => resolve(file.result.split(",")[1]);
    file.onerror = reject;
    file.readAsDataURL(new Blob(chunks));
  });
}

if (typeof module !== "undefined") module.exports = { message, said, tell, inspectPage, picture, imageLimit };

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

if (typeof module !== "undefined") module.exports = { message, inspectPage, picture, imageLimit };

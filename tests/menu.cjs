// 使う人と同じ順で押す。しまってある物は、先にメニューや欄を開く。
exports.press = async (page,id,options) => {
  // 参考の欄は、右の「参考」と「AI編集」で入れ替える。
  if (id === "library") {
    const open = await page.locator("#refLane").evaluate(el=>el.classList.contains("expanded"));
    const tab = open ? "control" : "tabReference";
    if (await page.isVisible("#"+tab)) return page.click("#"+tab,options);
    return exports.press(page,open ? "viewAI" : "viewReference",options);
  }
  await exports.reveal(page,id);
  return page.click("#"+id,options);
};
exports.reveal = async (page,id) => {
  const way = await page.evaluate(id => {
    const el = document.getElementById(id);
    const menu = el?.closest("[popover]"), fold = el?.closest("details:not([open])");
    if (el?.closest("#refLane:not(.expanded)") && !el.getClientRects().length) return "library";
    if (menu && !menu.matches(":popover-open")) return '[popovertarget="'+menu.id+'"]';
    if (fold && !el.matches("summary")) return "#"+fold.id+" > summary";
    return null;
  },id);
  if (way === "library") {
    await exports.press(page,way);
    return exports.reveal(page,id);
  }
  if (way) await page.click(way);
};
// 開いたパネルを「閉じる」で閉じて、ピアノロールへ戻る。
exports.home = async page => {
  const close = page.locator("dialog.docked[open] > .dockHandle > button",{hasText:/^閉じる$/});
  while (await close.count()) await close.first().click();
  await page.click('[data-view="Arrange"]');
};

// 残した参考曲を、一覧から選ぶ。
exports.reference = async (page,uuid) => {
  if (!await page.locator("#refManager").evaluate(el=>el.matches(":popover-open"))) await exports.press(page,"refManage");
  await page.click('#refShelf [data-uuid="'+uuid+'"]');
};

// パネルの「並べ方」にしまった物を使う。
exports.dock = async (page,id) => {
  if (!await page.locator("#"+id+"Dock").evaluate(el=>el.matches(":popover-open"))) await page.click("#"+id+" .dockMenuButton");
};

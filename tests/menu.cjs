// 使う人と同じ順で押す。しまってある物は、先にメニューや欄を開く。
exports.press = async (page,id,options) => {
  await exports.reveal(page,id);
  return page.click("#"+id,options);
};
exports.reveal = async (page,id) => {
  const way = await page.evaluate(id => {
    const el = document.getElementById(id);
    const menu = el?.closest("[popover]"), fold = el?.closest("details:not([open])");
    if (el?.closest("#refLane.idle")) return "#addReference";
    if (menu && !menu.matches(":popover-open")) return '[popovertarget="'+menu.id+'"]';
    if (fold && !el.matches("summary")) return "#"+fold.id+" > summary";
    return null;
  },id);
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

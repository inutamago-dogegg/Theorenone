const assert = require("node:assert/strict");
async function open(page) {
  if (!await page.isVisible("#soundQuery")) await page.click("#openSoundList");
}
// 内蔵の音は、曲のテキストでの名前(BassやDrums)でも選べる。
async function choose(page, name, mode = "empty") {
  name = await page.evaluate(n=>voices.indexOf(n)>=0 ? voiceLabel(voices.indexOf(n)) : n,name);
  await open(page);
  const row = page.locator(".soundRow").filter({has:page.locator("span").filter({hasText:new RegExp("^"+name+"(\\s+内蔵)?$")})});
  await row.locator("button").last().click();
  if (mode !== "empty") {
    await row.locator("small").filter({hasText:/試聴中|選択中/}).waitFor();
    if (mode === "try") return;
    await page.click("#soundAccept");
  }
  await row.and(page.locator('[aria-current="true"]')).waitFor();
  assert.equal(await page.textContent("#soundNow"),"今の音　"+name);
  await page.click("#soundClose");
}
module.exports = {open, choose};

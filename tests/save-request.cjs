const assert = require("node:assert/strict");
module.exports = async function saveRequest(page) {
  let saved;
  await page.route("**/songs/save", async route => {
    const request = route.request(), bytes = request.postDataBuffer();
    assert.equal(request.method(), "POST");
    assert.equal(request.headers()["x-theorenone"], "1");
    const at = bytes.indexOf(10);
    assert(at > 0);
    const meta = JSON.parse(bytes.subarray(0,at).toString());
    assert.equal(meta.path, undefined);
    saved = bytes.subarray(at+1);
    await route.fulfill({body:JSON.stringify({id:"test",version:"1",path:"test.theo"})+"\n"});
  }, { times:1 });
  await page.click("#save");
  await page.waitForFunction(()=>activeFile?.id==="test" && !saving);
  assert.equal(saved.toString(), await page.evaluate(()=>src));
  return saved;
};

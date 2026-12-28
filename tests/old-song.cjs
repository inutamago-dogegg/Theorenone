if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
const fs=require("node:fs"), path=require("node:path"), {createHash}=require("node:crypto");

// この作業用フォルダの target/release に 0.4.1 の実行ファイルを用意して一度だけ実行。
// PowerShell: $env:THEORENONE_RECORD_041="1"
// node tests/run.cjs old-song
// Remove-Item Env:THEORENONE_RECORD_041
// 以後は比較したい版に戻して node tests/run.cjs old-song。控えは上書きしない。
(async()=>{
  const song=path.join(__dirname,"old-song.theo"), baseline=path.join(__dirname,"old-song.041.json");
  const record=process.env.THEORENONE_RECORD_041==="1";
  if (!record && !fs.existsSync(baseline)) throw Error("0.4.1 の控えがありません。tests/old-song.cjs 冒頭の手順で作ってください。");
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio"]});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(require("./app.cjs").url);
    await page.setInputFiles("#file",song);
    await page.waitForFunction(()=>model.tracks.length===3);
    const {source,plan}=await page.evaluate(()=>({source:src,plan:JSON.parse(JSON.stringify(model.plan))}));
    assert.equal(source,fs.readFileSync(song,"utf8"));
    for (let i=0;i<3;i++) assert(plan.notes.some(n=>n.track===i));
    const [download]=await Promise.all([page.waitForEvent("download"),require("./menu.cjs").press(page,"wav")]);
    const wav=fs.readFileSync(await download.path());
    assert.equal(wav.toString("ascii",0,4),"RIFF");
    assert(wav.length>44);
    const result={plan,wavSHA256:createHash("sha256").update(wav).digest("hex")};
    if (record) fs.writeFileSync(baseline,JSON.stringify(result,null,2)+"\n",{flag:"wx"});
    else assert.deepEqual(result,JSON.parse(fs.readFileSync(baseline,"utf8")));
    console.log(record?"old-song recorded":"old-song OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

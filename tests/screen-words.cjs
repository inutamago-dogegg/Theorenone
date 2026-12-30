if (require("./app.cjs").standalone(module)) return;
// 画面に出たままになる文を全部書き出し、docs/Screen-Words.md で残す理由を書いた物だけを通す。
// --list を付けると、判定せずに画面ごとの文を出す。--shots <フォルダ> で画面の写真も残す。
const {chromium} = require("playwright"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");

const list = process.argv.includes("--list");
const shots = process.argv.includes("--shots") && process.argv[process.argv.indexOf("--shots")+1];
const url = require("./app.cjs").url;
const table = path.join(__dirname,"../docs/Screen-Words.md");
// 場所の名前と、開く操作。panel.* は起動中の一覧から足す。
const states = {
  netRefs: async page=>{
    await require("./net-refs-fake.cjs")(page,{own:20});
    await page.click("#tabReference");
    await page.waitForSelector(".nrView");
  },
  netRefsWide: async page=>{
    await states.netRefs(page);
    await page.click('[title="一覧を開く"]');
    await page.waitForSelector(".nwView");
  },
  // 写せるかどうかは、試験を動かすブラウザーの許可で変わる。写せた時と写せない時の両方の文を出す。
  netRefsBrowser: async (page,copied = true)=>{
    await states.netRefsWide(page);
    await page.evaluate(copied=>{ navigator.clipboard.writeText = ()=>copied ? Promise.resolve() : Promise.reject(Error()); },copied);
    await page.click('.nwBar [title="その他"]');
    await page.click('.nwMenu [title="ブラウザーから残せるようにする"]');
    await page.getByText(copied ? "フォルダの欄に貼り付ける" : "さっき開いたフォルダを選ぶ").waitFor();
  },
  netRefsBrowserChoose: page=>states.netRefsBrowser(page,false),
  netRefsPlaying: async page=>{
    await states.netRefs(page);
    await page.fill(".nrQuery","静かなピアノ");
    await page.press(".nrQuery","Enter");
    await page.locator(".nrView").first().click();
    await page.waitForSelector("#netRefs iframe");
  },
  first: page=>page.evaluate(()=>setSong(blank,"new")),
  notes: ()=>{},
  drums: page=>page.evaluate(()=>{ setSong(blank.replace("Piano","Drums"),"new"); }),
  settings: page=>page.click("#aiMore > summary"),
  numbers: async page=>{ await page.click("#aiMore > summary"); await page.selectOption("#engine",{index:0}); },
  local: async page=>{ await page.click("#aiMore > summary"); await page.selectOption("#provider","local"); },
  playing: page=>page.click("#play"),
  songMenu: page=>page.click("#songMenuButton"),
  viewMenu: page=>page.click("#viewMenuButton"),
  clipMenu: page=>page.click("#clipMenuButton"),
  partMore: page=>page.click("#partMore > summary"),
  mixer: page=>page.click('[data-view="Mix"]'),
  bars: async page=>{
    const r = await page.locator("#arr .ruler").boundingBox(), [left,w] = await page.evaluate(()=>[trackWidth,barWidth]);
    await page.mouse.move(r.x+left+w+4,r.y+12);
    await page.mouse.down();
    await page.mouse.move(r.x+left+3*w-4,r.y+12,{steps:5});
    await page.mouse.up();
  },
  asked: async page=>{
    await page.fill("#prompt","ベースを入れて");
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForFunction(()=>!codexJob && review?.codex);
  },
};
const places = [...Object.keys(states),"appearance","recent","tempoMap","openSoundList","feel","chordButton","library","effectsTab","deviceSettings","earlierTakes","effectLine","newtrack"].filter(id=>id !== "asked");

// 文と見なす物。「です」「ます」などで言い切る物と、押す所や見出しではない長い文字。
function sentences() {
  const out = new Set(), said = t => /[ぁ-ん].*。|(です|ます|ません|ください|ました)$/.test(t);
  const sentence = (t,e) => said(t) || /^(送る|渡す)物/.test(t) || t.length >= 12 && (t.match(/[ぁ-ん]/g) || []).length >= 4 &&
    !e.closest("button,label,summary,th,h2,h3,h4");
  const seen = e => {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
  };
  for (const e of document.querySelectorAll("body *")) {
    if (e.closest("script,style,option,datalist,textarea,.note,svg,#status,#callout,#logEntries,#answer,.ideas,.historyEntry") || !seen(e)) continue;
    const own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("").replace(/\s+/g," ").trim();
    if (sentence(own,e) || (own && e.matches(".nwMenu > div > div"))) out.add(own);
    if (e.placeholder && !e.value && sentence(e.placeholder,e)) out.add(e.placeholder);
    for (const side of ["::before","::after"]) {
      const text = getComputedStyle(e,side).content.replace(/^"|"$/g,"");
      if (sentence(text,e)) out.add(text);
    }
  }
  return [...out];
}

(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const open = async()=>{ const page = await browser.newPage({viewport:{width:1366,height:800}}); page.setDefaultTimeout(8000);
      // 話すボタンはWindowsでだけ出る。どのOSの写真にも写るようにする。
      await page.route("**/speech/ready",r=>r.fulfill({body:"yes"})); await page.goto(url); return page; };
    const found = new Map();
    let page = await open();
    places.push(...await page.evaluate(()=>commandActions().map(a=>a.id).filter(id=>id.startsWith("panel."))),"asked");
    for (const id of places) {
      await page.close();
      page = await open();
      if (states[id]) await states[id](page);
      else await page.evaluate(id=>commandActions().find(a=>a.id===id).run(),id);
      await page.waitForTimeout(350);
      if (shots) await page.screenshot({path:path.join(shots,id.replace(/[^\p{L}\w.-]/gu,"-")+".png")});
      await page.evaluate(()=>document.querySelectorAll("details").forEach(d=>d.open=true));
      await page.waitForTimeout(80);
      for (const text of await page.evaluate(sentences)) found.set(text,[...(found.get(text) || []),id]);
    }
    if (list) return console.log([...found].map(([text,at])=>at[0]+(at.length>1?" ほか"+(at.length-1):"")+"\t"+text).join("\n"));
    const kept = new Map(fs.readFileSync(table,"utf8").split(/\r?\n/).filter(l=>/^\|(?! ?-)/.test(l))
      .map(l=>l.split("|").slice(1,-1).map(c=>c.trim())).filter(c=>c.length===5 && c.every(Boolean)).map(c=>[c[0],c[4]]));
    const extra = [...found].filter(([text])=>!kept.has(text));
    assert.deepEqual(extra,[],"理由の無い文が画面に出ています。消すか、docs/Screen-Words.md に、誰がどの瞬間に要るかと定番の見せ方を書いてください");
    const gone = [...kept].filter(([text,at])=>text!=="文" && !at.startsWith("足りない時だけ") && !found.has(text)).map(([text])=>text);
    assert.deepEqual(gone,[],"docs/Screen-Words.md に、もう出ない文が残っています");
    console.log("screen words OK");
  } finally { await browser.close(); }
})();

if (require("./app.cjs").standalone(module)) return;
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

function inspect(root) {
  const problems = [];
  const rect = el => el.getBoundingClientRect();
  for (const el of [root, ...root.querySelectorAll("*")]) {
    // Time runs horizontally here. Off-screen bars, notes and steps are reached by scrolling.
    if (el.closest(".ruler,#arr,#rollDesk,#stepRows")) continue;
    if (!el.getClientRects().length || el.matches("option,script,style,details:not([open])")) continue;
    // 閉じた見出しの中の部品も大きさを返すので、見えている物だけを調べる。
    if (el!==root && !el.checkVisibility()) continue;
    const style = getComputedStyle(el);
    if (style.visibility !== "visible") continue;
    const label = el.id || el.textContent.trim().slice(0,32) || el.tagName;
    const text = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).join("");
    const width = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (text.length > 1 && (el.clientWidth ? width : rect(el).width) <= 1.25 * parseFloat(style.fontSize))
      problems.push("一文字幅 " + label);
    // 入力欄は、長い中身を欄の中で送れる。
    if (!el.matches("input") && el.clientWidth && el.scrollWidth > el.clientWidth + 2 &&
        (el === root || !["auto","scroll"].includes(style.overflowX)))
      problems.push("横にはみ出し " + label);
    if (el.clientHeight && el.scrollHeight > el.clientHeight + 2 &&
        ["hidden","clip"].includes(style.overflowY)) problems.push("縦に欠ける " + label);
    if (!el.matches("button,input,select,textarea,summary,a[href],[role=button]")) continue;
    // Allow vertical scrolling, but the whole control must be reachable.
    el.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
    const b = rect(el);
    let left=0, top=0, right=innerWidth, bottom=innerHeight;
    for (let box=el.parentElement;box;box=box.parentElement) {
      const r=rect(box), css=getComputedStyle(box);
      if (box===root || css.overflowX!=="visible") {
        left=Math.max(left,r.left); right=Math.min(right,r.right);
      }
      if (box===root || css.overflowY!=="visible") {
        top=Math.max(top,r.top); bottom=Math.min(bottom,r.bottom);
      }
      // 画面に固定した窓は、その外側の枠では切れない。
      if (css.position==="fixed") break;
    }
    // 窓より背の高い本文の欄は、窓を送って読む。
    const tall = el.matches("textarea") && b.height>bottom-top;
    if (b.left<left-2 || b.right>right+2 || !tall && (b.top<top-2 || b.bottom>bottom+2))
      problems.push("窓の外 " + label);
  }
  return problems;
}

(async () => {
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  const errors = [];
  try {
    for (const width of [1366,980]) {
      const page = await browser.newPage({viewport:{width,height:768}});
      page.setDefaultTimeout(5000);
      page.on("pageerror", e=>errors.push(String(e)));
      await page.goto(require("./app.cjs").url);
      const {dialogs,panels} = await page.evaluate(() => {
        workspace("Arrange");
        update(blank + "\npattern beat {\n steps 4\n hat Xxxx\n}");
        if (!hasSteps()) throw Error("ステップ入力の準備");
        const sample=document.createElement("dialog");
        sample.id="brokenWindow";
        sample.innerHTML='<div style="width:1em">文字の折り返し</div><div style="width:45px;overflow:hidden;white-space:nowrap">長い文章が見えません</div><button style="position:fixed;left:-60px;width:50px">外</button>';
        document.body.append(sample);
        sample.showModal();
        return {dialogs:[...document.querySelectorAll("dialog:not(#brokenWindow)")].map(d=>
          d.id || (d.querySelector("#inspectDraft") ? "draftWarning" : "")),
          panels:[...boardCommands]};
      });
      const broken=await page.locator("#brokenWindow").evaluate(inspect);
      for (const kind of ["一文字幅","横にはみ出し","窓の外"])
        assert.ok(broken.some(x=>x.startsWith(kind)),kind);
      await page.locator("#brokenWindow").evaluate(el=>el.remove());
      async function check(name,selector) {
        const root=page.locator(selector);
        await root.waitFor({state:"visible"});
        for (const expanded of [false,true]) {
          if (expanded) await root.evaluate(el=>el.querySelectorAll("details").forEach(d=>d.open=true));
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
          for (const issue of await root.evaluate(inspect))
            errors.push([width,name,expanded?"展開":"初期",issue].join(" "));
        }
      }
      assert.ok(dialogs.length && panels.length);
      const openers={recentList:"recent",map:"tempoMap",themeSettings:"appearance",editor:"code",palette:"commands",studio:"render"};
      for (const id of dialogs) {
        if (id==="draftWarning") {
          await page.evaluate(()=>{
            workspace("Arrange");
            const before=localStorage.getItem("draft");
            try {
              localStorage.draft=src+"\n// window fit";
              $("render").click();
              $("bounce").onclick=e=>{e.preventDefault();throw Error("下書きの確認が開きません")};
              $("bounce").click();
            } finally {
              if (before===null) localStorage.removeItem("draft");
              else localStorage.draft=before;
            }
          });
          await check(id,"dialog[open]:has(#inspectDraft)");
          continue;
        }
        assert.ok(openers[id],"開き方が未登録 "+id);
        await page.evaluate(key=>{workspace("Arrange");$(key).click()},openers[id]);
        await check(id,"#"+id+"[open]");
      }
      for (const [key,expected] of [["console","filterLog"],["deviceSettings","speaker"],["recovery","pack"]]) {
        await page.evaluate(key=>{
          workspace("Arrange");
          if(key==="deviceSettings") $("appearance").click();
          $(key).click();
        },key);
        await check(key,"#studio[open]:has(#"+expected+")");
      }
      for (const name of panels) {
        const selector=await page.evaluate(name=>{
          workspace("Arrange");
          if(name==="ライブラリ") {revealTile(name);return "#refLane.expanded"}
          if(name==="AI 操作・外部連携") {revealTile(name);return "#aiRail:has(#prompt:focus)"}
          workspace("All");
          revealTile(name);
          return ".boardGrid > details[open][data-name="+CSS.escape(name)+"] > .tileBody";
        },name);
        await check(name,selector);
      }
      await page.close();
    }
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

const assert = require("node:assert/strict");
const {noteScroll, changedPlace} = require("../src/show-notes.js");
const view = {left:54, right:300, top:25, bottom:125};
const box = (top,left=60,right=80,h=19) => ({top,bottom:top+h,left,right});
const scroll = (...boxes) => noteScroll(view,boxes,20);
assert.equal(scroll(),null);
assert.equal(scroll(box(6)), -59);
// 一部だけ見えている時は、全部が入るなら要る分だけ動かす。
assert.equal(scroll(box(7)), -18);
assert.equal(scroll(box(125)),60);
assert.equal(scroll(box(124),box(180)),75);
assert.equal(scroll(box(30),box(90)),null);
assert.equal(scroll(box(30),box(180)),null);
assert.equal(scroll(box(40,0,54),box(90,300,302)),null);
assert.equal(scroll(box(40,0,55),box(180)),null);
assert.equal(scroll(box(40,0,54),box(180)),115);
assert.equal(scroll(box(130),box(170)),85);
assert.equal(scroll(box(-150),box(200)),-215);
for (const h of [1,6,14,20,36]) {
  const rows = [81,57,49,42,38,36];
  const hits = [42,36].map(pitch => box(125+rows.indexOf(pitch)*h,54,56,h));
  assert.equal(noteScroll(view,hits,h),50+4.5*h);
}
// 入り切らない和音は、音の多い所を真ん中に見せる。見えていない小節の音には引かれない。
assert.equal(scroll(box(-300),box(200),box(220),box(240)),155);
assert.equal(scroll(box(10),box(200),box(220),box(240)),155);
assert.equal(scroll(box(-900,900,950),box(200),box(220),box(240)),155);
const track = (name,...starts) => ({name,places:starts.map(start=>({name:"part1",start}))});
const lead=track("Lead",0,960), bass=track("Bass",0);
const place = (tracks,i=0,j=0,song=0) => ({tracks,track:tracks[i],i,j,song});
const a=place([lead,bass]);
assert(!changedPlace(a,a));
assert(!changedPlace(a,place([track("Lead",0,960),bass])));
assert(!changedPlace(a,place([track("NewName",0,960),bass])));
assert(changedPlace(a,place([bass,lead])));
assert(changedPlace(a,place([lead,bass],1)));
assert(changedPlace(a,place([lead,bass],0,1)));
assert(changedPlace(a,place([lead,bass],0,0,1)));
assert(changedPlace(a,place([track("Lead",960),bass])));
assert(changedPlace(place([lead,bass],0,1),a));

// Exercise the real opening guard with a counted scroll setter, without a browser.
const vm = require("node:vm");
let writes = 0, top = 0;
const roll = {clientWidth:300,clientHeight:125,clientTop:0,clientLeft:0,
  getBoundingClientRect:()=>({top:0,left:0}),
  get scrollTop(){return top},set scrollTop(value){writes++;top=value}};
const env = {songIdentity:0,ti:0,pi:0,tr:lead,model:{tracks:[lead,bass]},
  drumRows:null,liveKeys:new Map(),playing:false,gridNotes:[{}],rowHeight:20,pitchRow:()=>3,
  $:id=>id==="roll"?roll:{children:[{getBoundingClientRect:()=>box(180)}]}};
vm.runInNewContext(require("node:fs").readFileSync(require.resolve("../src/show-notes.js"),"utf8"),env);
function open(i,explicit=false) {
  env.ti=i;
  env.tr=env.model.tracks[i];
  env.showSelectedNotes(explicit,42);
}
open(0); open(0,true);
assert.equal(writes,1);
env.playing=true;
open(1); open(1,true);
assert.equal(writes,1);
open(0,true);
assert.equal(writes,2);
env.liveKeys.set("KeyA",{});
open(1,true);
env.liveKeys.clear();
env.playing=false;
open(1);
assert.equal(writes,2);
env.gridNotes=[];
open(0); open(0);
assert.equal(writes,3);
assert.equal(top,32.5);
console.log("show-notes model OK");
if (process.argv.includes("--model-only")) return;

if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page=await browser.newPage();
    await page.goto(require("./app.cjs").url);
    await page.evaluate(()=>{
      const part=(name,n)=>trackText(name).replace("bars 4","bars 4\n    "+n+":1/4");
      if(!update(["tempo 120","meter 4/4",part("Bass","C2"),part("Lead","F6"),
        part("Kit","C2").replace("Piano","Drums"),trackText("Empty")].join("\n"))) throw Error("score");
    });
    const clips=page.locator("#arr .lane .clip");
    const visible=()=>page.evaluate(()=>{
      const r=$("roll"), b=r.getBoundingClientRect(), n=$("noteLayer").firstChild.getBoundingClientRect();
      return n.bottom>b.top+25 && n.top<b.top+r.clientHeight && n.right>b.left+54 && n.left<b.left+r.clientWidth;
    });
    for(const width of [1366,980]) for(const theme of ["urban","moon","indigo","fire"]) {
      await page.setViewportSize({width,height:800});
      await page.evaluate(t=>{
        if(t==="urban") delete document.documentElement.dataset.theme;
        else document.documentElement.dataset.theme=t;
      },theme);
      await clips.nth(0).click();
      // The names on the white keys stay dark in every theme.
      assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector("#grid .pitch:not(.black):not(.pressed) .key")).color),"rgb(34, 34, 34)");
      await page.locator("#arr b").filter({hasText:/^Lead$/}).first().click();
      assert.equal(await page.evaluate(()=>ti),1);
      assert(await visible());
      await page.evaluate(()=>$("roll").scrollTop=0);
      await clips.nth(1).click();
      await page.click("#otherParts");
      assert.equal(await page.evaluate(()=>$("roll").scrollTop),0);
      await page.click("#otherParts");
      const error=await page.evaluate(()=>{
        const roll=$("roll"), offset=(roll.clientHeight-25)/2, old=rowHeight;
        zoomRows(1);
        return Math.abs(roll.scrollTop-(offset*rowHeight/old-offset));
      });
      assert(error<=1);
      await clips.nth(2).click();
      assert(await visible());
      await page.evaluate(()=>zoomRows(-1));
      await clips.nth(3).click();
      await page.waitForFunction(()=>$("otherNotes").childElementCount>0,null,{timeout:5000});
    }
    // 開いた後で窓が変わっても、見えている小節の音は見えたまま。自分で動かした後は戻さない。
    await page.setViewportSize({width:1366,height:900});
    await page.evaluate(()=>update(["tempo 120","meter 4/4",trackText("Chords").replace("bars 4","bars 4\n    at 1:1:0 [C4 E4 G4]"),trackText("Empty")].join("\n")));
    // 大きさの変化は描く時に伝わる。遅い機械でも確かめられるよう、時間でなく描いた回数で待つ。
    const drawn=()=>page.evaluate(async()=>{ for(let i=0;i<4;i++) await new Promise(requestAnimationFrame); });
    const place=()=>page.evaluate(()=>JSON.stringify({top:$("roll").scrollTop,left:$("roll").scrollLeft,height:$("roll").clientHeight,row:rowHeight,playing,keys:liveKeys.size,notesAt}));
    const allShown=()=>page.evaluate(()=>{
      const r=$("roll"), b=r.getBoundingClientRect();
      return [...$("noteLayer").children].every(n=>{
        const a=n.getBoundingClientRect();
        return a.top>=b.top+24 && a.bottom<=b.top+r.clientHeight+1;
      });
    });
    await clips.nth(1).click();
    await clips.nth(0).click();
    assert(await allShown());
    await page.evaluate(()=>{ document.body.style.setProperty("--toolsHeight","90px"); });
    await drawn();
    const fits=await page.evaluate(()=>(pitchRow(60)-pitchRow(67)+1)*rowHeight<=$("roll").clientHeight-25);
    assert(fits, "試す和音がマス目に入り切らない");
    assert(await allShown(),await place());
    await page.evaluate(()=>{ $("roll").scrollTop=0; document.body.style.removeProperty("--toolsHeight"); });
    await drawn();
    assert.equal(await page.evaluate(()=>$("roll").scrollTop),0);
    // 参考曲の欄を開いても、パートの並びと下のボタンの見える高さは減らない。
    for(const width of [1366,980]) {
      await page.setViewportSize({width,height:800});
      const lanes=()=>page.evaluate(()=>$("timeline").clientHeight);
      const closed=await lanes();
      await page.evaluate(()=>{$("refLane").classList.remove("idle");document.body.classList.add("refAbove")});
      await drawn();
      const opened=await lanes();
      assert(opened>=closed-2,width+": "+closed+" -> "+opened);
      await page.evaluate(()=>$("refLane").classList.add("idle"));
      await drawn();
      assert.equal(await lanes(),closed);
    }
    // 空のピアノは、低いベースだけでなく、鍵盤で弾く高さに近い和音の所を開く。
    await page.evaluate(()=>{
      const part=(name,n)=>trackText(name).replace("bars 4","bars 4\n    "+n+":1/4");
      update(["tempo 120","meter 4/4",part("Bass","C2"),part("Chords","C4"),trackText("Empty")].join("\n"));
    });
    await clips.nth(2).click();
    assert(await page.evaluate(()=>{
      const top=pitchRow(60)*rowHeight, roll=$("roll");
      return top>=roll.scrollTop && top+rowHeight<=roll.scrollTop+roll.clientHeight-25;
    }));
    // An empty drum clip must show its rows, also right after the voice changes.
    const rowsVisible=()=>page.evaluate(()=>{
      const r=$("roll").getBoundingClientRect(), keys=[...document.querySelectorAll("#grid .key")];
      return keys.length<20 && [keys[0],keys.at(-1)].every(k=>{
        const b=k.getBoundingClientRect(); return b.top>=r.top && b.bottom<=r.bottom+1;
      });
    });
    await page.evaluate(()=>update(["tempo 120","meter 4/4",trackText("Lead").replace("bars 4","bars 4\n    C4:1/4"),
      trackText("Empty")].join("\n")));
    await clips.nth(1).click();
    await require("./sound-steps.cjs").choose(page,"Drums");
    assert(await rowsVisible());
    await clips.nth(0).click();
    assert(await visible());
    await clips.nth(1).click();
    assert(await rowsVisible());
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});

const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const code = ["language","pattern","functions","model","volume-move","volume-line",
  "bar-names","repeat-notes","repeat-changes","repeat-model","range-model","clip-edit"]
  .map(f=>fs.readFileSync(path.join(__dirname,"../src",f+".js"),"utf8")).join("\n");
const {parse,blank,rangeEditor,repeatBars,barNameChange,clipProposal} =
  Function(code+"\nreturn {parse,blank,rangeEditor,repeatBars,barNameChange,clipProposal}")();
const set = (source,first,count,name)=>barNameChange(source,{first,count,name,
  action:name==null?"remove_bar_name":"bars_name"});
const names = source=>(parse(source).arrangement.barNames ?? [])
  .map(n=>[n.first,n.last,n.name]).sort((a,b)=>a[0]-b[0]);
const source = "meter_at 3840 3/4\nmeter_at 9600 5/8\n"+blank.replace("bars 4","bars 4\n    at 0/1 C4:1/4");
const a = set(source,1,4,"A");
assert.deepEqual(parse(a).plan,parse(source).plan);
assert.equal(set(a,1,4),source);
assert.equal(set(source,1,1),source);
const b = set(a,2,2,'サビ "//"');
assert.deepEqual(names(b),[[1,2,"A"],[2,4,'サビ "//"'],[4,5,"A"]]);
assert.equal(parse(b).grid.at(4),9600);
assert.throws(()=>parse(a+'\nbars_name 4 2 "B"'));
for (const bad of ['0 1 "A"','1 0 "A"','1 1 ""','1 1 A','999999999 1 "A"'])
  assert.throws(()=>parse(blank+"\nbars_name "+bad));
const tail = set(blank,8,2,"間奏");
assert.equal(parse(tail).plan.end,parse(blank).plan.end);
assert.deepEqual(names(repeatBars(tail,8,10)),[[8,10,"間奏"],[10,12,"間奏"]]);
const edit = rangeEditor();
const moved = edit(a,"move",2,4,6).source;
assert.deepEqual(names(moved),[[1,3,"A"],[4,6,"A"]]);
assert.equal(edit(moved,"move",4,6,2).source,a);
assert.deepEqual(names(edit(a,"space",2,4).source),[[1,2,"A"],[4,7,"A"]]);
const cut = edit(a,"cut",2,4).source;
assert.deepEqual(names(cut),[[1,3,"A"]]);
assert.deepEqual(names(repeatBars(a,1,5)),[[1,5,"A"],[5,9,"A"]]);
assert.equal(edit(cut,"paste",2,3,2).source,a);
edit(a,"copy",2,4);
const pasted = edit(set(a,1,4,"B"),"paste",1,2,1).source;
assert.deepEqual(names(pasted),[[1,3,"A"],[3,7,"B"]]);
assert.throws(()=>edit(pasted,"paste",1,2,1,"other"));
assert.deepEqual(names(edit(tail,"delete",1,3).source),[[6,8,"間奏"]]);
const section = blank+"\narrangement {\n section intro 4bars\n}";
assert.deepEqual(parse(set(section,1,2,"intro")).plan,parse(section).plan);
for (const [before,name,expected] of [[source,"A",a],[a,"B",set(a,1,4,"B")],[a,null,source]]) {
  const [change] = clipProposal(before,{action:name?"bars_name":"remove_bar_name",first:1,count:4,name});
  const lines = before.split("\n");
  lines.splice(change.line-1,change.before.length,...change.after);
  assert.equal(lines.join("\n"),expected);
}
console.log("bar-names model OK");
if (process.argv.includes("--model-only")) return;

(async()=>{
  const browser = await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    for (const width of [980,1366]) for (const theme of ["","indigo","fire","moon"]) {
      const page = await browser.newPage({viewport:{width,height:800}});
      await page.goto(require("./app.cjs").url);
      await page.evaluate(theme=>{
        if (theme) document.documentElement.dataset.theme = theme;
        else delete document.documentElement.dataset.theme;
      },theme);
      const ruler = page.locator("#arr .ruler");
      const box = await ruler.boundingBox();
      const [left,size] = await page.evaluate(()=>[trackWidth,barWidth]);
      await page.mouse.move(box.x+left+2,box.y+12);
      await page.mouse.down();
      await page.mouse.move(box.x+left+size-2,box.y+12,{steps:6});
      await page.mouse.up();
      for (const id of ["repeatRange","deleteRange","nameBars"])
        await page.locator("#"+id).click({trial:true});
      await page.click("#nameBars");
      await page.getByLabel("小節の名前").fill("仮");
      await page.getByLabel("小節の名前").dispatchEvent("keydown",{key:"Enter",isComposing:true});
      assert.ok(await page.getByLabel("小節の名前").isVisible());
      await page.keyboard.press("Escape");
      await page.click("#nameBars");
      await page.locator("#barNameMenu").getByText("サビ",{exact:true}).click();
      const label = page.locator("#barNames button").first();
      await label.focus();
      await page.keyboard.press("F2");
      await page.keyboard.press("Escape");
      await label.dblclick();
      await page.getByLabel("小節の名前").fill("長い名前を付けたサビ");
      await page.keyboard.press("Enter");
      assert.equal(await label.getAttribute("title"),"長い名前を付けたサビ");
      // 名前を押すと、その小節から直せる。Shiftを押しながら次の名前か小節を押すと、そこまでまとめて選ぶ。
      const now = await page.evaluate(()=>src);
      await page.evaluate(()=>{ update(barNameChange(src,{first:3,count:2,name:"間奏",action:"bars_name"})); repeatSelection.clear(); seek(0); });
      const chosen = ()=>page.evaluate(()=>[repeatSelection.range().slice(),model.grid.number(tick)]);
      const next = page.locator("#barNames button[title='間奏']");
      await next.click();
      assert.deepEqual(await chosen(),[[3,5],3]);
      await label.click({modifiers:["Shift"]});
      assert.deepEqual(await chosen(),[[1,5],1]);
      await label.click();
      assert.deepEqual(await chosen(),[[1,2],1]);
      const long = await ruler.boundingBox();
      await page.keyboard.down("Shift");
      await page.mouse.click(long.x+left+size*2.5,long.y+12);
      await page.keyboard.up("Shift");
      assert.deepEqual(await chosen(),[[1,4],1]);
      await page.evaluate(()=>document.activeElement?.blur());
      await page.keyboard.press("ControlOrMeta+z");
      assert.equal(await page.evaluate(()=>src),now);
      await label.click({button:"right"});
      await page.getByText("名前を外す",{exact:true}).click();
      assert.equal(await page.locator("#barNames").count(),0);
      await page.keyboard.press("ControlOrMeta+z");
      await label.waitFor();
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio"]});
  try {
    const page=await browser.newPage();
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(5000);
    await page.goto(require("./app.cjs").url);
    const score=()=>page.evaluate(()=>src);
    const key=k=>page.keyboard.press(k);
    const ruler=page.locator("#arr .ruler");
    const band=page.locator("#barRange");
    const base=await page.evaluate(()=>{
      const track=name=>trackText(name).replace("bars 4","bars 8\n"+
        Array.from({length:8},(_,i)=>"    at "+i+"/1 C4:1/4(vel="+(60+i)+")").join("\n"));
      update(["tempo 120","meter 4/4",track("Lead"),track("Bass").replace("Piano","Bass"),
        track("Kit").replace("Piano","Drums")].join("\n"));
      select(0,0);
      return src;
    });
    async function point(bar,onClip=false) {
      const box=await ruler.boundingBox();
      const [x,w]=await page.evaluate(()=>[trackWidth,barWidth]);
      const clip=await page.locator("#arr .clip").first().boundingBox();
      return [box.x+x+(bar-1)*w,onClip?clip.y+clip.height/2:box.y+12];
    }
    async function drag(from,to,clip=false,cancel=false) {
      await page.mouse.move(...await point(from,clip));
      await page.mouse.down();
      await page.mouse.move(...await point(to,clip),{steps:8});
      if (cancel) {
        assert.equal(await page.locator("#rangeDrop").count(),1);
        assert.equal(await cursor(),"grabbing");
        await key("Escape");
      }
      await page.mouse.up();
    }
    const reset=async()=>{
      await page.evaluate(()=>{followUntil=0;$("timeline").scrollLeft=0;});
      await key("Escape");
    };
    const undo=async()=>{await key("ControlOrMeta+z");assert.equal(await score(),base);await reset();};
    const velocities=()=>page.evaluate(()=>model.tracks.map(t=>t.performance.map(n=>n.vel).sort((a,b)=>a-b)));
    for(const width of [1366,980]) for(const theme of ["urban","indigo","fire","moon"]) {
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
      await page.setViewportSize({width,height:800});
      await reset();
      await drag(2.02,2.98);
      for(const id of ["repeatRange","deleteRange"]) {
        const box=await page.locator("#"+id).boundingBox();
        assert.ok(box.x>=0 && box.x+box.width<=width);
        await page.locator("#"+id).click({trial:true});
      }
      await page.click("#deleteRange");
      assert.deepEqual(await velocities(),Array(3).fill([60,62,63,64,65,66,67]));
      await undo();
    }
    await page.setViewportSize({width:1366,height:800});
    // 小節のボタンは、パートが3つでも、全部は見えないほど多くても、どのクリップの上にも出ない。
    for (const more of [0,9]) {
      if (more) assert(await page.evaluate(n=>update(src.trimEnd()+"\n"+Array.from({length:n},(_,i)=>trackText("More_"+i)).join("\n")),more));
      for (const [width,height] of [[1366,768],[980,700]]) {
        await page.setViewportSize({width,height});
        for (const t of [0,2]) {
          await reset();
          await page.evaluate(t=>select(t,0),t);
          await drag(1.02,2.98);
          const spot=await page.evaluate(()=>{
            const box=e=>e.getBoundingClientRect(), group=box($("continueBars").parentNode), dock=box($("addParts")).top-5;
            const list=box($("timeline")), lane=box($("arr").querySelectorAll(".lane")[ti]);
            return {dock,top:group.top,bottom:group.bottom,left:group.left,right:group.right,add:box($("addBeside")).right,
              list:[list.left+$("timeline").clientWidth,list.top+$("timeline").clientHeight],lane:[lane.top,lane.bottom],ruler:box($("arr").querySelector(".ruler")).bottom};
          });
          const at=JSON.stringify([more,width,t,spot]);
          assert(spot.top>=spot.dock && spot.bottom<=spot.list[1]+1,at);
          assert(spot.left>=spot.add && spot.right<=spot.list[0]+1,at);
          assert(spot.lane[0]>=spot.ruler-1 && spot.lane[1]<=spot.dock+1,at);
        }
      }
      await reset();
      if (more) { await key("ControlOrMeta+z"); assert.equal(await score(),base); }
    }
    await page.setViewportSize({width:1366,height:800});
    // 1小節目のベースを、空いている2小節目から曲の終わりまで続け、一度で戻す。
    await page.evaluate(()=>{update(src.split("track ").map((t,i)=>i>1?t.replace(/(    at [2-7]\/1 .*\n?)+/,""):t).join("track "));select(0,0);});
    const short=await score();
    await drag(1.02,2.98);
    assert.equal(await page.innerText("#continueBars"),"BassとKitを8小節まで続ける");
    // 指している間、伸びる二つのパートに、伸びる先が出る。離れると消える。
    await page.hover("#continueBars");
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll("#arr .lane")].map(lane=>[...lane.querySelectorAll(".goesOn")]
      .map(e=>[Math.round((e.offsetLeft-trackWidth)/barWidth)+1,Math.round(e.offsetWidth/barWidth)]))),[[],[[3,6]],[[3,6]]]);
    await page.mouse.move(5,5);
    assert.equal(await page.locator(".goesOn").count(),0);
    await page.click("#continueBars");
    assert.equal(await page.locator(".goesOn").count(),0);
    assert.deepEqual((await velocities()).slice(1),Array(2).fill([60,60,60,60,61,61,61,61]));
    await key("ControlOrMeta+z");
    assert.equal(await score(),short);
    await key("ControlOrMeta+z");
    assert.equal(await score(),base);
    await reset();
    const full=await score();
    await page.evaluate(()=>{update(src.split("track ").map((t,i)=>i===2?t.replace(/(    at [1-7]\/1 .*\n?)+/,""):t).join("track "));select(1,0);});
    const alone=await score();
    await drag(1.02,1.98);
    await page.click("#continueBars");
    assert.deepEqual((await velocities())[1],Array(8).fill(60));
    assert(await page.locator("#continueBars").isDisabled());
    await key("ControlOrMeta+z");
    assert.equal(await score(),alone);
    // 先の小節に自分の音がある時は、その音を残して手前で止まる。戻すのも一度。
    await page.evaluate(()=>{const parts=src.split("track ");
      parts[2]=parts[2].replace(/(    at 0\/1 .*\n)/,"$1    at 11/2 E4:1/8(vel=33)\n");update(parts.join("track "));select(1,0);});
    const mine=await score();
    await reset();
    await drag(1.02,1.98);
    await page.click("#continueBars");
    assert.deepEqual((await velocities())[1],[33,...Array(5).fill(60)]);
    assert.deepEqual(await page.evaluate(()=>model.plan.notes.filter(n=>n.track===1 && n.start>=5*model.bar).map(n=>[n.start/model.bar,n.vel])),[[5.5,33]]);
    await key("ControlOrMeta+z");
    assert.equal(await score(),mine);
    await page.evaluate(text=>{update(text);select(0,0);},full);
    await reset();
    await drag(2.02,3.98);
    const handle=page.locator("#rangeHandle");
    const cursor=()=>handle.evaluate(el=>getComputedStyle(el).cursor);
    assert.equal(await cursor(),"grab");
    assert.equal(await page.evaluate(([x,y])=>getComputedStyle(document.elementFromPoint(x,y)).cursor,
      await point(1.25)),"pointer");
    await drag(2.5,1.01,false,true);
    assert.equal(await cursor(),"grab");
    assert.equal(await score(),base);
    await drag(2.5,1.01);
    assert.deepEqual(await page.evaluate(()=>model.tracks.map(t=>t.performance.find(n=>n.start===0).vel)),[61,61,61]);
    await undo();
    await drag(2.02,2.98);
    await page.click("#repeatRange");
    const repeated=await score();
    await page.evaluate(()=>{followUntil=0;$("timeline").scrollLeft=0;});
    assert.equal(await band.count(),1);
    const starts=()=>page.evaluate(()=>model.tracks.map(t=>t.performance.map(n=>[n.start,n.vel]).sort((a,b)=>a[0]-b[0])));
    const beforeDrag=await starts();
    await drag(3.5,1.15,true);
    assert.equal(await band.count(),0);
    const afterDrag=await starts();
    assert.equal(afterDrag[0][0][1],61);
    assert.deepEqual(afterDrag.slice(1),beforeDrag.slice(1));
    await key("ControlOrMeta+z");
    assert.equal(await score(),repeated);
    await undo();
    await drag(2.02,2.98);
    const bass=await page.locator("#arr .lane .clip").nth(1).boundingBox();
    await page.mouse.click((await point(2.5))[0],bass.y+bass.height/2);
    assert.equal(await band.count(),0);
    assert.equal(await page.evaluate(()=>ti),1);
    await reset();
    await drag(2.02,2.98);
    await page.mouse.click(...await point(2.5,true),{button:"right"});
    assert.equal(await band.count(),0);
    assert.equal(await page.locator("#clipMenu").count(),1);
    await key("Escape");
    await reset();
    await drag(2.02,2.98);
    await page.evaluate(()=>{ $("timeline").scrollLeft=6*barWidth; });
    await page.mouse.click(...await point(9.25,true));
    await page.evaluate(()=>{ $("timeline").scrollLeft=0; });
    assert.equal(await band.count(),0);
    assert.equal(await score(),base);
    await drag(2.02,2.98);
    await key("ControlOrMeta+c");
    await page.mouse.click(...await point(1.1));
    await key("ControlOrMeta+v");
    assert.equal(await page.evaluate(()=>model.plan.end),9*3840);
    await undo();
    await drag(2.02,2.98);
    await key("ControlOrMeta+x");
    await key("ControlOrMeta+v");
    assert.equal(await score(),base);
    await reset();
    const input=page.locator("#rangeMenu input"),line=page.locator("#rangeDrop");
    const closed=async()=>{
      assert.equal(await input.count(),0);
      assert.equal(await line.count(),0);
    };
    const openMenu=async()=>{
      await page.mouse.click(...await point(2.4),{button:"right"});
      assert.equal(await input.inputValue(),"4");
      assert.equal(await page.textContent("#rangeMenu button"),"小節を空ける");
      assert.ok(Math.abs((await line.boundingBox()).x-(await point(2))[0])<2);
    };
    await openMenu();
    await key("Escape");
    await closed();
    await openMenu();
    await page.mouse.click(...await point(1.1));
    await closed();
    await openMenu();
    await page.evaluate(()=>update(src.replace("tempo 120","tempo 115")));
    await closed();
    await undo();
    await openMenu();
    await input.fill("2");
    await key("Enter");
    await closed();
    assert.equal(await page.evaluate(()=>model.plan.end),10*3840);
    await undo();
    await drag(2.02,2.98);
    await page.focus("#title");
    await key("Delete");
    assert.equal(await score(),base);
    await page.evaluate(()=>document.activeElement.blur());
    await key("Delete");
    assert.equal(await band.count(),0);
    await undo();
    // The last selection owns the shortcuts, including keyboard selection.
    await drag(2.02,2.98);
    await key("ControlOrMeta+a");
    assert.equal(await band.count(),0);
    assert.equal(await page.evaluate(()=>selectedNotes().length),8);
    await key("ControlOrMeta+c");
    assert.equal(await page.evaluate(()=>localCopy.notes.length),8);
    await key("Delete");
    assert.deepEqual(await page.evaluate(()=>model.tracks.map(t=>t.performance?.length??0)),[0,8,8]);
    await undo();
    await drag(2.02,2.98);
    await key("ControlOrMeta+a");
    await drag(2.02,2.98);
    assert.equal(await page.evaluate(()=>selectedNotes().length),0);
    assert.equal(await page.locator("#noteLayer .sel").count(),0);
    await key("ControlOrMeta+d");
    assert.equal(await page.evaluate(()=>model.plan.end),9*3840);
    await undo();
    await drag(2.02,2.98);
    await page.locator("#noteLayer .note").first().click({position:{x:3,y:3}});
    assert.equal(await band.count(),0);
    assert.equal(await page.evaluate(()=>selectedNotes().length),1);
    await key("ControlOrMeta+d");
    assert.equal(await page.evaluate(()=>model.plan.notes.length),25);
    await undo();
    await drag(2.02,2.98);
    await key("ControlOrMeta+a");
    await key("ControlOrMeta+x");
    assert.equal(await page.evaluate(()=>model.plan.notes.length),16);
    await page.evaluate(()=>seek(0));
    await key("ControlOrMeta+v");
    assert.equal(await page.evaluate(()=>model.plan.notes.length),24);
    await key("ControlOrMeta+z");
    await undo();
    await drag(2.02,2.98);
    await page.locator("#grid .ruler").click({position:{x:80,y:10}});
    assert.equal(await band.count(),0);
    assert.equal(await score(),base);
    await drag(2.02,2.98);
    await page.locator("#grid .key").nth(67).click();
    assert.equal(await band.count(),0);
    assert.equal(await score(),base);
    for (const op of ["ControlOrMeta+c","ControlOrMeta+x"]) {
      await drag(2.02,2.98);
      await key(op);
      const saved=await score();
      await page.evaluate(()=>{
        update(src.replaceAll("vel=67","vel=95"));
        seek(0);
      });
      const edited=await score();
      assert.notEqual(saved,edited);
      await reset();
      await drag(2.02,2.98);
      await page.evaluate(()=>seek(0));
      await key("ControlOrMeta+v");
      assert.deepEqual(await page.evaluate(()=>model.tracks.map(t=>
        [t.performance.find(n=>n.start===0).vel, t.performance.some(n=>n.vel===95)])),
        Array(3).fill([61,true]));
      await key("ControlOrMeta+z");
      assert.equal(await score(),edited);
      await key("ControlOrMeta+z");
      assert.equal(await score(),saved);
      if (op==="ControlOrMeta+x") await key("ControlOrMeta+z");
      assert.equal(await score(),base);
      await reset();
    }
    await page.click("#play");
    await page.waitForFunction(()=>playing && tick>0);
    await drag(2.02,2.98);
    await key("Delete");
    assert.deepEqual(await page.evaluate(()=>[playing,model.plan.end]),[true,7*3840]);
    assert.deepEqual(errors,[]);
    console.log("range-edit OK");
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
const assert = require("node:assert/strict");
const vm = require("node:vm"), fs = require("node:fs");
const ctx = vm.createContext({assert,crypto});
for (const name of ["language","pattern","functions","model","volume-move","volume-line"])
  vm.runInContext(fs.readFileSync("src/"+name+".js","utf8"),ctx,{filename:name});
vm.runInContext("("+function check(){
  const song = blank.replace("bars 4","bars 1\n    C4:1/1").replace("Piano","Sine");
  const place = {start:3840,stop:7680};
  const at = (list,tick) => {
    const a = list.findLast(p=>p.tick<=tick), b = list.find(p=>p.tick>tick);
    return a && b ? volumeBetween(a,b,(tick-a.tick)/(b.tick-a.tick)) : (a ?? b).value;
  };
  for (const incoming of [false,true]) {
    const changes = volumeFade([],place,5760,incoming);
    const lines = changes.map(p=>"level "+p.tick+" "+100*p.value+" "+p.curve);
    const plan = parse(song.replace("at bar 1 use part1",[
      ...lines,"at bar 1 use part1","at bar 2 use part1","at bar 3 use part1"
    ].join("\n  "))).plan;
    const list = plan.channels[0].automation;
    assert.equal(plan.notes[0].gain,.8);
    for (const t of [0,3839.99,7680,9000]) assert.equal(at(list,t),1);
    assert.equal(at(list,5760),1);
    assert.equal(at(list,incoming ? 3840 : 7679),0);
    assert(Math.abs(at(list,incoming ? 4800 : 6720)-.5)<.001);
  }
  const old = [{tick:100,value:.7,curve:1},{tick:9000,value:.4,curve:0}];
  assert.equal(volumeFade(old,place,5760,false)[2].value,.7);
  assert.throws(()=>volumeFade([...old,{tick:6000,value:.5}],place,5760,false));
  assert.throws(()=>volumeFade([{...old[0],curve:2},old[1]],place,5760,true));
  for (const [curve,expected] of [0.5,0,.5,.25,.75,(2**2.5-1)/31,.5375,.5].entries())
    assert(Math.abs(volumeBetween({value:0,curve},{value:1},.5)-expected)<1e-8);
  assert.equal(volumeBetween({value:.25,curve:7},{value:1},.5),.5);
  const shared = parse(song.replace("bars 1","bars 1\n    level 120 75 2")+"\n").tracks[0];
  assert.equal(localVolume(shared,shared.clipPoints[0],{tick:250},3840).tick,250);
  assert.equal(localVolume(shared,shared.clipPoints[0],{tick:4000},3840),undefined);
  const original = parse(song);
  const withFade = parse(placementScore(original.tracks[0],original.lines.slice(),null,
    {index:0,incoming:false,length:960}));
  const move = (score,change,copy=null) => parse(placementScore(score.tracks[0],
    change(score.lines.join("\n")).split("\n"),copy));
  const levels = score => score.plan.channels[0].automation;
  const moved = move(withFade,s=>s.replace("at bar 1","at bar 3"));
  assert.equal(at(levels(moved),3839),1);
  assert.equal(at(levels(moved),11519),0);
  assert.equal(at(levels(moved),11520),1);
  const longer = move(withFade,s=>s.replace("bars 1","bars 2"));
  assert.equal(at(levels(longer),3839),1);
  assert.equal(levels(longer)[0].tick,7680-960);
  assert.equal(at(levels(longer),7679),0);
  const shorter = move(longer,s=>s.replace("bars 2","bars 1"));
  assert.equal(shorter.lines.join("\n"),withFade.lines.join("\n"));
  for (const link of [true,false]) {
    const copied = move(withFade,s=>s.replace("at bar 1 use part1","at bar 1 use part1\n"+
      (link ? "  at bar 2 use part1" : "  clip part2 {\n    bars 1\n  }\n  at bar 2 use part2")),withFade.tracks[0].places[0]);
    assert.equal(at(levels(copied),3839),0);
    assert.equal(at(levels(copied),3840),1);
    assert.equal(at(levels(copied),7679),0);
    const shifted = move(copied,s=>s.replace("at bar 2","at bar 4"));
    assert.equal(at(levels(shifted),3839),0);
    assert.equal(at(levels(shifted),7679),1);
    assert.equal(at(levels(shifted),15359),0);
  }
  const linked = parse(song.replace("at bar 1 use part1","at bar 1 use part1\n  at bar 2 use part1"));
  const isolated = parse(placementScore(linked.tracks[0],linked.lines.slice(),null,
    {index:1,incoming:true,length:480}));
  assert.equal(at(levels(isolated),0),1);
  assert.equal(at(levels(isolated),3840),0);
  const first = move(isolated,s=>s.replace("at bar 2","at bar 3"));
  assert.equal(at(levels(first),3840),1);
  assert.equal(at(levels(first),7680),0);
  const touching = parse(placementScore(isolated.tracks[0],isolated.lines.slice(),null,
    {index:0,incoming:false,length:960}));
  assert.equal(at(levels(touching),3839),0);
  assert.equal(at(levels(touching),3840),0);
  const apart = move(touching,s=>s.replace("at bar 2","at bar 3"));
  assert.equal(at(levels(apart),3840),1);
  assert.equal(at(levels(apart),7679),1);
  assert.equal(at(levels(apart),7680),0);
  const changed = parse(withFade.lines.join("\n").replace("level 3839 0","level 3839 25"));
  assert.equal(at(levels(move(changed,s=>s.replace("at bar 1","at bar 3"))),11519),.25);
  assert.equal(at(levels(changed),3839),.25);
  const shorterFade = parse(placementScore(withFade.tracks[0],withFade.lines.slice(),null,
    {index:0,incoming:false,length:480}));
  assert.equal(levels(shorterFade)[0].tick,3360);
  const make = data=>parse(song.replace("at bar 1 use part1",
    data.map(d=>"level "+d).join("\n  ")+"\n  at bar 2 use part1"));
  const shift = score=>move(score,s=>s.replace("at bar 2","at bar 4"));
  const back = score=>move(score,s=>s.replace("at bar 4","at bar 2"));
  const compare = (a,b,lo,hi,delta=0)=>{
    for (let t=lo;t<hi;t+=7) {
      const diff=Math.abs(at(levels(a),t)-at(levels(b),t+delta));
      assert(diff<.0061,"tick "+t+" difference "+diff);
    }
  };
  for (const data of [["0 10 0","5000 73 0","12680 20 1","19200 90 0"],
    ["0 10 0","19200 190 0"],["0 10 2","19200 190 0"]]) {
    const source=make(data), moved=shift(source);
    for (const mode of ["move","copy","link"]) {
      const result=mode==="move" ? moved : move(source,s=>s.replace("at bar 2 use part1",
        "at bar 2 use part1\n  "+(mode==="link" ? "at bar 4 use part1" :
          "clip part2 {\n    bars 1\n  }\n  at bar 4 use part2")),source.tracks[0].places[0]);
      compare(source,result,3840,7680,7680);
      compare(source,result,0,mode==="move"?3840:11520);
      compare(source,result,7680,11520);
      compare(source,result,15360,20000);
      if (data.length===4) assert.equal(at(levels(result),12680),.73);
    }
    const returned=back(moved);
    compare(source,returned,3840,7680);
    assert.equal(levels(back(shift(returned))).length,levels(returned).length);
    assert.deepEqual(levels(move(source,s=>s.replace("bars 1","bars 2"))),levels(source));
  }
  const data = lanes.flatMap(name=>[0,5000,12680,19200].map((tick,i)=>
    [name,tick,(name==="cutoff" ? [20,13793,22000,800] : name==="pan" ? [-90,73,-20,90] : [10,73,20,90])[i],i===1?1:0].join(" ")));
  for (const id of ["a%20b p","a%20b q","c p"])
    [0,5000,12680,19200].forEach((t,i)=>data.push("vst_point "+id+" "+t+" "+[123,7543,2123,9999][i]));
  const multi=parse(song.replace("at bar 1 use part1",data.join("\n  ")+"\n  at bar 2 use part1"));
  const curves = score => {
    const tr=score.tracks[0];
    return [...lanes.map((_,i)=>tr.automation.filter(p=>p.lane===i)),
      ...["a b:p","a b:q","c:p"].map(k=>tr.parameters.filter(p=>p.id+":"+p.param===k).map(p=>({...p,curve:1})))];
  };
  assert.deepEqual(curves(move(multi,s=>s.replace("bars 1","bars 2"))),curves(multi));
  for (const mode of ["move","copy","link"]) {
    const result=mode==="move" ? shift(multi) : move(multi,s=>s.replace("at bar 2 use part1",
      "at bar 2 use part1\n  "+(mode==="link" ? "at bar 4 use part1" :
        "clip part2 {\n    bars 1\n  }\n  at bar 4 use part2")),multi.tracks[0].places[0]);
    const after=curves(result);
    curves(multi).forEach((list,i)=>{
      for (let t=0;t<20000;t+=7) {
        if (mode==="move" && t>=3840 && t<7680) continue;
        const source=t>=11520 && t<15360 ? t-7680 : t;
        const tolerance=i===4 ? .51 : i>=lanes.length ? 0 : .0051;
        assert(Math.abs(at(list,source)-at(after[i],t))<=tolerance,mode+" lane "+i+" tick "+t);
      }
    });
  }
  const flat=make(["4000 100 0","5000 100 1"]);
  let current=flat;
  for (let n=0;n<5;n++) {
    current=back(shift(current));
    assert.deepEqual(levels(current),levels(flat));
  }
  const duplicate=move(flat,s=>s.replace("at bar 2 use part1","at bar 2 use part1\n  at bar 4 use part1"),flat.tracks[0].places[0]);
  current=duplicate;
  for (let n=0;n<4;n++) {
    current=move(move(current,s=>s.replace("at bar 4","at bar 6")),s=>s.replace("at bar 6","at bar 4"));
    assert.deepEqual(levels(current),levels(duplicate));
  }
  assert.equal(fixedAutomation(multi.tracks[0]),"");
  assert.match(fixedAutomation({modulators:[{name:"pulse"}]}),/周期変調「pulse」/);
  const pulse=make(["0 100 1","4000 70 1","5100 100 1","6000 100 1"]);
  current=pulse;
  for (const [from,to] of [[2,4],[4,6],[6,3],[3,2]]) {
    current=move(current,s=>s.replace("at bar "+from,"at bar "+to));
    assert.equal(levels(current).length,4);
  }
  assert.deepEqual(levels(current),levels(pulse));
  const late=parse(song.replace("at bar 1 use part1","vst_point synth switch 4100 1234\n  at bar 2 use part1"));
  const lateMove=shift(late);
  assert.deepEqual(lateMove.tracks[0].parameters.map(p=>[p.tick,p.value]),[[7680,.1234],[11780,.1234]]);
  assert.deepEqual(back(lateMove).tracks[0].parameters,late.tracks[0].parameters);
  const pair=make(["0 100 1","4000 70 1","7840 30 1","15360 100 0"]);
  const two=parse(pair.lines.join("\n").replace("at bar 2 use part1","at bar 2 use part1\n  at bar 3 use part1"));
  const swap=move(two,s=>s.replace(/at bar ([23])/g,(_,n)=>"at bar "+(5-n)));
  compare(two,swap,3840,7680,3840);
  compare(two,swap,7680,11520,-3840);
  const inserted=move(two,s=>s.replace(/at bar ([23])/g,(_,n)=>"at bar "+(+n+1)));
  compare(two,inserted,3840,11520,3840);
  compare(two,inserted,0,3840);
  compare(two,inserted,15360,18000);
  const manual=parse(changed.lines.join("\n").replace(/ +\/\/ fade-out .*/g,""));
  assert.equal(at(levels(move(manual,s=>s.replace("at bar 1","at bar 3"))),11519),.25);
  assert.deepEqual(levels(move(manual,s=>s.replace("bars 1","bars 2"))),levels(manual));
  const overlap=parse(two.lines.join("\n").replace("at bar 3","at bar 2"));
  const split=shift(overlap);
  assert.equal(at(levels(split),4000),.7);
  assert.equal(at(levels(split),11680),.7);
}+")()",ctx);
if (process.argv.includes("--model-only")) return;
if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio"]});
  try {
    const page=await browser.newPage({viewport:{width:1366,height:800}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const original=await page.evaluate(()=>{
      if (!update(blank.replace("bars 4","bars 1\n    C4:1/1").replace("Piano","Sine")+"\n"+trackText("Other").replace("bars 4","bars 1"))) throw Error("song");
      return src;
    });
    const lane=page.locator("#arr .lane").first();
    const score=()=>page.evaluate(()=>src);
    const undo=()=>page.keyboard.press("ControlOrMeta+z");
    async function drag(target,dx,dy=0) {
      const box=await target.boundingBox();
      const x=box.x+box.width/2, y=box.y+box.height*.75;
      await page.mouse.move(x,y);
      await page.mouse.down();
      await page.mouse.move(x+dx,y+dy,{steps:5});
      await page.mouse.up();
    }
    const tail=()=>page.evaluate(async()=>{
      const wav=await request("wav",model.plan);
      const data=new Int16Array(wav,44);
      return data.slice(-8820).reduce((sum,x)=>sum+Math.abs(x),0);
    });
    const before=await tail();
    assert(before>0);
    const geometry=()=>page.locator("#arr .lane").evaluateAll(rows=>rows.map(row=>
      [row.offsetHeight,row.querySelector(".clip").offsetTop]));
    assert.deepEqual(await geometry(),[[40,2],[40,2]]);
    await lane.locator(".volumeToggle").click();
    assert.deepEqual(await geometry(),[[108,2],[40,2]]);
    const marks=lane.locator(".volumeScale").filter({hasText:"200%"});
    await marks.evaluate(scale=>{
      const root=document.documentElement, row=scale.parentElement;
      const theme=root.dataset.theme, active=row.classList.contains("active");
      for (const name of ["","moon","fire","indigo"]) {
        if (name) root.dataset.theme=name;
        else delete root.dataset.theme;
        for (const on of [true,false]) {
          row.classList.toggle("active",on);
          const style=getComputedStyle(scale);
          if (style.backgroundColor!==getComputedStyle(row).backgroundColor ||
              style.color===style.backgroundColor) throw Error("scale "+name);
        }
      }
      row.classList.toggle("active",active);
      if (theme) root.dataset.theme=theme;
      else delete root.dataset.theme;
    });
    assert.deepEqual(await marks.locator("span").allTextContents(),["200%","100%","0%"]);
    await lane.locator(".volumeToggle").click();
    assert.deepEqual(await geometry(),[[40,2],[40,2]]);
    assert.equal(await score(),original);
    await drag(lane.locator(".fadeOut"),-45);
    assert.match(await score(),/level 3839 0 1/);
    assert(await tail()<before*.2);
    assert.equal(await page.locator(".volumePath").count(),1);
    const faded=await score();
    await drag(lane.locator(".clip"),90);
    assert.match(await score(),/at bar 2 use/);
    assert.match(await score(),/level 7679 0 1/);
    assert.doesNotMatch(await score(),/level 3839 0 1/);
    await undo();
    assert.equal(await score(),faded);
    await undo();
    assert.equal(await score(),original);
    await page.setViewportSize({width:980,height:768});
    await page.evaluate(()=>{barWidth=24;draw();});
    for (const selector of [".fadeIn",".fadeOut",".intent"]) {
      assert(await lane.locator(selector).evaluate(el=>{
        const b=el.getBoundingClientRect();
        return document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===el;
      }),selector);
    }
    await page.evaluate(()=>{barWidth=90;draw();});
    // 鍵盤で音を入れた後につまみをつかんでも、Spaceは曲を鳴らす。同じ音がもう一つ入らない。
    {
      await page.locator("#soundPads button").first().click();
      const entered=await page.evaluate(()=>src);
      assert.notEqual(entered,original);
      await lane.locator(".fadeIn").click();
      await page.keyboard.press("Space"); await page.waitForFunction(()=>playing);
      await page.keyboard.press("Space"); await page.waitForFunction(()=>!playing);
      assert.equal(await page.evaluate(()=>src),entered);
      await undo();
      assert.equal(await score(),original);
    }
    await drag(lane.locator(".fadeIn"),35);
    assert.match(await score(),/level 0 0 0/);
    await undo();
    const line=await lane.locator(".volumeHit").boundingBox();
    await page.mouse.click(line.x+50,line.y+line.height/2);
    const dot=lane.locator("[data-point]").first();
    const box=await dot.boundingBox();
    await page.mouse.move(box.x+5,box.y+5);
    await page.mouse.down();
    await page.mouse.move(box.x+5,box.y+18);
    assert.equal(await lane.getByText("50%",{exact:true}).count(),1);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(await marks.count(),1);
    await drag(dot,10,13);
    assert.match(await score(),/level \d+ 50 0/);
    await page.keyboard.press("Delete");
    assert.equal(await score(),original);
    await undo();
    await dot.click({button:"right"});
    assert.equal(await score(),original);
    await drag(lane.locator(".clip"),90);
    assert.match(await score(),/at bar 2 use/);
    await undo();
    await page.evaluate(()=>{ $("bars").value="2"; $("bars").dispatchEvent(new Event("change")); });
    assert.match(await score(),/bars 2/);
    await undo();
    assert.equal(await score(),original);
    const collision=await page.evaluate(()=>{
      if (!update(src.replace("at bar 1 use part1","room_send 120 35 1\n  level 120 72 0\n  level 3960 25 0\n  at bar 1 use part1"))) throw Error("collision");
      return src;
    });
    await drag(lane.locator(".clip"),90);
    assert.match(await score(),/level 3960 72 0/);
    assert.match(await score(),/room_send 3960 35 1/);
    await undo();
    assert.equal(await score(),collision);
    await page.evaluate(()=>{ $("bar").value="2"; $("bar").dispatchEvent(new Event("change")); });
    assert.match(await score(),/level 3960 72 0/);
    await undo();
    assert.equal(await score(),collision);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});

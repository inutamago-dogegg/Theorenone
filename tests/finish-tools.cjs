const assert = require("node:assert/strict"), fs = require("node:fs");
const read = name => fs.readFileSync("src/" + name + ".js", "utf8");
const score = "tempo 120\nmeter 4/4\nbus 1 75 0\ntrack One {\n instrument \"Keys\"\n mix 60 -20 0 0\n aux 1 25\n fx 22000 0 55 35 0 0\n processor gain 0 0\n clip a {\n bars 4\n at 0/3840 C4:1/2\n at 1/4 D4:1/4\n }\n at bar 1 use a\n}";

async function modelOnly() {
  const code = ["clip-shape","language","pattern","functions","model","volume-line","instruments",
    "finish-tools","export-tail","export-loudness","bounce"].map(read).join("\n");
  let saved, limited = false, requests = [], midi, encoded;
  const zip = {zipSync:files=>files,strToU8:s=>Buffer.from(s)};
  const api = Function("$","request","download","notice","fflate","fetch",
    code + "\n" + read("studio").match(/function wavBytes[\s\S]*?\n}/)[0] +
    ["trackLabel","midiPlan"].map(name=>"\n"+read("app").match(RegExp("function "+name+"\\([\\s\\S]*?\\n}"))[0]).join("") +
    "\nreturn {parse,timeline,extendExport,FinishTools,exportAudio,wavBytes,job:()=>lastBounce}")(
    () => ({value:"Test"}), async (path, plan) => {
      if (path === "midi") { midi = plan; return new ArrayBuffer(8); }
      requests.push(plan);
      const wav = api.wavBytes(Math.floor(api.timeline(plan).seconds(plan.end)*44100 + 1e-6));
      const pcm = new Int16Array(wav,44);
      pcm[214] = 123;
      pcm[limited ? pcm.length-1 : 50000] = 90;
      return wav;
    }, data=>{saved=data}, ()=>{}, zip, async (path,opts)=>{
      if(path==="/asset") return {ok:true,text:async()=>"b".repeat(32)};
      encoded=opts.body;
      return {ok:true,arrayBuffer:async()=>encoded};
    });
  const f = api.FinishTools, song = api.parse(score), plan = song.plan;
  const tm = api.timeline(plan);
  assert.deepEqual(f.bounds(song,null,{style:{left:"365px",width:"180px"}},275,90),[3840,11520]);
  const varied = api.parse("meter_at 3840 6/8\nmeter_at 7170 3/4\ntempo_at 4000 612345\n"+score);
  for (const s of [song, varied]) for (const rate of [44100,48000,88200,96000]) {
    const c = f.exportClock(s,rate), timeline = api.timeline(s.plan);
    const expected = t => Math.floor(timeline.seconds(t)*rate+1e-6);
    for (let n=1;n<=c.last;n++) {
      const a=s.grid.at(n), b=Math.min(s.plan.end,s.grid.at(n+1));
      const ticks=f.bounds(s,null,{style:{left:275+a*90/s.bar+"px",width:(b-a)*90/s.bar+"px"}},275,90);
      assert.deepEqual([c.barFrame(n,false),c.barFrame(n,true)],ticks.map(expected));
      assert.equal(c.frameBar(expected(a),false),n);
      assert.equal(c.frameBar(expected(b),true),b===s.grid.at(n+1)?n:null);
      assert.equal(c.frameBar(expected(a)+1,false),null);
    }
    assert.equal(c.barFrame(c.last+1,true),null);
    assert.equal(c.barFrame(c.last,true),expected(s.plan.end));
    const clip=s.tracks[0].places[0];
    assert.deepEqual(f.bounds(s,clip,null,275,90).map(c.frame),[clip.start,clip.stop].map(expected));
  }
  const both = api.parse(score.replace("60 -20 0 0","60 -20 1 1"));
  for (const key of ["mute","solo"]) {
    const lines=both.lines.slice();
    f.clear(lines,both.tracks,key);
    const [track]=api.parse(lines.join("\n")).tracks;
    assert.equal(track[key],0);
    assert.equal(track[key==="mute"?"solo":"mute"],1);
  }
  assert.equal(f.move(80,10,164,0,150,true),81);
  assert.equal(f.move(80,10,164,0,150,false),90);
  for (const bus of ["75 0","200 0","100 1"]) {
    const text=score.replace("75 0",bus);
    const parsed=api.parse(text);
    for (const amount of [0,1,51,100])
      assert.deepEqual(f.preview(parsed,0,1,amount),api.parse(text.replace("aux 1 25","aux 1 "+amount)).plan);
  }
  for (const key of ["gain","pan"])
    assert.deepEqual(f.preview(song,0,key,41),api.parse(score.replace("60 -20",key==="gain"?"41 -20":"60 41")).plan);
  const held = {...plan, controls:[[0,0,0,64,127],[1440,0,0,64,0]],
    notes:[{...plan.notes[0],len:120},plan.notes[1]],
    regions:[{start:0,length:44100,offset:12,reverse:true},{start:960,length:50,offset:0}],
    channels:[{track:0,automation:[{tick:0,lane:0,value:0,curve:0},{tick:1920,lane:0,value:1,curve:0}]}]};
  const cut = api.extendExport(await f.cut(held,tm,22050,44100),tm);
  assert.deepEqual(cut.notes.map(n=>n.len),[960]);
  assert.deepEqual(cut.regions,[{start:0,length:22050,offset:22062,reverse:true}]);
  assert.equal(cut.channels[0].automation.at(-1).value,.5);
  assert.equal(cut.controls.length,1);
  const warped={...held.regions[0],stretch:150,fade_out:4410,shift:2,clip_gain:90,track:0,gain:.7,pan:.2};
  const baked=await f.cut({...held,regions:[warped]},tm,22050,44100);
  assert.equal(requests.at(-1).regions[0].stretch,150);
  assert.equal(baked.regions[0].length,22050);
  assert.equal(baked.regions[0].clip_gain,90);
  assert.equal(baked.regions[0].gain,.7);
  assert.equal(baked.regions[0].pan,.2);
  assert.equal(baked.regions[0].reverse,undefined);
  const curved=[{tick:0,lane:0,value:0,curve:3},{tick:1920,lane:0,value:1}];
  const segment=await f.cut({...plan,channels:[{automation:curved}]},tm,22050,44100);
  assert.equal(segment.channels[0].automation.find(p=>p.tick===480).value,.0625);
  assert.equal(curved[0].curve,3);
  await dragChecks(song,api.parse);
  let seed=160;
  function random(n) { seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed%n; }
  for(let i=0;i<1000;i++) {
    const rate=[44100,48000,88200,96000][i%4], end=1+random(15000);
    const source={...plan,tempos:[{tick:480,us:200000+random(1750000)}],
      notes:[{start:end,len:10},{start:end-1,len:99},{start:random(end),len:random(10000)+1}]};
    const time=api.timeline(source), frame=Math.floor(time.seconds(end)*rate+1e-6);
    const result=await f.cut(source,time,frame,rate);
    assert.equal(result.end,end);
    assert.deepEqual(result.notes,source.notes.slice(1).map(n=>({...n,len:Math.min(n.len,end-n.start)})));
    assert.equal(source.notes[1].len,99);
    const x=f.move(random(151),random(800)-400,15+random(300),0,150,i%2);
    assert.ok(x>=0 && x<=150);
  }
  async function run(options) {
    requests=[]; saved=null; midi=null;
    api.exportAudio(song,{from:107,to:22050,...options});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(api.job().state,"done",api.job().error);
    return saved;
  }
  const exact=api.wavBytes(22050-107);
  new Int16Array(exact,44)[0]=123;
  assert.deepEqual(Buffer.from(await run({tail:false})),Buffer.from(exact));
  assert.deepEqual(requests[0].notes,plan.notes);
  const wav=await run({tail:true});
  assert.ok(wav.length>exact.byteLength);
  assert.deepEqual(requests[0].notes.map(n=>n.len),[960]);
  await run({tail:true,formats:["mp3"]});
  assert.deepEqual(Buffer.from(encoded),Buffer.from(wav));
  const game=await run({tail:true,game:true,master:true,intro:true});
  const loop=JSON.parse(game["loop.json"]);
  assert.deepEqual(midi.track_names,["One"]);
  assert.equal(loop.layers[0].track,"One");
  assert.equal(loop.end,22050-107);
  assert.equal(loop.tailFrames,(game[loop.mix].length-44)/4-loop.end);
  assert.equal(game[loop.mix].length,game[loop.layers[0].file].length);
  assert.equal(game[loop.intro.mix].length,44+107*4);
  assert.equal(game[loop.master].length,44+8*44100*4);
  limited=true;
  await run({tail:true});
  assert.equal(api.job().tailLimited,true);
  assert.equal(plan.notes.length,2);
  console.log("finish-tools model OK");
}

async function dragChecks(song,parse) {
  const events={}, sounds=[], edits=[];
  const env={model:song,showA:false,original:null,playing:true,alternate:null,listeningRange:null,
    window:{addEventListener(k,v){events[k]=v},removeEventListener(k){delete events[k]}},
    paintFader(){},volumeDb:String,liveEffects:{prepare:async s=>s,audition:s=>sounds.push(s),adopt(){}},
    update(s,record,keep){assert.ok(record && keep);edits.push(parse(s));return true}};
  const f=Function("env","with(env){"+read("model")+"\n"+read("finish-tools")+"\nreturn FinishTools}")(env);
  for(const reason of ["Escape","blur","lost","song","save"]) {
    env.model=song;
    const slider={min:0,max:100,isConnected:true,matches:()=>false,focus(){},setPointerCapture(){},
      hasPointerCapture:()=>false,getBoundingClientRect:()=>({width:114,left:0})};
    f.bind(slider,{},0,1);
    const e={pointerId:3,clientX:32,preventDefault(){},stopImmediatePropagation(){}};
    slider.onpointerdown(e);
    slider.onpointermove({...e,clientX:52});
    await Promise.resolve();
    assert.equal(sounds.at(-1).channels[0].aux[0].amount,45);
    const preview=sounds.at(-1);
    assert.equal(edits.length,0);
    if(reason==="Escape") events.keydown({...e,key:reason});
    if(reason==="blur") events.blur();
    if(reason==="lost") slider.onlostpointercapture(e);
    if(reason==="song") env.model=parse(score);
    slider.onpointerup?.(e);
    assert.equal(sounds.at(-1),null);
    assert.deepEqual(Object.keys(events),[]);
    if(reason==="save") {
      assert.equal(edits.length,1);
      assert.deepEqual(preview,edits[0].plan);
    } else assert.equal(+slider.value,25);
  }
}

async function screen() {
  if(require("./app.cjs").standalone(module)) return;
  const browser=await require("playwright").chromium.launch({channel:"msedge"});
  try {
    const page=await browser.newPage({viewport:{width:980,height:800}});
    await page.goto(require("./app.cjs").url);
    await page.evaluate(()=>{update(blank);select(0,0)});
    await page.evaluate(()=>{update(blank.replace('"Piano"','"Drums"'));select(0,0)});
    assert.equal(await page.locator(".key").first().innerText(),"ライド");
    await page.evaluate(()=>{update(blank);select(0,0)});
    await page.evaluate(text=>{update(text);select(0,0)},score);
    await page.dblclick("#gain");
    assert.equal(await page.inputValue("#gainValue"),"−1.9");
    // dBで打てて、曲には前と同じ%で残る。読めない値では変えない。
    for (const [text,gain] of [["-6",50],["0",100],["-∞",0],["とても大きく",0]]) {
      await page.fill("#gainValue",text);
      await page.press("#gainValue","Enter");
      assert.equal(await page.evaluate(()=>tr.gain),gain,text);
    }
    await page.dblclick("#gain");
    await page.dblclick("#pan");
    assert.equal(await page.inputValue("#panValue"),"0");
    const drag=async (locator,cancel=false)=>{
      await locator.scrollIntoViewIfNeeded();
      const rect=await locator.boundingBox();
      await page.mouse.move(rect.x+20,rect.y+rect.height/2);
      await page.keyboard.down("Shift");
      await page.mouse.down();
      await page.mouse.move(rect.x+50,rect.y+rect.height/2,{steps:5});
      if(cancel) await page.keyboard.press("Escape");
      await page.mouse.up();
      await page.keyboard.up("Shift");
    };
    await drag(page.locator("#gain"));
    assert.ok(await page.evaluate(()=>tr.gain>80 && tr.gain<90));
    await page.click('[data-view="Mix"]');
    const strip=page.locator("#rack .strip").first();
    assert.ok(await strip.evaluate(el=>el.scrollWidth<=el.clientWidth+1 &&
      [...el.querySelectorAll("output")].every(s=>s.getBoundingClientRect().right<=el.getBoundingClientRect().right)));
    assert.equal(await strip.locator("input").count(),3);
    await strip.locator("input").first().dblclick();
    assert.equal(await page.evaluate(()=>tr.gain),80);
    // ミキサーのつまみは縦に引く。目盛りの0の高さが、元の音量(100%)になる。
    const fader=strip.locator(".stripFader input"), rail=await fader.boundingBox();
    const zero=await strip.locator(".volumeScaleMarks i").nth(1).boundingBox();
    await page.mouse.move(rail.x+rail.width/2,rail.y+rail.height*.6);
    await page.mouse.down();
    await page.mouse.move(rail.x+rail.width/2,zero.y+zero.height/2,{steps:4});
    await page.mouse.up();
    assert.ok(await page.evaluate(()=>Math.abs(tr.gain-100)<=2),await page.evaluate(()=>tr.gain));
    await strip.locator("input").first().dblclick();
    // 外部の効果はWindowsだけで鳴るので、鳴らしながら動かす確認は外して行う。
    const setScore=text=>page.evaluate(text=>{update(text);select(0,0);workspace("Mix")},text);
    const plain=score.replace(" processor gain 0 0\n","");
    await setScore(plain);
    await page.click("#play");
    await page.waitForFunction(()=>playing && anchor!=null);
    const send=strip.locator("input").nth(2);
    await drag(send,true);
    assert.equal(await page.evaluate(()=>tr.aux[0].amount),25);
    await drag(send);
    assert.ok(await page.evaluate(()=>playing && tr.aux[0].amount>25));
    await page.evaluate(()=>{stop();$("undo").click();mix(tr,{solo:1,mute:1})});
    assert.equal(await page.evaluate(()=>tr.aux[0].amount),25);
    await setScore(score);
    await page.evaluate(()=>mix(tr,{solo:1,mute:1}));
    await page.getByText("ソロを全部外す",{exact:true}).click();
    assert.deepEqual(await page.evaluate(()=>[tr.solo,tr.mute]),[0,1]);
    await page.getByText("ミュートを全部外す",{exact:true}).click();
    assert.equal(await page.locator("#songVolume button").count(),1);
    await page.click('[data-view="Arrange"]');
    await require("./menu.cjs").press(page,"effectsTab");
    await page.click("#removeFx");
    assert.ok(await page.evaluate(()=>!tr.fx && tr.inserts.length===1));
    await page.evaluate(()=>{liveEffects.close();$("undo").click()});
    await require("./menu.cjs").press(page,"appearance");
    await page.click("#deviceSettings");
    for (const id of ["speaker","scanKeyboard","keyboardInput"]) assert.ok(await page.isVisible("#"+id));
    await page.evaluate(()=>workspace("Arrange"));
    // ログのボタンは、困り事が残っている時だけ出る。いつでも検索から開ける。
    await page.evaluate(()=>msg("音を鳴らせません","Error"));
    await page.click("#console");
    assert.ok(await page.isVisible("#filterLog"));
    assert.equal(await page.isVisible("#speaker"),false);
    await page.click("#showDevices");
    assert.ok(await page.isVisible("#speaker"));
    await page.evaluate(()=>workspace("Arrange"));
    await page.evaluate(()=>{$("open").addEventListener("click",e=>{
      e.stopImmediatePropagation();document.body.dataset.opened="yes";
    },{capture:true,once:true})});
    await page.keyboard.press("ControlOrMeta+o");
    assert.equal(await page.getAttribute("body","data-opened"),"yes");
    await setScore(plain);
    await page.evaluate(()=>workspace("Arrange"));
    const ruler=await page.locator("#arr .ruler").first().boundingBox();
    const [left,width]=await page.evaluate(()=>[trackWidth,barWidth]);
    await page.mouse.move(ruler.x+left+5,ruler.y+10);
    await page.mouse.down();
    await page.mouse.move(ruler.x+left+width*.8,ruler.y+10,{steps:5});
    await page.mouse.up();
    await require("./menu.cjs").press(page,"render");
    assert.equal(await page.inputValue("#toFrame"),"88200");
    await page.selectOption("#exportWhere",{label:"小節で指定"});await page.click("#frameOptions summary");
    await page.fill("#toFrame","22050");
    const save=async tail=>{
      await page.setChecked("#tail",tail);
      const [d]=await Promise.all([page.waitForEvent("download"),page.click("#bounce")]);
      return fs.readFileSync(await d.path());
    };
    assert.equal((await save(false)).length,44+22050*4);
    const wet=await save(true);
    assert.ok(wet.length>44+22050*4);
    await page.evaluate(text=>{workspace("Arrange");update(text);renderPanel()},plain.replace(" at 1/4 D4:1/4\n",""));
    await page.selectOption("#exportWhere",{label:"小節で指定"});await page.click("#frameOptions summary");
    await page.fill("#toFrame","22050");
    assert.deepEqual(await save(true),wet);
  } finally { await browser.close(); }
}
(async()=>{ await modelOnly(); if(!process.argv.includes("--model-only")) await screen(); })().catch(e=>{console.error(e);process.exitCode=1;});

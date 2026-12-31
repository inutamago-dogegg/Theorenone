// 頭にある物を弾いて形にする時に、弾いた物が別の所へ入らず、直したい所だけが変わること。
if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path"), os=require("node:os");
function tone(seconds) {
  const n=44100*seconds, b=Buffer.alloc(44+n*2);
  b.write("RIFF",0);b.writeUInt32LE(36+n*2,4);b.write("WAVEfmt ",8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);
  b.writeUInt32LE(44100,24);b.writeUInt32LE(88200,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write("data",36);b.writeUInt32LE(n*2,40);
  for (let i=0;i<n;i++) b.writeInt16LE(Math.round(6000*Math.sin(i*2*Math.PI*220/44100)*Math.exp(-(i%22050)/6000)),44+i*2);
  const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),"phrase-")),"tone.wav");
  fs.writeFileSync(file,b);
  return file;
}
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio","--autoplay-policy=no-user-gesture-required"]});
  try {
    const p=await browser.newPage({viewport:{width:1366,height:768}});
    p.setDefaultTimeout(8000);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    await p.goto(require("./app.cjs").url);
    const notes=(t=0)=>p.evaluate(t=>model.tracks[t].places[0].clip.notes.map(n=>[n.start,n.pitch]).sort((a,b)=>a[0]-b[0]),t);
    const tap=async(key,ms=80)=>{ await p.keyboard.down(key);await p.waitForTimeout(ms);await p.keyboard.up(key); };
    const load=text=>p.evaluate(text=>{ if(!update(text)) throw Error(text); select(0,0); seek(0); },text);
    const reach=at=>p.waitForFunction(at=>playing && anchor!=null && ctx.currentTime>anchor && playbackBus.position(ctx.currentTime)>=at,at);
    const short="tempo 240\nmeter 4/4\ntrack One {\n  instrument \"Piano\"\n  clip a {\n    bars 1\n  }\n  at bar 1 use a\n}\n";

    // 曲の終わりを越えて弾いても、続きの小節に入る。弾くのをやめたら止まる。
    // 遅い機械でも、最初の音が曲の終わりより前に入るだけの間を取る。
    await load(short.replace("tempo 240","tempo 120"));
    await p.keyboard.press("Space");
    await reach(1200);
    await tap("a");
    await reach(5000);
    await tap("d");
    let got=await notes();
    assert.equal(got.length,2);
    assert(got[0][0]<3840 && got[1][0]>=3840,JSON.stringify(got));
    await p.waitForFunction(()=>!playing);

    // 弾きながら強さを変えられる。CtrlやShiftと一緒ならほかの操作。
    await load(short);
    await tap("a");await tap("c");await tap("d");await tap("v");await tap("g");
    const force=await p.evaluate(()=>c.notes.map(n=>n.vel));
    assert(force[1]<force[0] && force[2]===force[0],JSON.stringify(force));

    // 弾かずに聴くだけなら、曲の終わりで止まる。
    await load(short.replace("bars 1\n","bars 1\n    at 0/3840 C4:960/3840\n"));
    await p.keyboard.press("Space");
    await reach(100);
    await p.waitForFunction(()=>!playing,null,{timeout:2500});
    assert.equal(await p.evaluate(()=>c.bars),1);

    // 選んだ小節だけ、選んだパートだけを弾き直す。一度で元に戻る。
    const line=n=>"    at "+n*3840+"/3840 C4:960/3840\n    at "+(n*3840+1920)+"/3840 E4:960/3840\n";
    const four=name=>"track "+name+" {\n  instrument \"Piano\"\n  clip a {\n    bars 4\n"+[0,1,2,3].map(line).join("")+"  }\n  at bar 1 use a\n}\n";
    await load("tempo 240\nmeter 4/4\n"+four("One")+four("Two"));
    const before=await p.evaluate(()=>src), other=await notes(1);
    await p.evaluate(()=>repeatSelection.choose(2,4));
    await p.click("#retakeBars");
    await p.waitForFunction(()=>playing && anchor!=null);
    assert.equal(await p.evaluate(()=>src),before,"弾き始めるまで前の音は残る");
    await reach(3840+900);
    await tap("g");
    await reach(7680+900);
    await tap("h");
    await p.waitForFunction(()=>!playing);
    got=await notes();
    assert.deepEqual(got.filter(n=>n[0]<3840 || n[0]>=11520),[[0,60],[1920,64],[11520,60],[13440,64]]);
    assert.deepEqual(got.filter(n=>n[0]>=3840 && n[0]<11520).map(n=>n[1]),[67,69]);
    assert.deepEqual(await notes(1),other);
    assert.deepEqual(await p.evaluate(()=>[...repeatSelection.range()]),[2,4]);
    await p.keyboard.press("ControlOrMeta+z");
    assert.equal(await p.evaluate(()=>src),before);
    // 弾く前にEscで止めると、前の音も選んだ小節もそのまま。
    await p.evaluate(()=>repeatSelection.choose(2,4));
    await p.click("#retakeBars");
    await p.waitForFunction(()=>playing && anchor!=null);
    await p.keyboard.press("Escape");
    await p.waitForFunction(()=>!playing);
    assert.equal(await p.evaluate(()=>src),before);
    assert.deepEqual(await p.evaluate(()=>[...repeatSelection.range()]),[2,4]);
    assert.equal(await p.locator("body.retaking").count(),0);
    // 前の小節から鳴り、そこで弾いた音は入らず、前の音も変わらない。
    await p.evaluate(()=>repeatSelection.choose(3,4));
    await p.click("#retakeBars");
    await reach(3840+400);
    assert(await p.evaluate(()=>tick<7680),"前の小節から始まる");
    await tap("g");
    assert.equal(await p.evaluate(()=>src),before);
    await reach(7680+900);
    await tap("h");
    await p.waitForFunction(()=>!playing);
    assert.deepEqual((await notes()).filter(n=>n[0]<7680),[[0,60],[1920,64],[3840,60],[5760,64]]);
    assert.deepEqual((await notes()).filter(n=>n[0]>=7680 && n[0]<11520).map(n=>n[1]),[69]);
    assert.equal(await p.evaluate(()=>tick),7680);
    await p.keyboard.press("ControlOrMeta+z");
    assert.equal(await p.evaluate(()=>src),before);

    // いくつものクリップに分かれ、終わりが空いた小節も、選んだ終わりまで通して弾き直せる。
    // 弾き始めるまで前の音は残り、終わりを越えて弾いた音は頭へ重ならない。一度で元に戻る。
    const parted=(name,at)=>"track "+name+" {\n  instrument \"Piano\"\n"+at.map((_,i)=>"  clip c"+i+" {\n    bars 1\n    at 0/3840 C4:960/3840\n  }\n").join("")+
      at.map((n,i)=>"  at bar "+n+" use c"+i+"\n").join("")+"}\n";
    for (const at of [[1,2,3],[1,3,4],[1,2,3,4,5]]) {
      await load("tempo 240\nmeter 4/4\n"+parted("One",at)+four("Two").replace("a {","b {").replace("use a","use b"));
      const song=await p.evaluate(()=>src);
      const played=()=>p.evaluate(()=>model.plan.notes.filter(n=>n.track===0).map(n=>[Math.floor(n.start/3840)+1,n.pitch]).sort((a,b)=>a[0]-b[0] || a[1]-b[1]));
      await p.evaluate(()=>repeatSelection.choose(2,5));
      await p.click("#retakeBars");
      await p.waitForFunction(()=>playing && anchor!=null);
      assert.equal(await p.evaluate(()=>src),song,"弾き始めるまで前の音は残る");
      for (const [i,key] of ["g","h","j"].entries()) { await reach((i+1)*3840+900); await tap(key); }
      await p.waitForFunction(()=>!playing);
      await tap("k");
      await tap("a");
      assert.deepEqual(await played(),[[1,60],[2,67],[3,69],[4,71],...(at.includes(5) ? [[5,60]] : [])]);
      assert.deepEqual(await p.evaluate(()=>[...repeatSelection.range()]),[2,5]);
      await p.keyboard.press("ControlOrMeta+z");
      assert.equal(await p.evaluate(()=>src),song);
    }

    // 直した音を、1小節前から曲の中で聴く。もう一度押すと同じ所へ戻る。
    await p.evaluate(()=>repeatSelection.clear());
    await p.evaluate(()=>{ $("roll").scrollLeft=2*model.bar/960*zoom; });
    await p.locator("#noteLayer .note").nth(await p.evaluate(()=>gridNotes.findIndex(n=>n.start===7680))).click({position:{x:8,y:4}});
    for (let i=0;i<2;i++) {
      await p.keyboard.press("Shift+Space");
      await p.waitForFunction(()=>playing && anchor!=null);
      assert.equal(await p.evaluate(()=>origin),3840);
      await reach(3840+300);
    }
    await p.keyboard.press("Space");
    assert.equal(await p.evaluate(()=>playing),false);
    await p.click("#hearLead");
    await p.waitForFunction(()=>playing && anchor!=null && origin===3840);
    await p.keyboard.press("Space");
    assert.equal(await p.evaluate(()=>playing),false,"押したボタンの上でも、Spaceは止める");

    // 選ばずにそろえた後や、まとめて選んだ後に一つを押すと、その音だけが選ばれる。
    await load(short.replace("bars 1\n","bars 1\n    at 100/3840 C4:480/3840\n    at 1000/3840 E4:480/3840\n    at 2000/3840 G4:480/3840\n"));
    await p.keyboard.press("q");
    assert.deepEqual((await notes()).map(n=>n[0]),[0,960,1920]);
    assert.equal(await p.evaluate(()=>selectedNotes().length),0);
    await p.keyboard.press("ControlOrMeta+a");
    const mid=()=>p.evaluate(()=>gridNotes.findIndex(n=>n.pitch===64));
    await p.locator("#noteLayer .note").nth(await mid()).click({position:{x:8,y:4}});
    await p.keyboard.press("ArrowUp");
    assert.deepEqual((await notes()).map(n=>n[1]),[60,65,67]);
    // 弾いた半端な長さの音の端を引くと、グリッドの線で終わる。端を押しただけなら長さは変わらない。
    await load(short.replace("bars 1\n","bars 1\n    at 960/3840 E4:691/3840\n"));
    const end=await p.locator("#noteLayer .note").first().boundingBox();
    const stretch=async dx=>{
      await p.mouse.move(end.x+end.width-2,end.y+5);await p.mouse.down();
      await p.mouse.move(end.x+end.width-2+dx,end.y+5,{steps:3});await p.mouse.up();
      return p.evaluate(()=>gridNotes[0].len);
    };
    assert.equal(await stretch(0),691);
    const longer=await stretch(30);
    assert(longer>691 && longer%240===0,String(longer));

    // 参考曲に合わせて弾いた音は、置くまで曲に入らない。置くと、弾いた間隔のまま再生位置へ入る。
    await load("tempo 120\nmeter 4/4\n"+four("One"));
    const kept=await p.evaluate(()=>src);
    await p.setInputFiles("#refFile",tone(6));
    await p.waitForFunction(()=>!$("listen").disabled && $("refEnd").value>5);
    await p.evaluate(()=>{ $("refTempo").value="120";$("refTempo").dispatchEvent(new Event("change",{bubbles:true})); });
    await p.click("#listen");
    await p.waitForFunction(()=>$("waveform").heardReference(performance.now())?.seconds>.4);
    const times=[];
    for (const key of ["a","d","g"]) {
      times.push(await p.evaluate(()=>$("waveform").heardReference(performance.now()).seconds));
      await tap(key,100);
      await p.waitForTimeout(250);
    }
    assert.equal(await p.evaluate(()=>src),kept);
    assert.equal(await p.locator(".inputSwitch.on").count(),0);
    await p.click("#stopRef");
    await p.evaluate(()=>seek(2*model.bar));
    await p.click("#placePlayed");
    const placed=(await p.evaluate(()=>selectedNotes().map(n=>[n.start+(n.played??0),n.pitch]))).sort((a,b)=>a[0]-b[0]);
    assert.deepEqual(placed.map(n=>n[1]),[60,64,67]);
    placed.forEach((n,i)=>assert(Math.abs(n[0]-7680-times[i]*1920)<90,JSON.stringify([placed,times])));
    assert(await p.isHidden("#placePlayed"));
    await p.keyboard.press("ControlOrMeta+z");
    assert.equal(await p.evaluate(()=>src),kept);

    // 何も入っていない曲へ置くと、弾いた時の速さで鳴る。曲の終わりへ置いても、一度で元に戻る。速さを決めた曲は変えない。
    for (const [tempo,want] of [[120,90],[100,100]]) {
      const empty=short.replace("tempo 240","tempo "+tempo).trim();
      await load(empty);
      const was=await p.evaluate(()=>src);
      await p.evaluate(()=>{ $("refTempo").value="90";$("refTempo").oninput(); });
      await p.click("#listen");
      await p.waitForFunction(()=>$("waveform").heardReference(performance.now())?.seconds>.2);
      await tap("a",100);
      await p.click("#stopRef");
      await p.evaluate(()=>seek(model.bar));
      await p.click("#placePlayed");
      assert.deepEqual(await p.evaluate(()=>[model.plan.bpm,model.plan.notes.length,Math.floor(model.plan.notes[0].start/model.bar)]),[want,1,1]);
      await p.keyboard.press("ControlOrMeta+z");
      assert.equal(await p.evaluate(()=>src),was);
    }

    // 頭に無音のある参考曲でも、小節の頭で弾いた音は小節の頭へ入る。その前から弾き始めれば、その音も残る。
    for (const [wait,want] of [[.73,[0]],[.22,[2.94,4]]]) {
      await load(short.replace("tempo 240","tempo 100").replace("bars 1","bars 2").trim());
      await p.evaluate(()=>{ for (const [id,value] of [["refTempo",120],["beatOffset",.25],["refBeats",4],["refAccent",1]]) { $(id).value=value;$(id).oninput(); } });
      await p.click("#listen");
      const beats=[];
      for (const at of want.length>1 ? [wait,.75] : [wait]) {
        await p.waitForFunction(at=>$("waveform").heardReference(performance.now())?.seconds>=at,at);
        beats.push(await p.evaluate(()=>($("waveform").heardReference(performance.now()).seconds-.75)*2+0));
        await tap("a",60);
      }
      await p.click("#stopRef");
      await p.evaluate(()=>seek(0));
      await p.click("#placePlayed");
      const got=await p.evaluate(()=>model.plan.notes.map(n=>(n.start+(n.played??0))/960).sort((a,b)=>a-b));
      assert.equal(got.length,want.length);
      got.forEach((n,i)=>assert(Math.abs(n-beats[i]-(want.length>1 ? 4 : 0))<.2,JSON.stringify([got,beats])));
    }

    // 「＋ トラック」の直後のEnterで、もう一つ増えない。
    await p.click("#newtrack");
    await p.keyboard.press("Enter");
    assert.equal(await p.evaluate(()=>model.tracks.length),2);
    assert.deepEqual(errors,[]);
    console.log("play phrase OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1)});

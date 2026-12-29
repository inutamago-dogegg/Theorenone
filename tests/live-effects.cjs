const assert = require("node:assert/strict");
if (process.argv.includes("--audio-model")) {
  const vm = require("node:vm"), fs = require("node:fs");
  const context = vm.createContext({ window: { addEventListener() {} }, ti: 0,
    TextDecoder, preOutputMeters: new WeakMap(), model: {},
    generation: 1, playing: true, alternate: null, listeningRange: null,
    nodes: [], playbackBus: {}, clearTimeout() { context.run = null; },
    setTimeout(fn, delay) { context.delay = delay; context.run = fn; return 1; },
    $: () => ({ dataset: {}, setAttribute() {} }),
    ctx: { currentTime: 4, createGain() { return {
      gain: {setValueAtTime() {}, linearRampToValueAtTime() {}}, connect() {} }; },
      createBufferSource() { return { connect(gain) { return gain; },
        stop(at) { this.end = at; },
        start(at, offset) { this.startTime = [at, offset]; } }; } },
    soundPreview: { cancel() {}, follow() {}, failed() {} }, prepareInstruments: x => x, safeAudioPlan: x => x, msg: assert.fail,
  });
  vm.runInContext(fs.readFileSync(require.resolve("../src/song-volume.js"), "utf8"), context);
  vm.runInContext(fs.readFileSync(require.resolve("../src/live-effects.js"), "utf8") +
    "\nthis.fx = liveEffects;", context);
  const pending = [];
  context.request = (path, input) => new Promise(resolve => {
    assert.equal(path, "audio/0/3840/levels");
    pending.push(() => {
      const bytes = Buffer.from(JSON.stringify([[0, [[0, input.channels[0].send]], [input.song_volume ?? 100, 0]]]));
      const packet = new ArrayBuffer(4 + bytes.length);
      new DataView(packet).setUint32(0, bytes.length, true);
      new Uint8Array(packet, 4).set(bytes);
      resolve(packet);
    });
  });
  context.ctx.decodeAudioData = async () => ({duration:2});
  const {fx, ctx, nodes} = context;
  for (const [kind, values, zero] of [
    ["fx", [1531,21,37,65,1,1], [22000,0,0,0,0,0]],
    ["tone", [1,2,3,-15,4,12,150,2], [0,0,0,-18,1,10,120,0]],
  ]) {
    const original = Object.freeze(values);
    for (const [index,value] of zero.entries()) {
      const expected = original.map((v,i)=>i===index ? value : v);
      assert.equal(fx.effectLine(kind, original, index, value), [kind,...expected].join(" "));
      assert.equal(fx.effectLine(kind, zero, index, value), "");
    }
  }
  const pass = context.model.plan = {notes:[], zones:[], channels:[{track:0,send:80}, {track:1,drive:22}], inserts:[[1],[2]]};
  const old = ctx.createBufferSource();
  old.meterData = {when:3, start:3.5};
  old.stop = at => old.end = at;
  nodes.push(old);
  fx.attach(old, pass, pass, 0, 3840, {tick:x=>x, seconds:x=>x});
  fx.compare(true);
  assert.equal(fx.plan(pass).channels.find(c=>c.track===0).send,0);
  assert.equal(fx.plan(pass).channels.find(c=>c.track===1).drive,22);
  assert.equal(pass.channels[0].send,80);
  (async () => {
    const begin = async () => {
      const done = context.run();
      await Promise.resolve();
      assert.equal(pending.length, 1);
      return {done};
    };
    const first = await begin();
    pending.shift()();
    await first.done;
    assert.equal(nodes.length,1);
    const [at,offset] = nodes[0].startTime;
    assert.equal(offset, at-3);
    assert.equal(old.end,at+.01);
    fx.compare(false);
    assert.equal(fx.plan(pass), pass);
    const current = nodes[0];
    const wet = await begin();
    vm.runInContext("draggingVolume = 42; liveEffects.changed()", context);
    await context.run(); // Still busy. No second writer.
    assert.equal(pending.length, 1);
    pending.shift()();
    await wet.done;
    assert.notEqual(nodes[0], current);
    assert.equal(nodes[0].effect.sound, pass);
    assert.equal(context.delay, 0);
    const volume = await begin();
    fx.compare(true);
    vm.runInContext("draggingVolume = 17; liveEffects.changed()", context);
    pending.shift()();
    await volume.done;
    assert.equal(nodes[0].effect.sound.song_volume, 42);
    const intermediate = nodes[0];
    ctx.currentTime = 4.1;
    const latest = await begin();
    pending.shift()();
    await latest.done;
    assert.equal(nodes.length, 1);
    assert.equal(nodes[0].meterData.master[0][2][0], 17);
    assert.equal(nodes[0].meterData.peaks[0][1][0][1], 0);
    assert.equal(nodes[0].startTime[1], nodes[0].startTime[0]-3);
    assert.equal(intermediate.end, nodes[0].startTime[0]+.01);
    fx.compare(false);
    assert.equal(fx.plan(pass).song_volume, 17);
    assert.equal(fx.plan(pass).channels[0].send, 80);
    // Drive the actual send control while a volume render is waiting.
    const controls = new Map();
    function element() {
      return {dataset:{}, setAttribute(){}, append(){}, nextElementSibling:{},
        checkValidity:()=>true, firstChild:{append(){}}, lastChild:{append(){},lastChild:{append(){}}}};
    }
    context.$ = id => {
      if (!controls.has(id)) controls.set(id, element());
      return controls.get(id);
    };
    Object.assign(context, {
      document:{createElement:element}, tr:{end:0}, paintFader(){}, click(){}, showA:false,
      parse:text=>({...context.model,plan:{...pass,channels:[{track:0,send:+text.trim().split(" ")[3]}]}}),
    });
    context.model.lines = [];
    const send = context.$("send");
    send.type = "range";
    fx.bind();
    const beforeDrag = await begin();
    send.value = "61";
    send.oninput();
    vm.runInContext("draggingVolume = 35; liveEffects.changed()", context);
    send.value = "73";
    send.oninput();
    pending.shift()();
    await beforeDrag.done;
    assert.equal(nodes[0].end, undefined);
    ctx.currentTime = 4.2;
    for (const value of [74, 79, 82, 87]) {
      const previous = nodes[0], expected = +send.value;
      const step = await begin();
      send.value = String(value);
      send.oninput();
      ctx.currentTime += .06;
      pending.shift()();
      await step.done;
      assert.equal(nodes.length, 1);
      assert.notEqual(nodes[0], previous);
      assert.equal(nodes[0].effect.sound.channels[0].send, expected);
      assert.equal(previous.end, nodes[0].startTime[0]+.01);
      assert.equal(context.delay, 0);
    }
    const drag = await begin();
    pending.shift()();
    await drag.done;
    assert.equal(nodes.length, 1);
    assert.equal(nodes[0].meterData.master[0][2][0], 35);
    assert.equal(nodes[0].meterData.peaks[0][1][0][1], 87);
    send.value = "93";
    send.oninput();
    const cancelled = await begin();
    send.onpointercancel();
    pending.shift()();
    await cancelled.done;
    const restored = await begin();
    pending.shift()();
    await restored.done;
    assert.equal(nodes[0].effect.sound.channels[0].send, 80);
    vm.runInContext("draggingVolume = 17; liveEffects.changed()", context);
    // A pending loop head belongs to the transport while it is rebuilding.
    const head = nodes[0];
    head.loopPlan = pass;
    head.meterData.when = head.meterData.start = 5;
    const inFlight = await begin();
    head.rebuilding = true;
    context.model.plan = {...pass, notes:[{start:0,len:240}]};
    pending.shift()();
    await inFlight.done;
    assert.equal(nodes[0], head);
    assert.equal(head.end, undefined);
    const nextPass = context.model.plan;
    const sound = fx.plan(nextPass);
    assert.equal(sound.notes.length, 1);
    assert.equal(sound.song_volume, 17);
    assert.equal(sound.channels[0].send, 80);
    // With output FX the two sets of peaks come from different packets.
    context.preOutputMeters.set(sound, {...pass, channels:[{send:33}]});
    const packet = context.renderEffectChunk(sound, 0, 3840, {tick:x=>x,seconds:x=>x}, sound);
    assert.equal(pending.length, 2);
    pending.pop()();
    pending.pop()();
    const {master, peaks} = await packet;
    assert.equal(master[0][2][0], 17);
    assert.equal(peaks[0][1][0][1], 33);
    const edits = [];
    const score = ["  fx 1234 13 21 39 1 1", "  tone 1 2 3 -14 4 12 140 2", "  level 0 80 1"];
    Object.assign(context, {
      playing:false, original:null, src:score.join("\n"),
      click:(id,fn)=>context.$(id).onclick=fn,
      patch:vm.runInNewContext(fs.readFileSync(require.resolve("../src/model.js"), "utf8") + "\npatch"),
      update:(text,record,keep)=>{ assert(record && keep); edits.push(text); return false; },
      stopPalette(){}, start(){ context.playing=true; context.starts++; }, starts:0,
      tr:{fx:{row:0,lowpass:1234,drive:13,send:21,delay:39,mono:true,invert:true},
        tone:{row:1,eq:[1,2,3],threshold:-14,ratio:4,attack:12,release:140,makeup:2}},
    });
    context.model.lines = score;
    const field = context.$("eqLowValue"), slider = context.$("eqLow");
    field.type = "number";
    slider.type = "range";
    fx.bind();
    field.value = "-9";
    field.oninput();
    assert.equal(+slider.value,-9);
    field.onpointercancel();
    assert.deepEqual([+field.value,+slider.value],[1,1]);
    slider.value = "5";
    slider.oninput();
    assert.equal(+field.value,5);
    assert.equal(edits.length,0);
    slider.onchange();
    assert.deepEqual(edits,[context.src.replace("tone 1 ", "tone 5 ")]);
    context.$("eqReset").onclick();
    context.$("compReset").onclick();
    context.$("removeFx").onclick();
    assert.deepEqual(edits.slice(1),[
      context.src.replace("tone 1 2 3", "tone 0 0 0"),
      context.src.replace("-14 4 12 140 2", "-18 1 10 120 0"),
      "  \n  \n" + score[2],
    ]);
    context.$("beforeEffect").onclick();
    assert.equal(fx.plan(pass).channels[0].send,0);
    context.$("afterEffect").onclick();
    assert.equal(context.starts,1);
    assert.equal(fx.plan(pass).channels[0].send,80);
    context.playing = false;
    context.$("afterEffect").onclick();
    assert.equal(context.starts,2);
    context.playing = false;
    const notices = [];
    context.msg = text => notices.push(text);
    for (const key of ["original","alternate","listeningRange"]) {
      context[key] = {};
      context.$("beforeEffect").onclick();
      context.$("afterEffect").onclick();
      context[key] = null;
    }
    assert.equal(notices.length,6);
    assert.equal(context.starts,2);
    assert.equal(fx.plan(pass).channels[0].send,80);
    console.log("live FX timing, bypass, overlapping volume, loop, meters and controls OK");
  })().catch(e => { console.error(e); process.exitCode=1; });
  return;
}
if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright");
(async () => {
  const browser = await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:800}});
    page.setDefaultTimeout(7000);
    await page.goto(require("./app.cjs").url);
    await page.click("#soundPads button");
    await page.click("#newtrack");
    await page.evaluate(() => {
      select(0,0);
      edit(l=>l.splice(tr.end,0,"  fx 1234 13 21 39 1 1","  tone 1 2 3 -14 4 12 140 2"));
      loop = true;
    });
    await page.click('[data-view="Mix"]');
    await page.getByRole("button",{name:"FX",exact:true}).first().click();
    await page.evaluate(()=>seek(480));
    await page.click("#beforeEffect");
    await page.waitForFunction(()=>playing && nodes.length && anchor !== null);
    assert.equal(await page.evaluate(()=>origin),480);
    assert.equal(await page.getAttribute("#beforeEffect","aria-pressed"),"true");
    await page.click("#afterEffect");
    const before = await page.evaluate(()=>[src,past.length,generation]);
    await page.locator("#send").scrollIntoViewIfNeeded();
    const box = await page.locator("#send").boundingBox();
    const drag = async () => {
      await page.mouse.move(box.x+box.width*.21,box.y+box.height/2);
      await page.mouse.down();
      await page.mouse.move(box.x+box.width*.8,box.y+box.height/2,{steps:8});
    };
    await drag();
    await page.waitForFunction(()=>nodes.some(n=>n.effect?.sound.channels.some(c=>c.track===0 && c.send>60)));
    assert.deepEqual(await page.evaluate(()=>[src,past.length,generation]),before);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(await page.inputValue("#send"),"21");
    await drag();
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(()=>[playing,past.length,generation]),[true,before[1]+1,before[2]]);
    const after = await page.evaluate(()=>src);
    assert.match(after,/fx 1234 13 [6789]\d 39 1 1/);
    assert.equal(after.replace(/fx 1234 13 \d+ /,"fx 1234 13 21 "),before[0]);
    for (const id of ["beforeEffect","afterEffect"]) {
      await page.click("#"+id);
      assert.equal(await page.locator("#liveEffects #songVolume").count(), 0);
      assert.equal(await page.evaluate(()=>generation),before[2]);
    }
    await page.click("#undo");
    assert.equal(await page.evaluate(()=>src),before[0]);
    for (const width of [1366,980]) {
      await page.setViewportSize({width,height:720});
      assert(await page.evaluate(()=>{
        const box = $("liveEffects");
        return box.scrollWidth <= box.clientWidth &&
          [...box.querySelectorAll(".effectRow")].every(row=>row.scrollWidth <= row.clientWidth) &&
          [...box.querySelectorAll("#knobs strong")].every(h=>
            getComputedStyle(h).fontSize === getComputedStyle($("effectAB").querySelector("strong")).fontSize);
      }));
    }
    for (const id of ["lowpass","drive","send","delay","eqLow","eqMid","eqHigh","compressThreshold","compressRatio"]) {
      const value = await page.inputValue("#"+id);
      const field = page.locator("#"+id+"Value"), shown = await field.inputValue();
      const next = id==="lowpass" ? "2000" : id==="compressThreshold" ? "-22" : "7";
      await field.fill(next);
      // 周波数のつまみは、2000 Hz が右端近くに押し込められず、一オクターブが同じ幅になる。
      if (id==="lowpass") {
        const at=+await page.inputValue("#lowpass");
        assert(at>500 && at<800);
      } else assert.equal(await page.inputValue("#"+id),next);
      await field.press("Escape");
      assert.equal(await field.inputValue(),shown);
      assert.equal(await page.inputValue("#"+id),value);
      assert.equal(await page.evaluate(()=>src),before[0]);
    }
    await page.locator("#lowpass").focus();
    await page.keyboard.press("End");
    assert.equal(await page.inputValue("#lowpassValue"),"22000");
    if (await page.evaluate(b=>src!==b,before[0])) await page.click("#undo");
    await page.locator("#eqLow").dblclick();
    assert.equal(await page.evaluate(()=>tr.tone.eq[0]),0);
    await page.click("#undo");
    assert.equal(await page.evaluate(()=>src),before[0]);
    // 「響き」を戻しても、EQとコンプレッサーは残る。
    await page.fill("#sendValue","25"); await page.press("#sendValue","Enter");
    const wet=await page.evaluate(()=>src);
    await page.click("#soundReset");
    assert.deepEqual(await page.evaluate(()=>[!!tr.fx?.send,!!tr.tone]),[false,true]);
    await page.click("#undo");
    assert.equal(await page.evaluate(()=>src),wet);
    if (wet!==before[0]) await page.click("#undo");
    assert.equal(await page.evaluate(()=>src),before[0]);
    for (const [id,expected] of [
      ["eqReset","tone 0 0 0 -14 4 12 140 2"],
      ["compReset","tone 1 2 3 -18 1 10 120 0"],
      ["removeFx",null],
    ]) {
      await page.click("#"+id);
      if (expected) assert((await page.evaluate(()=>src)).includes(expected));
      else assert(await page.evaluate(()=>!tr.fx && !tr.tone));
      await page.click("#undo");
      assert.equal(await page.evaluate(()=>src),before[0]);
    }
    await page.evaluate(()=>select(1,0));
    assert.equal(await page.inputValue("#send"),"0");
    assert(await page.isVisible("#play"));
    assert(await page.isVisible("#timeline"));
    assert(await page.evaluate(()=>$("liveEffects").scrollWidth <= $("liveEffects").clientWidth));
    // 下地は、つまみの値として入り、続けて直せて、一度で取り消せる。
    const bare=await page.evaluate(()=>src);
    await page.click('[data-color="hall"]');
    assert.equal(await page.inputValue("#send"),"42");
    assert.equal(await page.getAttribute('[data-color="hall"]',"aria-pressed"),"true");
    await page.fill("#sendValue","30"); await page.press("#sendValue","Enter");
    assert.equal(await page.evaluate(()=>+tr.fx.send),30);
    // 広さを変えても量は同じ。残響をやめると、広さの印も曲に残らない。
    assert.equal(await page.inputValue("#space"),"hall");
    const heard=()=>page.evaluate(async()=>{
      const data=await request("audio/0/7680",safeAudioPlan(model.plan));
      return [...new Uint8Array(await crypto.subtle.digest("SHA-256",data))].join();
    });
    const score=await page.evaluate(()=>src);
    await page.evaluate(()=>update(src.replace(/(track \S+ \{[^]*?bars \d+\n)/g,"$1    C4:1/8\n"),true,true));
    const hall=await heard();
    await page.selectOption("#space","room");
    assert.equal(await page.evaluate(()=>tr.fx.space+tr.fx.send),"room30");
    assert.notEqual(await heard(),hall);
    // 印のない前からの曲は、今までの響きのまま開き、選んだ時だけ変わる。
    await page.evaluate(()=>update(src.replace(" room\n","\n"),true,true));
    assert.equal(await page.inputValue("#space"),"");
    const old=await heard();
    await page.fill("#sendValue","31"); await page.press("#sendValue","Enter");
    assert.equal(await page.evaluate(()=>tr.fx.space),undefined);
    await page.fill("#sendValue","30"); await page.press("#sendValue","Enter");
    assert.equal(await heard(),old);
    await page.selectOption("#space","hall");
    assert.equal(await heard(),hall);
    await page.fill("#sendValue","0"); await page.press("#sendValue","Enter");
    assert.equal(await page.evaluate(()=>/ hall$/m.test(src)),false);
    while (await page.evaluate(()=>src)!==score) await page.click("#undo");
    await page.click("#undo"); await page.click("#undo");
    assert.equal(await page.evaluate(()=>src),bare);
    // 線で残響を足した時もホールで鳴り、つまみを外しても線の響きは残る。
    await page.evaluate(()=>liveEffects.commit((()=>{const lines=model.lines.slice();startReverb(lines,tr);lines.splice(tr.end,0,"  room_send 0 40 1");return lines.join("\n")})()));
    assert.equal(await page.inputValue("#space"),"hall");
    await page.click('[data-color="plain"]');
    assert.equal(await page.evaluate(()=>model.plan.channels.find(c=>c.track===ti).space),"hall");
    await page.click("#undo");
    if (await page.evaluate(()=>src)!==bare) await page.click("#undo");
    assert.equal(await page.evaluate(()=>src),bare);
    await page.click("#beforeEffect");
    await page.click('[data-view="Arrange"]');
    await require("./menu.cjs").press(page,"effectsTab");
    assert(await page.isVisible("#liveEffects"));
    assert.equal(await page.getAttribute("#afterEffect","aria-pressed"),"true");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e); process.exitCode=1;});

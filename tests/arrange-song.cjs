if (require("./app.cjs").standalone(module)) return;
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const bar = 3840, voices = ["Piano", "Bass", "Drums"];

// 白紙の120 BPM、4/4。裏拍のスネアは直前との差分の大きさで探す。
async function wav(page, bars) {
  const [file] = await Promise.all([page.waitForEvent("download"), require("./menu.cjs").press(page,"wav")]);
  const bytes = await fs.readFile(await file.path());
  assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(bytes.toString("ascii", 8, 16), "WAVEfmt ");
  assert.equal(bytes.readUInt16LE(20), 1);
  assert.equal(bytes.readUInt16LE(22), 2);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.toString("ascii", 36, 40), "data");
  const rate = bytes.readUInt32LE(24);
  assert(rate > 0);
  assert.equal(bytes.readUInt32LE(40), bytes.length - 44);
  // 録音した楽器は、曲の終わりの後に余韻が続く。
  const extra = bytes.length - 44 - bars * 2 * rate * 4;
  assert(extra >= 0 && extra <= 10 * rate * 4);
  let peak = 0;
  for (let i = 44; i < 44 + .03 * rate * 4; i += 2)
    peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
  assert(peak > 32, "曲の頭");
  function energy(time) {
    let sum = 0;
    const start = 44 + Math.round(time * rate) * 4;
    for (let i = start; i < start + Math.round(.06 * rate) * 4; i += 2)
      sum += (bytes.readInt16LE(i) - bytes.readInt16LE(i - 4)) ** 2;
    return sum;
  }
  return Array.from({length:bars * 4}, (_, beat) => {
    const t = beat * .5 + .25;
    return energy(t) - energy(t - .06);
  });
}

(async () => {
  const browser = await chromium.launch({channel:"msedge", args:["--mute-audio"]});
  try {
    const page = await browser.newPage({viewport:{width:1366, height:800}});
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    const score = () => page.evaluate(() => src);
    const history = [await score()];
    assert(await page.evaluate(() => src === blank && !past.length));
    const key = k => page.keyboard.press(k);
    const button = name => page.getByRole("button", {name, exact:true});
    async function edit(label, action) {
      assert.equal(await score(), history.at(-1), label);
      await action();
      const next = await score();
      assert.notEqual(next, history.at(-1), label);
      history.push(next);
      assert.equal(await page.evaluate(() => past.length), history.length - 1, label);
    }
    async function undo() {
      await page.click("#undo");
      history.pop();
      assert.equal(await score(), history.at(-1));
    }
    async function song(length) {
      const state = await page.evaluate(() => ({
        end:model.plan.end,
        parts:Object.fromEntries(model.tracks.map((t, i) => [voices[t.voice], {
          clips:t.places.map(({start,stop,name}) => ({start,stop,name})).sort((a,b) => a.start-b.start),
          notes:model.plan.notes.filter(n => n.track === i)
            .map(n => [n.start,n.pitch,n.len,n.vel]).sort((a,b) => a[0]-b[0] || a[1]-b[1])
        }]))
      }));
      assert.equal(state.end, length * bar);
      assert.deepEqual(Object.keys(state.parts), voices);
      return state.parts;
    }
    const measure = (part, i) => part.notes.filter(([t]) => Math.floor(t/bar) === i)
      .map(([t,...note]) => [t % bar,...note]);
    function checkOrder(parts, order) {
      for (const voice of voices)
        assert.deepEqual(parts[voice].notes, order.flatMap((i,j) =>
          measure(initial[voice], i).map(([t,...note]) => [j*bar+t,...note])), voice);
    }
    const lane = voice => page.locator("#arr .lane").filter({
      has:page.locator(".voiceTag").filter({hasText:new RegExp("^" + ({Piano:"ピアノ", Bass:"シンセのベース", Drums:"ドラム"})[voice] + "$")})
    });
    function clip(parts, voice, start) {
      const q = parts[voice].clips.find(c => c.start === start * bar);
      assert(q, voice + " " + (start+1) + "小節目");
      return lane(voice).locator(".clip").filter({hasText:new RegExp("^" + q.name + "＋")});
    }
    async function drag(x, y, to) {
      await page.mouse.move(x,y);
      await page.mouse.down();
      await page.mouse.move(to,y,{steps:10});
      await page.mouse.up();
    }
    // 目盛りの左端を0小節とする。移動も必ずこの段から始める。
    async function ruler(from, to) {
      await page.locator("#arr .ruler").scrollIntoViewIfNeeded();
      const [x,y,w] = await page.locator("#arr .ruler").evaluate(el => {
        const r = el.getBoundingClientRect();
        return [r.left + trackWidth, r.top + 12, barWidth];
      });
      await drag(x + from*w, y, x + to*w);
    }
    async function fits(area) {
      assert(await area.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.width && r.height && r.left >= 0 && r.top >= 0 &&
          r.right <= innerWidth && r.bottom <= innerHeight &&
          el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1;
      }), String(area));
    }
    async function accessible(control) {
      await fits(control);
      if (await control.isEnabled()) await control.click({trial:true});
    }
    async function shot(view, width) {
      if (process.env.THEORENONE_SHOTS === "1")
        await page.screenshot({path:"docs/images/arrange-song/" + view + "-" + width + ".png"});
    }
    async function eight(voice) {
      if (voice !== "Piano") {
        await edit("追加 " + voice, () => page.click("#newtrack"));
        await edit(voice, () => require("./sound-steps.cjs").choose(page,voice));
      }
      const length = page.getByLabel("長さ (小節)", {exact:true});
      // 足したトラックは、選んでいた8小節のクリップと同じ長さで始まる。
      if (voice !== "Piano") assert.equal(await length.inputValue(),"8");
      else await edit("8小節 " + voice, async () => {
        await length.click();
        await key("ControlOrMeta+a");
        await key("8");
        await key("Tab");
      });
      await lane(voice).locator(".clip").click();
    }
    const play = k => edit(k, () => page.locator("#rest").press(k));
    await eight("Piano");
    for (const k of "adgfsdhgafdgshgaghfddsaahgdsfgsa") await play(k);
    await eight("Bass");
    for (const k of "aaaassssddddffffgggghhhhaassddff") await play(k);
    await eight("Drums");
    for (let i = 0; i < 7; i++) await page.getByTitle("横に縮小", {exact:true}).click();
    async function hit(name, beat) {
      const grid = page.locator("#grid");
      const position = await grid.getByText(name, {exact:true}).evaluate((label, beat) => {
        const r = label.getBoundingClientRect();
        return {x:54 + (beat + .06)*zoom, y:r.top + r.height/2 - $("grid").getBoundingClientRect().top};
      }, beat);
      await edit(name + beat, () => grid.click({position}));
    }
    for (let i = 0; i < 8; i++) {
      await hit("キック", i*4 + i%4);
      if (i >= 4) await hit("スネア", i*4 + (i+2)%4);
    }
    for (const beat of [.5, 1.5, 4.5, 6.5]) await hit("スネア", beat);
    const initial = await song(8);
    for (const voice of voices) {
      const bars = Array.from({length:8}, (_,i) => measure(initial[voice],i));
      assert(bars.every(notes => notes.length), voice);
      assert.equal(new Set(bars.map(notes => JSON.stringify(notes))).size, 8, voice);
    }
    await page.click("#home");
    await require("./menu.cjs").press(page,"locate");
    await ruler(4.05,7.95);
    for (const width of [980,1366]) {
      await page.setViewportSize({width,height:800});
      await accessible(button("この4小節を複製"));
      await accessible(button("消して詰める"));
      const tools = page.locator(".tools");
      await fits(tools);
      for (const control of await tools.locator("button:visible, select:visible").all())
        await accessible(control);
      await shot("range",width);
    }
    await edit("後半を頭へ", () => ruler(5.5,.05));
    checkOrder(await song(8), [4,5,6,7,0,1,2,3]);
    await key("Escape");
    const before = await wav(page,8);
    await ruler(4.05,5.95);
    await edit("消して詰める", () => button("消して詰める").click());
    const six = await song(6);
    checkOrder(six, [4,5,6,7,2,3]);

    await ruler(4.05,5.95);
    await edit("末尾を複製", () => button("この2小節を複製").click());
    const repeated = await song(8);
    checkOrder(repeated, [4,5,6,7,2,3,2,3]);
    await clip(repeated,"Piano",6).scrollIntoViewIfNeeded();
    const box = await clip(repeated,"Piano",6).boundingBox();
    const w = await page.evaluate(() => barWidth);
    await edit("旋律だけ右へ", () => drag(box.x+w/2,box.y+box.height/2,box.x+1.5*w));
    const moved = await song(9);
    assert.deepEqual(moved.Bass,repeated.Bass);
    assert.deepEqual(moved.Drums,repeated.Drums);
    assert.deepEqual(moved.Piano.notes,repeated.Piano.notes.map(([t,...n]) => [t >= 6*bar ? t+bar : t,...n]));
    assert.deepEqual(moved.Piano.clips,repeated.Piano.clips.map(q =>
      q.start === 6*bar ? {...q,start:q.start+bar,stop:q.stop+bar} : q));
    await undo();
    await undo();
    assert.deepEqual(await song(6),six);

    const menu = page.getByRole("menu", {name:"クリップ"});
    const item = name => menu.getByRole("menuitem", {name:new RegExp("^"+name)});
    const tail = six.Piano.clips.find(q => q.stop === 6*bar);
    for (const width of [980,1366]) {
      await page.setViewportSize({width,height:800});
      await clip(six,"Piano",tail.start/bar).click({button:"right",position:{x:(5-tail.start/bar)*w,y:10}});
      await fits(menu);
      for (const name of ["コピー","切り取り","貼り付け","複製","ここで切る","名前を変える","クリップを削除"])
        await accessible(item(name));
      await shot("menu",width);
      if (width === 980) await key("Escape");
    }
    await edit("ここで切る", () => item("ここで切る").click());
    const split = await song(6);
    checkOrder(split,[4,5,6,7,2,3]);
    assert.equal(split.Piano.clips.length,six.Piano.clips.length+1);
    assert(split.Piano.clips.some(q => q.stop === 5*bar));
    const back = clip(split,"Piano",5);
    await back.click();
    await play("j");
    const changed = await song(6);
    assert.deepEqual(changed.Bass,six.Bass);
    assert.deepEqual(changed.Drums,six.Drums);
    const front = part => part.notes.filter(([t]) => t < 5*bar);
    assert.deepEqual(front(changed.Piano),front(six.Piano));
    assert.notDeepEqual(measure(changed.Piano,5),measure(six.Piano,5));
    await back.click();
    await key("ControlOrMeta+c");
    await edit("すぐ後ろに貼る", () => key("ControlOrMeta+v"));
    const pasted = await song(7);
    assert.deepEqual(pasted.Piano.clips.map(q => [q.start,q.stop]),
      [...changed.Piano.clips.map(q => [q.start,q.stop]),[6*bar,7*bar]]);
    assert.deepEqual(pasted.Piano.notes,[...changed.Piano.notes,
      ...measure(changed.Piano,5).map(([t,...n]) => [6*bar+t,...n])]);
    await edit("貼ったクリップを消す", () => key("Delete"));
    const final = await song(6);
    for (const voice of voices) assert.deepEqual(final[voice].notes,changed[voice].notes);

    const after = await wav(page,6);
    const markers = [16,17,20,22];
    const weakest = Math.min(...markers.map(i => before[i]));
    const background = Math.max(0,...before.filter((_,i) => !markers.includes(i)));
    assert(weakest > background, "削除前の裏拍を識別できない");
    assert(Math.max(...after) < (weakest+background)/2, "削除した裏拍が残っている");
    assert.equal(await score(),history.at(-1));
    const redo = history.slice(1);
    while (history.length > 1) await undo();
    assert(await page.isDisabled("#undo"));
    for (const expected of redo) {
      await page.click("#redo");
      assert.equal(await score(),expected);
    }
    assert(await page.isDisabled("#redo"));
    assert.deepEqual(errors,[]);
    console.log("arrange-song OK");
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });

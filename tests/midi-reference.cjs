if (require("./app.cjs").standalone(module)) return;
// 参考曲にMIDIを入れて、自分の曲を直しながら聴き、気になる小節を写す。
const { chromium } = require("playwright"), assert = require("node:assert/strict");
const own = ["tempo 90","meter 4/4","track ピアノ {",'  instrument "Piano"',"  mix 80 0 0 0","  clip part1 {","    bars 4",
  "    at 0/1 C4:1/1","    at 1/1 E4:1/1","  }","  at bar 1 use part1","}"].join("\n");
const variable = n => n < 128 ? [n] : [128 | n >> 7, n & 127];
function midi() {
  const text = s => [s.length,...Buffer.from(s)];
  const chunk = body => [...Buffer.from("MTrk"),0,0,body.length>>8,body.length&255,...body];
  const part = (name,ch,program,pitch) => {
    const out = [0,255,3,...text(name),0,192|ch,program];
    // 四分音符を8小節。小節ごとに半音上がる。
    for (let i=0;i<32;i++) out.push(0,144|ch,pitch+(i>>2),90,...variable(96),128|ch,pitch+(i>>2),0);
    return chunk([...out,0,255,47,0]);
  };
  const tempo = chunk([0,255,81,3,0x07,0xa1,0x20,0,255,47,0]);
  return Buffer.from([...Buffer.from("MThd"),0,0,0,6,0,1,0,4,0,96,...tempo,...part("Lead",0,0,72),...part("Low",1,32,40),...part("Beat",9,0,38)]);
}
(async()=>{
  const browser = await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const context = await browser.newContext({viewport:{width:1366,height:768}}), page = await context.newPage(), errors = [];
    page.setDefaultTimeout(15000);
    page.on("pageerror",e => errors.push(e.message));
    await page.goto(require("./app.cjs").url);
    await page.evaluate(s => setSong(s,"自分の曲"),own);
    // 先に走った試験が棚に残した範囲を片付け、参考曲がまだ無い所から始める。
    // 開いた直後は棚の読み込みが重なり、一度の読み直しでは出そろわないことがある。
    await page.evaluate(async () => {
      for (let calm=0,i=0;calm<3 && i<100;i++) {
        await Moments.refresh();
        const left = Moments.all();
        for (const ref of left) await Moments.remove(ref);
        calm = left.length ? 0 : calm+1;
        await new Promise(r => setTimeout(r,100));
      }
    });
    assert.equal(await page.evaluate(() => $("refList").options.length),1,"残した範囲を片付けられません");
    const places = () => page.evaluate(() => ["timeline","inspect","roll"].map(id => {
      const r = $(id).getBoundingClientRect();
      return [r.x,r.y,r.width,r.height].map(Math.round).join();
    }));
    const before = await places(), song = await page.evaluate(() => src);
    const choose = async buffer => {
      const wait = page.waitForEvent("filechooser");
      await page.click("#addReference");
      await (await wait).setFiles(buffer);
    };
    // 読めないファイル。並びは変えず、押したボタンの近くに知らせる。
    for (const name of ["だめ.mp3","だめ.mid"]) {
      await choose({name,mimeType:"application/octet-stream",buffer:Buffer.from("broken")});
      await page.waitForSelector("#callout");
      const far = await page.evaluate(() => {
        const a = $("addReference").getBoundingClientRect(), b = $("callout").getBoundingClientRect();
        return Math.max(b.top-a.bottom,a.top-b.bottom);
      });
      assert((await page.textContent("#callout")).includes(name));
      assert(far >= 0 && far < 20,"知らせが押した所から離れています: "+far);
      assert.deepEqual(await places(),before);
      assert(!await page.isVisible("#referenceDesk"));
      await page.click("#pos");
      assert.equal(await page.locator("#callout").count(),0);
    }
    // 開けたMIDIは右の欄に出る。自分の曲の並びと編集欄は、位置も大きさも変わらない。
    await choose({name:"好きな曲.mid",mimeType:"audio/midi",buffer:midi()});
    await page.waitForSelector("#refScore .scoreParts span");
    assert.deepEqual(await places(),before);
    assert.equal(await page.evaluate(() => src),song);
    assert.deepEqual(await page.locator(".scoreParts span").allInnerTexts(),["Lead","Low","Beat"]);
    // 譜面は、欄の大きさが決まった次の描画で出る。
    await page.waitForFunction(() => {
      const c = document.querySelector(".scoreRoll canvas"), data = c.getContext("2d").getImageData(0,0,c.width,c.height).data;
      let n = 0;
      for (let i=0;i<data.length;i+=4) if (data[i] === 0x15 && data[i+1] === 0x65 && data[i+2] === 0xa0) n++;
      return n > 100;
    },null,{timeout:3000}).catch(() => assert.fail("音符が見えません"));
    // 開いてすぐSpaceで聴ける。鳴らしながら、自分の曲を弾いて直す。参考曲は止まらない。
    await page.waitForFunction(() => document.activeElement === $("listen"));
    await page.keyboard.press("Space");
    await page.waitForFunction(() => audition && $("waveform").heardReference(performance.now())?.seconds > .3);
    assert(await page.evaluate(() => {
      const data = audition.buffer.getChannelData(0);
      let peak = 0;
      for (let i=0;i<44100;i++) peak = Math.max(peak,Math.abs(data[i]));
      return peak > .01;
    }),"参考曲の音がありません");
    const roll = await page.locator("#roll").boundingBox();
    const notes = await page.evaluate(() => c.notes.length);
    await page.mouse.click(roll.x+roll.width*.3,roll.y+90);
    await page.waitForFunction(n => c.notes.length === n+1,notes);
    assert(await page.evaluate(() => !!audition && $("refLane").classList.contains("listening")),"直したら参考曲が止まりました");
    await page.click("#undo");
    assert.equal(await page.evaluate(() => src),song);
    assert(await page.evaluate(() => !!audition));
    // Spaceは自分の曲を、参考曲の再生か音符を押した後は参考曲を鳴らして止める。
    await page.keyboard.press("Space");
    await page.waitForFunction(() => playing && !audition);
    await page.click(".scoreRoll canvas");
    await page.keyboard.press("Space");
    await page.waitForFunction(() => !playing && audition);
    await page.click("#listen");
    await page.waitForFunction(() => !audition);
    await page.keyboard.press("Space");
    await page.waitForFunction(() => audition && !playing);
    // 片方を鳴らすと、もう片方は止まる。
    await page.click("#play");
    await page.waitForFunction(() => playing && !audition);
    await page.click("#listen");
    await page.waitForFunction(() => !playing && audition);
    await page.click("#stopRef");
    // 3〜4小節を音符の上で囲み、いらないパートを消して、自分の曲へ入れる。
    await page.locator('.scoreParts button[aria-label="Beatのミュート"]').click();
    const wave = await page.locator("#waveform").boundingBox();
    await page.mouse.move(wave.x+wave.width*.27,wave.y+20);
    await page.mouse.down();
    await page.mouse.move(wave.x+wave.width*.45,wave.y+20,{steps:4});
    await page.mouse.up();
    await page.waitForFunction(() => /^3〜4小節を/.test(document.querySelector(".scoreCopy").textContent));
    assert.equal(await page.getAttribute("#refLoop","aria-pressed"),"true");
    // 前後を見るために広げても、選んだ小節は残る。
    await page.click('.scoreRoll [title="見える小節を増やす"]');
    assert(/^3〜4小節を/.test(await page.textContent(".scoreCopy")));
    await page.click('.scoreRoll [title="見える小節を減らす"]');
    await page.evaluate(() => seek(model.grid.at(2),false));
    await page.click("#listen");
    await page.waitForFunction(() => /2小節目へ/.test(document.querySelector(".scoreCopy").textContent));
    await page.click("#stopRef");
    await page.click(".scoreCopy");
    assert.match(await page.textContent("#status"),/3〜4小節を2〜3小節目へ/);
    const added = await page.evaluate(() => model.tracks.slice(1).map(t => [t.name,...new Set(model.plan.notes.filter(n => n.track === model.tracks.indexOf(t)).map(n => model.grid.number(n.start)|0)),
      ...new Set(model.plan.notes.filter(n => n.track === model.tracks.indexOf(t)).map(n => n.pitch))]));
    assert.deepEqual(added,[["Lead",2,3,74,75],["Low",2,3,42,43]]);
    await page.click("#undo");
    assert.equal(await page.evaluate(() => src),song);
    // 幅と「表示」の選び方、入れた参考曲は、開き直しても残る。
    const edge = page.locator('[data-size="railSize"]'), at = await edge.boundingBox();
    await page.mouse.move(at.x+4,at.y+300);
    await page.mouse.down();
    await page.mouse.move(at.x-116,at.y+300,{steps:4});
    await page.mouse.up();
    const wide = await page.evaluate(() => $("refLane").offsetWidth);
    assert(wide > 400,"右の欄が広がりません: "+wide);
    const view = async id => { await page.click("#viewMenuButton"); await page.click("#"+id); };
    const checked = async id => {
      await page.click("#viewMenuButton");
      const on = await page.getAttribute("#"+id,"aria-checked");
      await page.keyboard.press("Escape");
      return on === "true";
    };
    await view("viewKeys");
    assert(!await page.isVisible("#padView"));
    await page.reload();
    await page.waitForFunction(() => model?.tracks.length);
    assert(!await page.isVisible("#padView"));
    assert.equal(await checked("viewKeys"),false);
    await page.click("#addReference");
    await page.click("#refShelf [data-score]");
    await page.waitForSelector("#refScore .scoreParts span");
    assert.equal(await page.evaluate(() => $("refLane").offsetWidth),wide);
    // 自分の曲の上に並べる。もう一度押すと元に戻る。
    const side = await places();
    await view("viewAbove");
    assert(await page.evaluate(() => $("refLane").getBoundingClientRect().bottom <= $("timeline").getBoundingClientRect().top+1));
    // 参考曲のために広げた幅は、AI編集だけの欄には使わない。
    assert(await page.evaluate(() => $("aiRail").offsetWidth) < wide);
    await view("viewAbove");
    // 並べ直しは次の描画で済む。落ち着いた後の位置を比べる。
    for (let i=0;i<20 && JSON.stringify(await places()) !== JSON.stringify(side);i++) await page.waitForTimeout(50);
    assert.deepEqual(await places(),side);
    // AI編集と上下に並べると、両方が見える。
    await view("viewBoth");
    assert(await page.isVisible("#prompt") && await page.isVisible("#listen"));
    await view("viewReset");
    assert(await page.isVisible("#padView") && await page.isVisible("#prompt"));
    assert.equal(await page.evaluate(() => { const r=$("control").getBoundingClientRect(); return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2).id; }),"control");
    assert(!await page.isVisible("#listen"));
    await page.click("#tabReference");
    assert(await page.isVisible("#listen"));
    await page.click("#control");
    assert(await page.evaluate(() => $("aiRail").offsetWidth) < wide);
    // 窓へ落としたMIDIは、二つから選ぶ。
    const drop = () => page.evaluate(bytes => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)],"落とした曲.mid",{type:"audio/midi"}));
      document.body.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:data}));
    },[...midi()]);
    await drop();
    assert.deepEqual(await page.locator("dialog.choices button").allInnerTexts(),["参考曲にする","曲として開く","取消"]);
    await page.click('dialog.choices button[value="reference"]');
    await page.waitForSelector("#refScore .scoreParts span");
    assert.equal(await page.evaluate(() => src),song);
    // 同じ中身は、一覧に増えない。
    assert.equal(await page.evaluate(() => ReferenceScore.list().length),1);
    // 前の版で残した同じMIDIは増えず、途中の音量の動きも読める形で開く。
    assert.deepEqual(await page.evaluate(async bytes => {
      const [row] = ReferenceScore.list(), now = await ReferenceScore.load(row.id);
      const old = now.source.replace(/^midi_level .*\n/gm,"");
      await ReferenceScore.remove(row.id);
      const id = await ReferenceScore.keep(row.name,old), opened = await ReferenceScore.load(id);
      const again = await ReferenceScore.keep(row.name,await ReferenceScore.read(new File([new Uint8Array(bytes)],"a.mid")));
      return [old !== now.source,opened.source === now.source,again === id,ReferenceScore.list().length];
    },[...midi()]),[true,true,true,1]);
    // 一つだけ聴くと、譜面はその高さに合わせて描き直す。
    const picture = () => page.evaluate(() => document.querySelector(".scoreRoll canvas").toDataURL());
    const whole = await picture();
    await page.locator(".scoreParts button").nth(3).click();
    assert.notEqual(await picture(),whole);
    await page.locator(".scoreParts button").nth(3).click();
    // 気に入った小節に印を付ける。鳴らしながらでも止まらず、押すとそこへ戻り、メモの言葉でも探せる。
    const star = page.locator(".scoreKeep"), chips = page.locator(".scoreKept button");
    await page.evaluate(() => ReferenceDesk.rows()[0].open());
    await page.click("#listen");
    await page.waitForFunction(() => audition);
    await star.click();
    assert.equal(await star.getAttribute("aria-pressed"),"true");
    assert.equal(await chips.count(),1);
    assert(await page.evaluate(() => !!audition));
    const marked = await chips.first().getAttribute("data-from");
    await page.fill(".scoreMemo","上がり方");
    await page.keyboard.press("Enter");
    await page.click("#stopRef");
    assert.match(await chips.first().textContent(),/上がり方/);
    await page.evaluate(() => { ReferenceDesk.show(false); });
    await page.evaluate(() => ReferenceDesk.rows().find(r => /上がり方/.test(r.title)).open());
    await page.waitForFunction(from => document.querySelector(".scoreCopy").textContent.startsWith(from) &&
      document.querySelector('.scoreKept button[aria-pressed=true]')?.dataset.from === from,marked);
    // 鳴らしながら押そうとしている間は、書いてある小節が先へ進まない。離すと、また曲に付いていく。
    while (await page.isVisible("#refBack")) await page.click("#refBack");
    const heading = () => page.evaluate(() => [document.querySelector(".scoreCopy").textContent.split("を")[0],$("waveform").heardReference(performance.now())?.seconds ?? 0]);
    await page.locator(".scoreRoll canvas").focus();
    await page.keyboard.press("ArrowRight");
    await page.click("#listen");
    const box = await page.locator(".scoreCopy").boundingBox();
    for (let i=0, now=[]; !(now[1] > 4.3); i++) {
      assert(i < 600,"曲が進みません");
      await page.mouse.move(box.x+30+i%2,box.y+10);
      now = await heading();
      if (now[1]) assert.equal(now[0],"1〜2小節");
    }
    await page.mouse.move(5,5);
    await page.waitForFunction(() => document.querySelector(".scoreCopy").textContent.startsWith("3〜4小節"));
    await page.click("#stopRef");
    // 残した小節を押しても、範囲を外しても、再生のボタンと音符と一覧は動かない。
    const tops = () => page.evaluate(() => ["#listen",".scoreRoll",".scoreCopy",".scoreParts"].map(q => Math.round(document.querySelector(q).getBoundingClientRect().top)));
    await page.evaluate(() => ReferenceDesk.rows()[0].open());
    await page.waitForFunction(() => $("alternate").getAttribute("aria-label")?.includes("と交互に聴く"));
    const still = await tops();
    await page.keyboard.press("Escape");
    await chips.first().click();
    assert(await page.isVisible("#refBack"));
    assert.deepEqual(await tops(),still);
    await page.click("#refBack");
    assert.deepEqual(await tops(),still);
    // いくつ残しても一段に収まり、今残した小節が見えている。
    await page.locator(".scoreRoll canvas").focus();
    for (let i=0;i<3;i++) { await page.keyboard.press("ArrowRight"); if (await star.getAttribute("aria-pressed") === "false") await star.click(); }
    assert.deepEqual(await tops(),still);
    while (await chips.count() > 1) { await chips.last().click(); await star.click(); }
    await chips.first().click();
    await page.keyboard.press("Space");
    await page.waitForFunction(() => audition && !playing);
    await page.click("#stopRef");
    await star.click();
    assert.equal(await chips.count(),0);
    assert.equal(await page.evaluate(() => src),song);
    // 小節を入れた後のSpaceは、もう一度入れるのではなく、入れた自分の曲を鳴らす。パートのソロの後は参考曲を鳴らす。
    await page.click(".scoreCopy");
    const total = await page.evaluate(() => model.tracks.length);
    await page.keyboard.press("Space");
    await page.waitForFunction(() => playing && !audition);
    await page.keyboard.press("Space");
    await page.waitForFunction(() => !playing);
    assert.equal(await page.evaluate(() => model.tracks.length),total);
    await page.click("#undo");
    assert.equal(await page.evaluate(() => src),song);
    const solo = page.locator(".scoreParts button").nth(1), on = await solo.getAttribute("aria-pressed");
    await solo.click();
    await page.keyboard.press("Space");
    await page.waitForFunction(() => audition && !playing);
    assert.notEqual(await solo.getAttribute("aria-pressed"),on);
    await page.click("#stopRef");
    await solo.click();
    // 半音ずつ高さを変えると、見える音符も入る音も変わる。ドラムは変わらず、次に開いた時も同じ高さ。
    await page.evaluate(() => ReferenceDesk.rows()[0].open());
    await page.selectOption("#refKey","3");
    assert.equal(await page.evaluate(() => src),song);
    await page.evaluate(async () => { ReferenceDesk.show(false); await ReferenceDesk.rows()[0].open(); });
    assert.equal(await page.inputValue("#refKey"),"3");
    await page.evaluate(() => seek(0,false));
    await page.click(".scoreCopy");
    await page.waitForFunction(() => model.tracks.length === 4);
    assert.deepEqual(await page.evaluate(() => model.tracks.slice(1).map(t => [t.name,Math.min(...t.clips[0].notes.map(n => n.pitch))])),
      [["Lead",75],["Low",43],["Beat",38]]);
    await page.click("#undo");
    assert.equal(await page.evaluate(() => src),song);
    // ほかの画面からも、残した参考曲を開き、波形と譜面を出し入れできる。
    assert.deepEqual(await page.evaluate(() => ReferenceDesk.rows().filter(r => r.medium === "midi").map(r => [r.title,r.length > 0])),[["好きな曲",true]]);
    await page.click("#listen");
    await page.waitForFunction(() => audition);
    // Escは選択や入力をやめるだけで、参考の欄も鳴っている参考曲もそのまま残る。
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press("Escape");
    await page.focus(".nrQuery");
    await page.keyboard.press("Escape");
    assert.deepEqual(await page.evaluate(() => [!!audition,$("refLane").classList.contains("expanded"),document.activeElement.matches("input")]),[true,true,false]);
    // 聴きながら楽器の一覧を開ける。鳴らさずに選べば参考曲は続き、試しに鳴らす時だけ止まる。
    await page.click("#openSoundList");
    await page.evaluate(() => $("listen").click());
    await page.waitForFunction(() => !audition);
    await page.evaluate(() => $("listen").click());
    await page.waitForFunction(() => audition);
    assert(await page.isVisible("#soundPicker"));
    const row = i => page.locator(".soundRow button:last-child").nth(i);
    await page.locator("#soundPicker [data-voice-sample]").uncheck();
    await row(2).click();
    await page.waitForFunction(() => document.querySelector(".soundRow.trying small")?.textContent === "選択中");
    assert(await page.evaluate(() => !!audition));
    await page.locator("#soundPicker [data-voice-sample]").check();
    await row(3).click();
    await page.waitForFunction(() => document.querySelector(".soundRow.trying small")?.textContent === "試聴中");
    assert(await page.evaluate(() => !audition));
    await page.locator("#soundPicker").getByRole("button",{name:"元に戻す"}).click();
    await page.click("#soundClose");
    assert.equal(await page.evaluate(() => src),song);
    await page.click("#listen");
    await page.waitForFunction(() => audition);
    await page.evaluate(() => ReferenceDesk.show(false));
    assert(!await page.isVisible("#referenceDesk") && await page.evaluate(() => !audition));
    await page.evaluate(() => ReferenceDesk.rows()[0].open());
    assert(await page.isVisible(".scoreRoll"));
    await drop();
    await page.click('dialog.choices button[value="open"]');
    await page.waitForFunction(() => model.tracks.length === 3);
    assert.deepEqual(errors,[]);
    console.log("MIDI reference beside own song OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

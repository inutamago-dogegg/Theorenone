if (require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright"), assert=require("node:assert/strict");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,
    args:["--mute-audio","--disable-background-networking","--disable-extensions","--no-first-run"]});
  try {
    const p=await browser.newPage({viewport:{width:1366,height:800}});
    p.setDefaultTimeout(5000);
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    await p.goto(require("./app.cjs").url);
    const score=await p.evaluate(async()=>{
      const part=name=>trackText(name).replace("Piano","Drums").replace("mix 80","apply beat\n  mix 80")
        .replace("bars 4","bars 2\n    at 120/3840 D2:1/8(vel=73,offset=-12ms)")
        .replace("at bar 1 use part1","clip tail {\n    bars 1\n  }\n  at bar 1 use part1\n  at bar 3 use part1\n  at verse use tail fill=loop\n  at bar 10 use tail transpose=2 velocity=80");
      const text=["tempo 120","meter 4/4",part("Kit"),part("Second"),
        "pattern beat {\n steps 7\n kick X--..o.\n shaker .x.....\n}",
        "arrangement {\n section intro 4bars\n section verse 5bars\n}"].join("\n");
      parse(text);
      update(text);
      select(0,0);
      const sound=s=>s.plan.notes.map(n=>[n.track,n.start,n.pitch,n.len,n.vel,n.offsetMs??0].join("/")).sort();
      if(JSON.stringify(sound(model))!==JSON.stringify(sound(stepScore()))) throw Error("conversion");
      return text;
    });
    assert.equal((await require("./save-request.cjs")(p)).toString(),score);
    assert.equal(await p.locator("#noteLayer .note").count(),7);
    assert(await p.isVisible("#steps"));
    assert.equal(await p.locator("#grid.emptyClip").count(),0);
    await p.locator(".note.loud").last().click();
    assert.deepEqual(await p.evaluate(()=>[tr.apply??null,c.notes.length,model.tracks[1].apply,tr.places[2].clip.notes.length]),[null,6,"beat",3]);
    await p.keyboard.press("ControlOrMeta+z");
    assert.equal(await p.evaluate(()=>src),score);

    await p.locator(".note.loud").first().click({modifiers:["Shift"]});
    assert.equal(await p.inputValue("#vel"),"116");
    await p.click('[data-vel="50"]');
    assert.equal(await p.evaluate(()=>c.notes.filter(n=>n.vel===50).length),3);
    await p.keyboard.press("ControlOrMeta+z");
    assert.equal(await p.evaluate(()=>src),score);
    assert.deepEqual(await p.evaluate(()=>{
      const text='tempo 120\nmeter 4/4\nclip shared {\n bars 2\n C2:1/4\n}\n'+
        'track A {\n instrument "Drums"\n apply beat\n at bar 1 use shared\n}\n'+
        'track B {\n instrument "Drums"\n at bar 1 use shared\n}\npattern beat {\n steps 4\n hat Xxxx\n}';
      parse(text);
      update(text);
      select(0,0);
      drumEdit([gridNotes.at(-1)],[]);
      return model.tracks.map(t=>t.performance.length);
    }),[8,1]);
    assert.deepEqual(errors,[]);
    console.log("step-notes OK");
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});

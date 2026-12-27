const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const modelOnly = process.argv.includes("--model-only");
if (!modelOnly && require("./app.cjs").standalone(module)) return;

async function calculations() {
  const timers = new Map(), jobs = [], disposed = [], events = [], starts = [];
  const past = [], writes = [], requests = [];
  const c = vm.createContext({
    assert, past, setInterval:()=>1, clearInterval(){},
    setTimeout(fn){timers.set(fn,fn);return fn}, clearTimeout(fn){timers.delete(fn)},
    playing:false, generation:0, ti:0, original:null, showA:false, hardware:null,
    alternate:null, listeningRange:null, audition:null, safeMode:"normal",
    unlock(){}, outputNode(){}, zoneText(){throw Error("unexpected zone")},
    safeAudioPlan: x=>x, prepareInstruments:async x=>x,
    request:async (path,plan)=>{ requests.push({path,plan});return plan },
    playbackBus:{},ctx:{currentTime:0.4,createGain:()=>({
      gain:{setValueAtTime(){},linearRampToValueAtTime(value,time){this.ramp=[value,time]}}
    }),decodeAudioData:async x=>x,createBufferSource:()=>({
      connect(){return {connect(){}}},start(){starts.push(this)},stop(){this.stopped=true}
    })},
    soundCatalog:{prepare(key,token){
      return new Promise((resolve,reject)=>jobs.push({key,token,resolve,reject}));
    }},
    update(next,record,keep){
      assert.ok(record && keep);
      past.push(c.src);writes.push(next);load(next);
      c.preview.follow();
      return true;
    },
    window:{addEventListener(){}}, draggingVolume:null, nodes:[],
  });
  const run = code=>vm.runInContext(code,c);
  for(const name of ["language","pattern","functions","model","live-effects","sound-preview"])
    run(fs.readFileSync("src/"+name+".js","utf8"));
  run("this.preview=soundPreview;this.effects=liveEffects");
  function load(text){
    c.src=c.draft=text;
    run("this.model=parse(src);this.tr=model.tracks[0];this.p=tr.places[0]");
  }
  const source=run('oldBlank.replace("bars 4","bars 12\\n    at 0/1 C4:1/4\\n    at 9/1 D4:1/4")+"\\n"+trackText("Other","Keys").replace("bars 4","bars 4\\n    at 0/1 E4:1/4")');
  const begin=()=>c.preview.begin({track:c.tr,clip:c.p,onStatus:(...e)=>events.push(e)});
  const flush=()=>{for(const fn of [...timers.keys()]){timers.delete(fn);fn()}};
  async function repaint(){
    await new Promise(resolve=>setImmediate(resolve));
    for(const fn of [...timers.keys()]){timers.delete(fn);await fn()}
  }
  function item(key){return {voice:1,commit:()=>['instrument "Sine"'],dispose:()=>disposed.push(key)}}
  load(source);
  let s=begin();
  const early=s.select("early"), old=s.select("old");
  flush();
  assert.equal(jobs.length,1);
  assert.equal((await early).status,"stale");
  const bad=s.select("bad");flush();
  const skipped=s.select("skipped");flush();
  const last=s.select("last");flush();
  assert.equal((await skipped).status,"stale");
  assert.equal(jobs.length,2);
  jobs[1].reject(Error("late"));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(jobs[2].key,"last");
  assert.ok(jobs[0].token.cancelled);
  jobs[2].resolve(item("last"));
  assert.equal((await last).status,"playing");
  jobs[0].resolve(item("old"));
  assert.equal((await old).status,"stale");assert.equal((await bad).status,"stale");
  await Promise.resolve();
  assert.deepEqual(disposed,["old"]);
  assert.deepEqual(events.filter(e=>e[1]!=="loading"),[["last","playing"]]);
  assert.equal(starts.length,1);assert.ok(starts[0].loop);
  assert.equal(requests[0].path,"audio/0/30720");
  assert.equal(requests[0].plan.notes.length,1);
  assert.equal(requests[0].plan.notes[0].voice,1);
  assert.equal(c.src,source);assert.equal(c.draft,source);assert.equal(past.length,0);
  assert.equal(c.model.plan.notes[0].voice,0);
  const retry=s.select("missing");flush();jobs.at(-1).reject(Error("見つかりません"));
  assert.equal((await retry).reason,"見つかりません");assert.equal(await s.commit(),false);
  const late=s.select("cancel");flush();s.cancel();jobs.at(-1).resolve(item("cancel"));
  assert.equal((await late).status,"stale");assert.ok(starts[0].stopped);
  assert.equal(writes.length,0);
  load(run("blank"));s=begin();
  const sample=s.select("empty");flush();jobs.at(-1).resolve(item("empty"));
  assert.equal((await sample).status,"playing");
  assert.equal(starts.at(-1).loop,false);
  assert.equal(requests.at(-1).plan.notes[0].voice,1);
  assert.equal(c.src,run("blank"));s.cancel();
  load(source);c.hardware={};s=begin();
  assert.match((await s.select("direct")).reason,/直接出力/);assert.ok(c.hardware);
  s.cancel();c.hardware=null;
  const id="a".repeat(32), extra="b".repeat(32);
  const frozen=source.replace("  mix","  vst Test "+id+" "+id+"\n  region "+id+" 0 0 44100\n  vst_return 1 Other "+extra+"\n  mix")
    .replace("track Other {","track Other {\n  region "+extra+" 0 0 44100");
  load(frozen);c.playing=true;
  run("renderEffectChunk=async input=>({buffer:{duration:2,voice:input.notes[0].voice}})");
  function attach(){
    const original=c.ctx.createBufferSource();
    original.buffer={duration:2,voice:0};
    original.meterData={start:0,when:0};
    c.nodes=[original];
    c.effects.attach(original,c.model.plan,c.model.plan,0,3840,{});
    return original;
  }
  const original=attach();
  async function play(){
    const session=begin(), result=session.select("sine");flush();
    jobs.at(-1).resolve(item("sine"));await repaint();
    assert.equal((await result).status,"playing");return session;
  }
  s=await play();assert.equal(c.model.plan.regions.length,2);
  assert.equal(c.nodes.length,1);assert.equal(c.nodes[0].buffer.voice,1);
  assert.ok(original.stopped);assert.equal(original.effect.gain.gain.ramp[0],0);
  assert.equal(c.nodes[0].effect.gain.gain.ramp[0],1);
  s.cancel();await repaint();assert.equal(c.nodes[0].buffer,original.buffer);
  assert.equal(c.src,frozen);assert.equal(c.playing,true);
  s=await play();
  const accepted=s.commit();assert.equal(await s.commit(),false);assert.equal(await accepted,true);
  assert.equal(writes.length,1);assert.equal(c.model.plan.regions.length,0);
  assert.equal(c.tr.voice,1);assert.match(c.src,/vst_return 1 Other/);
  load(past.pop());assert.equal(c.src,frozen);assert.equal(c.model.plan.regions.length,2);
  attach();s=await play();c.ti=1;c.preview.follow();assert.equal(await s.commit(),false);
  c.ti=0;await repaint();s=await play();load(source);c.preview.follow();assert.equal(await s.commit(),false);
  assert.equal(writes.length,1);
  c.playing=false;
  const shared='plugin synth {\n format vst3\n name "Test"\n}\ninstrument pad {\n plugin synth\n state "'+id+'"\n}\n'+
    source.replaceAll('instrument "Keys"','instrument pad')
      .replace("  mix","  sample "+extra+" 60 0 127 1 127 0 44100 0 0 0\n  mix");
  load(shared);s=await play();
  assert.equal(c.model.plan.zones.length,1);
  assert.equal(await s.commit(),true);
  assert.equal(c.tr.voiceRef,undefined);assert.equal(c.model.plan.zones.length,0);
  assert.equal(c.model.tracks[1].vst.state,id);
  assert.equal(past.pop(),shared);
  load(source);s=await play();
  const resume=c.preview.toSong();
  c.playing=true;c.generation++;attach();resume();
  assert.ok(starts.at(-1).stopped);
  const count=jobs.length;flush();await repaint();assert.equal(jobs.length,count);
  assert.equal(c.nodes[0].buffer.voice,1);
  s.cancel();await repaint();assert.equal(c.nodes[0].buffer.voice,0);
  const before=writes.length;
  let finish;
  s=begin();
  const selection=s.select("delayed");flush();
  jobs.at(-1).resolve({...item("delayed"),commit:()=>new Promise(resolve=>finish=resolve)});
  await repaint();assert.equal((await selection).status,"playing");
  const saving=s.commit();s.cancel();finish(['instrument "Sine"']);
  assert.equal(await saving,false);assert.equal(writes.length,before);
  await repaint();
  run("renderEffectChunk=async()=>{throw Error('render')}");
  s=begin();const broken=s.select("broken");flush();jobs.at(-1).resolve(item("broken"));
  await repaint();assert.equal((await broken).status,"failed");
  assert.equal(c.playing,true);assert.equal(c.nodes[0].buffer.voice,0);s.cancel();
  console.log("sound-preview model OK");
}

async function screen(){
  const browser=await require("playwright").chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page=await browser.newPage();
    await page.goto(require("./app.cjs").url);
    await page.evaluate(async()=>{
      update(blank.replace("bars 4","bars 4\n    at 0/1 C4:1/4"));
      const before=src, position=tick, prepare=soundCatalog.prepare;
      soundCatalog.prepare=async()=>({voice:1,commit:()=>['instrument "Sine"'],dispose(){}});
      try {
        const session=soundPreview.begin({track:tr,clip:p});
        if((await session.select("test")).status!=="playing" || playing || tick!==position || src!==before)
          throw Error("stopped preview");
        session.cancel();
        start();
        const live=soundPreview.begin({track:tr,clip:p}), ticket=generation;
        if((await live.select("test")).status!=="playing" || !(await live.commit()) ||
            !playing || generation!==ticket || tr.voice!==1) throw Error("live preview");
        stop();
      } finally {soundCatalog.prepare=prepare}
    });
    await page.keyboard.press("ControlOrMeta+z");
    assert.equal(await page.evaluate(()=>tr.voice),13);
  } finally {await browser.close()}
}
const timeout=setTimeout(()=>{throw Error("preview did not settle")},5000);
calculations().then(()=>{clearTimeout(timeout);if(!modelOnly)return screen()})
  .catch(e=>{clearTimeout(timeout);console.error(e);process.exitCode=1});

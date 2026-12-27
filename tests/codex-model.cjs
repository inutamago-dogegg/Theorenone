const fs = require("node:fs"), vm = require("node:vm"), assert = require("node:assert/strict");
const ctx = vm.createContext({assert,crypto,AbortSignal,setInterval,clearInterval});
for (const name of ["language","pattern","functions","model","assistant","control","codex"])
  vm.runInContext(fs.readFileSync("src/"+name+".js","utf8"),ctx,{filename:name});
vm.runInContext("("+async function check(){
  let text = blank.replace("bars 4","bars 4\n    at 0/3840 C4:1/4(vel=90)");
  globalThis.src = text + "\n" + trackText("Other");
  globalThis.model = parse(src);
  globalThis.tr = model.tracks[0];
  globalThis.c = tr.clips[0];
  const score = codexScore();
  assert(score.some(([,line])=>line.includes("C4")));
  for (const [n,line] of score) assert.equal(src.split("\n")[n-1],line);
  for (const s of ["audio C:\\test","midi_original abc","  mix 80 0 0 0 // secret","sample abc","  at bar 1 use /tmp/file"])
    assert.equal(musicLine(s),false);
  const job = {base:src,scope:null,lock:null};
  const data = (line,after) => JSON.stringify({ideas:[{name:"案",summary:"説明",changes:[
    {line,before:[model.lines[line-1]],after:[after]}]}]});
  const mix = data(5,"  mix 60 0 0 0");
  const [idea] = readIdeas(mix,job,score);
  const note = score.find(([,s])=>s.includes("C4"));
  const pitch = data(note[0],note[1].replace("C4","D4"));
  const manual = {manual:[tr.name],keep:[]};
  assert.equal(readIdeas(pitch,job,score).length,1);
  assert.throws(()=>readIdeas(pitch,{...job,lock:manual},score),/固定/);
  assert.equal(readIdeas(mix,{...job,lock:manual},score).length,1);
  assert.throws(()=>readIdeas(data(1,"tempo 140"),{...job,scope:{track:tr.name,field:"gain"}},score),/範囲/);
  assert.throws(()=>readIdeas(data(1,"tempo 140"),{...job,lock:{name:tr.name}},score),/固定/);
  src = "key D\n"+src;
  model = parse(src);
  assert.equal(rebaseIdea(job,idea).changes[0].line,6);
  src = src.replace("mix 80","mix 75");
  model = parse(src);
  assert.throws(()=>rebaseIdea(job,idea),/conflict/);

  // Exercise the real request and response handlers without a server or WebView.
  const saved = new Map(), answer = {};
  Object.assign(globalThis,{
    src:job.base,model:parse(job.base),original:null,songIdentity:1,draftKey:"private/song.theo",
    p:{name:c.name,bar:1},$:id=>id==="answer"?answer:null,
    localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)},
  });
  controlPanel = ()=>{};
  token = "private-key";
  editScope = {track:tr.name,field:"gain"};
  protection = manual;
  const extra = ["audio private-audio","sample C:\\private-bank","// private-memo","mix 80 0 0 0 // private-key"];
  model.lines.push(...extra);
  let body;
  globalThis.fetch = async (url,options)=>{
    assert.equal(url,"/codex/ask");
    body = options.body;
    return {ok:false,text:async()=>"missing"};
  };
  await askCodex("静かに","suggest");
  assert.match(lastExplanation,/見つかりません/);
  assert.equal(requestDraft,"静かに");
  assert.doesNotMatch(body,/private/);
  assert.deepEqual(JSON.parse(body.split("\n").at(-1)),{
    request:"静かに",scope:editScope,protected:manual,selection:{track:tr.name,clip:c.name,bar:1},score
  });
  for (const secret of [token,"C:\\private-song.theo"]) {
    body = null;
    await askCodex(secret,"suggest");
    assert.equal(body,null);
    assert.match(answer.textContent,/接続キー/);
  }
  model = parse(src);
  automatic = true;
  const operations = [];
  operate = data=>operations.push(data.method);
  for (const change of ["scope","lock","cancel"]) {
    editScope = protection = null;
    let reply;
    fetch = ()=>new Promise(resolve=>{reply=()=>resolve({ok:true,text:async()=>mix})});
    const pending = askCodex(change,"execute");
    assert.equal(codexJob.prompt,change);
    if (change==="scope") editScope = {track:tr.name,field:"pan"};
    if (change==="lock") protection = manual;
    if (change==="cancel") codexJob.stopped = true;
    reply();
    await pending;
    assert.deepEqual(operations,[]);
    assert.equal(src,job.base);
    assert.equal(review,null);
    if (change==="cancel") {
      assert.match(lastExplanation,/やめました/);
      assert.equal(codexReply(),null);
    } else {
      assert.equal(codexReply().prompt,change);
      assert.equal(codexReply().conflict,true);
      saved.clear();
    }
  }
  fetch = async (url,options)=>{
    assert.equal(url,"http://127.0.0.1:1234/v1/chat/completions");
    const input = JSON.parse(options.body);
    assert.equal(input.model,"local-test");
    assert.deepEqual(JSON.parse(input.messages.at(-1).content),{current:readMix(tr),prompt:"弱く",choices:{}});
    return {ok:true,json:async()=>({choices:[{message:{content:'{"values":{"gain":55}}'}}]})};
  };
  assert.deepEqual(await localMix("弱く",readMix(tr),1234,"local-test",{}),{values:{gain:55}});
}.toString()+")()",ctx).then(()=>console.log("codex-model OK")).catch(e=>{console.error(e);process.exitCode=1});

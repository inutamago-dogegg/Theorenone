const fs = require("node:fs"), vm = require("node:vm"), assert = require("node:assert/strict");
const ctx = vm.createContext({assert,crypto,AbortSignal,setInterval,clearInterval,setTimeout,clearTimeout});
for (const name of ["language","pattern","functions","model","assistant","control","bar-names","chord-model","song-reading","bass-line","bass-part","codex","even-loudness","review","clip-edit"])
  vm.runInContext(fs.readFileSync("src/"+name+".js","utf8"),ctx,{filename:name});
vm.runInContext("("+async function check(){
  for (const [key,pattern] of Object.entries({
    missing:/見つかりません/,launch:/起動/,login:/ログイン/,network:/通信/,limit:/時間をおいて/,
    cancel:/やめました/,timeout:/時間内/,busy:/別の依頼/,outdated:/更新/,isolation:/道具/,
    storage:/作業用/,interrupted:/途中/,settings:/モデル/,
  })) assert.match(codexFailure(key),pattern);
  const now = new Date(2026,11,31,12);
  const reset = (day,hour,minute)=>codexFailure("limit:"+new Date(2026,11,day,hour,minute).getTime()/1000,now);
  assert.equal(reset(31,15,40),"利用上限に達しました。再開予定　15:40");
  assert.match(reset(32,0,5),/1月1日 00:05/);
  let text = blank.replace("bars 4","bars 4\n    at 0/3840 C4:1/4(vel=90)");
  globalThis.src = text + "\n" + trackText("Other");
  globalThis.model = parse(src);
  globalThis.tr = model.tracks[0];
  globalThis.c = tr.clips[0];
  globalThis.tick = 0;
  let range=null;
  globalThis.repeatSelection={range:()=>range};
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
  // 「ためて」と頼んだ案は、聴いて分かるずれだけを受け取る。弾いたずれの記録だけでは音が動かない。
  {
    const [at,text] = score.find(([,s])=>/^\s*at \S+ \S+\(vel=\d+/.test(s) && !/played|offset/.test(s));
    const late = option=>JSON.stringify({ideas:[{name:"ためる",summary:"後ろへ",changes:[{line:at,before:[text],after:[text.replace(/\(vel=(\d+)/,"(vel=$1,"+option)]}]}]});
    assert.throws(()=>readIdeas(late("played=60"),job,score),/音が動きません/);
    assert.equal(readIdeas(late("offset=20ms"),job,score).length,1);
  }
  // 音作りの行も渡す。隠すと、二つ目を足す案になって使えない。
  {
    const shaped = src.replace("  mix","  tone 3 0 0 -18 1 10 120 0\n  mix"), rows = codexScore(parse(shaped));
    const tone = rows.find(([,s])=>/^\s*tone /.test(s));
    const [idea] = readIdeas(JSON.stringify({ideas:[{name:"太く",summary:"低音を足す",changes:[{line:tone[0],before:[tone[1]],after:["  tone 6 0 0 -18 1 10 120 0"]}]}]}),{...job,base:shaped},rows);
    assert.equal(parse(applyScoreLines(shaped,idea.changes)).tracks[0].tone.eq[0],6);
  }
  assert.throws(()=>readIdeas(pitch,{...job,lock:manual},score),/固定/);
  assert.equal(readIdeas(mix,{...job,lock:manual},score).length,1);
  assert.throws(()=>readIdeas(data(1,"tempo 140"),{...job,scope:{track:tr.name,field:"gain"}},score),/範囲/);
  assert.throws(()=>readIdeas(data(1,"tempo 140"),{...job,lock:{name:tr.name}},score),/固定/);
  const limited={...job,where:{bars:[2,2]}};
  for (const change of [pitch,mix,data(4,'  instrument "Pad"')])
    assert.throws(()=>readIdeas(change,limited,score),/範囲外/);
  const shared=src.replace("bars 4","bars 1").replace("at bar 1 use part1","at bar 1 use part1\n  at bar 2 use part1");
  assert.throws(()=>readIdeas(pitch,{...job,base:shared,where:{bars:[1,1]}},codexScore(parse(shared))),/範囲外/);
  const withFx=src.replace("  mix","  fx 22000 0 0 0 0 0\n  mix");
  checkCodexBars(parse(withFx),parse("\n"+withFx),limited.where);
  assert.throws(()=>checkCodexBars(parse(withFx),parse(withFx.replace("22000","12000")),limited.where),/範囲外/);
  {
    // 一つのパートに絞った頼みでは、同じ小節でも、ほかのパート、新しいパート、曲全体の音量は変わらない。
    const part=(name,clip)=>"track "+name+' {\n  instrument "Piano"\n  mix 80 0 0 0\n  clip '+clip+" {\n    bars 4\n    at 0/1 C4:1/4\n  }\n  at bar 1 use "+clip+"\n}";
    const two=["tempo 120","meter 4/4",part("A","a1"),part("B","b1")].join("\n"), check=(text,track="A")=>
      checkCodexBars(parse(two),parse(text),{bars:[1,4],track});
    const louder=text=>text.replace("mix 80","mix 60"), at=two.indexOf("track B");
    check(two);
    check(louder(two));
    check(two.slice(0,at)+louder(two.slice(at)),"B");
    for (const text of [two.slice(0,at)+louder(two.slice(at)),two+"\n"+part("C","c1"),two.slice(0,at),two.replace("track B","track C")])
      assert.throws(()=>check(text),/where\.partのパートだけ/);
  }
  const fixed=JSON.parse(pitch).ideas[0];
  fixed.changes[0].before[0]+="  ";
  fixed.changes[0].after.push("","  ");
  const bad=JSON.parse(data(note[0],note[1].replace("1/4","1/7"))).ideas[0];
  const send=(...ideas)=>JSON.stringify({ideas});
  {
    const read=(changes,extra={},target=job)=>readIdeas(send({...extra,changes}),target,score)[0];
    const moved={line:999,before:[note[1]],after:[note[1].replace("C4","D4")]};
    const tidy=read([moved],{name:"{\n案}".repeat(80),summary:"最初の文。"+ "長".repeat(240)});
    assert.equal(tidy.summary,"最初の文。");
    assert(tidy.name.length<=40 && !/[{}\n]/.test(tidy.name));
    assert.equal(tidy.changes[0].line,note[0]);
    assert.throws(()=>read([{...moved,before:["}"]}]),/一致/);
    assert.throws(()=>read([moved],{}, {...job,lock:manual}),/固定/);
    const part={line:999,before:[],after:trackText("Keys").trim().split("\n")};
    const broken={...part,after:trackText("Flute").trim().replace("bars 4","bars bad").split("\n")};
    const kept=read([part,broken]);
    assert.match(kept.summary,/「Flute」は読めなかったので外しました/);
    const song=parse(applyScoreLines(src,kept.changes));
    assert.equal(song.tracks.at(-1).name,"Keys");
    assert.equal(song.tracks.length,model.tracks.length+1);
    const sections={line:1,before:[],after:["arrangement {","  section Intro 2bars","  section サビ 2bars","}"]};
    const head=score.find(([,s])=>/^track /.test(s));
    const opened=parse(applyScoreLines(src,read([{line:head[0],before:[head[1]],after:[...sections.after,"track 和音 {"]}]).changes));
    assert.equal(opened.tracks[0].name,"和音");
    assert(opened.arrangement.barNames.some(n=>n.name==="サビ"));
    const whole=send({changes:[moved]});
    for (const cut of [whole.slice(0,-2),whole.slice(0,-2)+"}"])
      assert.equal(readIdeas(cut,job,score).length,1);
    assert.throws(()=>readIdeas(whole.slice(0,-5),job,score));
    const brief=["track 和音 {",'  instrument "Piano"',"  mix 80 0 0 0","  clip a {","    bars 1",
      "    notes 0 C4+E4 3/8 72; 2.5 G4 1/4 60","    run 0 F#2 1/8 76 0 52","  }","  at bar 1 use a","}"];
    const quick=parse(applyScoreLines(src,read([{line:999,before:[],after:brief}]).changes));
    assert.deepEqual(quick.plan.notes.filter(n=>n.track===quick.tracks.length-1).map(n=>[n.start,n.len,n.pitch,n.vel]).sort((x,y)=>x[0]-y[0] || x[2]-y[2]),
      [[0,480,42,76],[0,1440,60,72],[0,1440,64,72],[960,480,42,52],[2400,960,67,60]]);
    assert.throws(()=>read([{line:999,before:[],after:brief.map(s=>s.replace("3/8 72","3/8"))}]));
    const tempo=score.find(([,s])=>/^\s*tempo /.test(s));
    const both={line:tempo[0],before:[tempo[1]],after:["tempo 94",...sections.after]};
    const slower=parse(applyScoreLines(src,read([both]).changes));
    assert(slower.arrangement.barNames.some(n=>n.name==="サビ"));
    const existing=src+'\narrangement {\n  section Intro 2bars\n}\nbars_name 3 1 "元の名前"';
    const target={...job,base:existing,where:{bars:[3,4]}};
    const show=codexScore(parse(existing));
    const insert={line:show.at(-1)[0],before:[],after:["  section Aメロ 1bars","  section サビ 1bars"]};
    const [added]=readIdeas(send({changes:[insert]}),target,show);
    const arr=parse(applyScoreLines(existing,added.changes)).arrangement;
    assert.equal(arr.sections[0].name,"Intro");
    assert.deepEqual(arr.barNames.map(n=>[n.first,n.name]),[[3,"元の名前"],[4,"サビ"]]);
    assert.throws(()=>read([part,...bad.changes]),/960/);
    assert.throws(()=>read([broken,moved],{}, {...job,where:{bars:[2,3]}}),/範囲外/);
    const later={...part,after:part.after.map(s=>s.replace("at bar 1","at bar 5"))};
    const middle=parse(applyScoreLines(src,read([sections,later]).changes));
    assert.equal(middle.arrangement.barNames.find(n=>n.name==="サビ").first,7);
    const namedSong=parse(applyScoreLines(src,read([sections,moved]).changes));
    assert(namedSong.arrangement.barNames.some(n=>n.first===3 && n.last===5 && n.name==="サビ"));
  }
  assert.throws(()=>readIdeas(send(bad),job,score),/行目.*960/);
  const good=readIdeas(send(bad,fixed),job,score);
  assert.equal(good.length,1);
  assert.deepEqual(good[0].changes[0].after,[note[1].replace("C4","D4")]);
  const append={...fixed,changes:[{line:model.lines.length+1,before:[],after:trackText("Bass","Bass").split("\n")}]};
  assert.equal(readIdeas(send(append),limited,score).length,1);
  const parentJob={...limited,parent:good[0].changes};
  const parentScore=codexScore(parse(applyScoreLines(src,parentJob.parent)));
  const add={...fixed,changes:[{line:note[0],before:[],after:[note[1].replace("0/3840","3840/3840")]}]};
  assert.equal(readIdeas(send(add),parentJob,parentScore).length,1);
  assert.throws(()=>readIdeas(send({...fixed,changes:[{line:note[0],before:good[0].changes[0].after,after:[note[1].replace("C4","E4")]}]}),parentJob,parentScore),/範囲外/);
  src = "key D\n"+src;
  model = parse(src);
  assert.equal(rebaseIdea(job,idea).changes[0].line,6);
  src = src.replace("mix 80","mix 75");
  model = parse(src);
  assert.throws(()=>rebaseIdea(job,idea),/conflict/);

  // Bar names are not shown as score lines, so "the end" is the line after the last one shown.
  const named=text+'\nbars_name 1 2 "サビ"\n';
  src=named; model=parse(src); tr=model.tracks[0]; c=tr.clips[0];
  const shown=codexScore(), tail=shown.at(-1)[0]+1;
  assert(tail<named.split("\n").length);
  const addAt=line=>JSON.stringify({ideas:[{name:"案",summary:"説明",changes:[{line,before:[],after:trackText("Bass").split("\n")}]}]});
  const [added]=readIdeas(addAt(tail),{base:named,scope:null,lock:null},shown);
  assert.equal(parse(applyScoreLines(named,added.changes)).tracks.at(-1).name,"Bass");
  assert.throws(()=>readIdeas(addAt(tail+1),{base:named,scope:null,lock:null},shown),/行番号/);
  // An unasked change to an existing part is allowed, but it must be named before accepting.
  globalThis.trackLabel ??= t=>t.name;
  const two=text+"\n"+trackText("Pad");
  const touched=two.replace("C4:1/4","D4:1/4").replace(/instrument "[^"]*"/,'instrument "Finger Bass"')+"\n"+trackText("Bass");
  assert.equal(trackChanges(parse(two),parse(touched)),"足すパート　Bass\n変わるパート　"+parse(text).tracks[0].name+"（音符と音色） 1小節目\nそのまま　Pad");
  assert.equal(trackChanges(parse(two),parse(text)),"消えるパート　Pad\nそのまま　"+parse(text).tracks[0].name);
  // Exercise the real request and response handlers without a server or WebView.
  const saved = new Map(), answer = {};
  Object.assign(globalThis,{
    src:job.base,model:parse(job.base),original:null,songIdentity:1,draftKey:"private/song.theo",
    p:{name:c.name,bar:1},$:id=>id==="answer"?answer:null,
    personalRecords:{
      value:(_,id,key)=>saved.get(id+key),
      write:(_,id,v,key)=>{ if (v==null) saved.delete(id+key); else saved.set(id+key,v); return true; },
    },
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
    request:"静かに",scope:editScope,protected:manual,openPart:tr.name,reading:JSON.parse(JSON.stringify(songReading(model))),instruments:voices.join("|"),score
  });
  const harmony=blank.replace("bars 4","bars 4\n    at 0/1 C4:1/1\n    at 0/1 E4:1/1\n    at 0/1 G4:1/1");
  src=bassPart(harmony,parse(harmony),{bars:[1,4],id:"hold"});
  model=parse(src);
  await askCodex("2小節目だけ動かして","suggest");
  const reading=JSON.parse(body.split("\n").at(-1)).reading;
  assert.equal(reading.parts[1].role,"bass");
  assert.equal(reading.bars[0].bass[0][1],"C2");
  src=job.base;
  model=parse(src);
  for (const secret of [token,"C:\\private-song.theo"]) {
    body = null;
    await askCodex(secret,"suggest");
    assert.equal(body,null);
    assert.match(answer.textContent,/接続キー/);
  }
  model = parse(src);
  automatic = true;
  editScope=protection=null;
  range=Object.assign([2,4],{part:0});
  src=job.base+'\nbars_name 2 2 "サビ"';
  model=parse(src);
  const sent=[];
  fetch=async (_,options)=>{
    sent.push(JSON.parse(options.body.split("\n").at(-1)));
    range=[1,2];
    return {ok:true,text:async()=>sent.length===1?send(bad):send(JSON.parse(pitch).ideas[0],add)};
  };
  await askCodex("説明だけ","suggest");
  assert.equal(sent.length,2);
  for (const input of sent) {
    assert.deepEqual(input.where,{bars:[2,3],names:["サビ"],part:model.tracks[0].name});
    assert(!("selection" in input || "openPart" in input));
  }
  assert.match(sent[1].correction,/行目.*960/);
  assert.equal(lastExplanation,"案　説明");
  range=null;
  src=job.base;
  model=parse(src);
  const operations = [];
  const realOperate = operate;
  operate = data=>operations.push(data.method);
  range=[1,2];
  saveCodexReply(draftKey,{...limited,key:draftKey,ideas:[idea]});
  assert.equal(openIdeas({...codexReply(),restore:true}),false);
  assert.deepEqual(operations,[]);
  saved.clear();
  range=null;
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
  const write = personalRecords.write;
  personalRecords.failure = "保存できませんでした。ディスクの空きを確かめてください";
  personalRecords.write = (...args)=>{ write(...args); return false; };
  assert.equal(saveCodexReply(draftKey,{prompt:"temporary",ideas:[],base:src}),false);
  assert.equal(lastExplanation,personalRecords.failure);
  assert.equal(codexReply().prompt,"temporary");
  moveCodexReply(draftKey,"other");
  assert.equal(codexReply().prompt,"temporary");
  personalRecords.write = write;
  moveCodexReply(draftKey,"other");
  assert.equal(codexReply(),null);
  assert.equal(personalRecords.value("codex","reply","other").key,"other");
  saved.clear();
  operate = realOperate;
  Object.assign(globalThis,{document:{querySelector:()=>null},showA:false,playing:false,ti:0,
    persist(){},msg(){},update(next){src=next;model=parse(src);return true;},
    $:id=>id==="answer"?answer:id==="compare"?{click(){original=src;}}:null});
  editScope = {track:tr.name,field:"gain"};
  protection = manual;
  let respond, input;
  fetch = (url,options)=>new Promise(resolve=>{
    input = JSON.parse(options.body.split("\n").at(-1));
    respond = text=>resolve({ok:true,text:async()=>text});
  });
  async function requestGain(gain,move=false) {
    const pending = askCodex("小さく"+gain,"suggest");
    const reply = data(5,"  mix "+gain+" 0 0 0");
    if (move) chooseReviewOption(0);
    respond(reply);
    await pending;
  }
  await requestGain(60);
  assert(review.codex);
  await requestGain(55);
  assert.equal(input.score.find(([n])=>n===5)[1],"  mix 60 0 0 0");
  assert.equal(input.changesFromA[0].before[0],job.base.split("\n")[4]);
  assert.doesNotMatch(JSON.stringify(input),/private|小さく60|説明/);
  await requestGain(50);
  assert.equal(review.choice,2);
  assert.equal(review.changes[0].before[0],job.base.split("\n")[4]);
  assert.equal(model.tracks[0].gain,50);
  const follow = {...job,parent:review.changes};
  const inserted = {line:5,before:[],after:["  fx 0 0 0"]};
  const shifted = fromOriginal({...job,parent:[inserted]},[{...idea.changes[0],line:6}],"音量");
  assert.equal(applyScoreLines(job.base,shifted),
    applyScoreLines(applyScoreLines(job.base,[inserted]),[{...idea.changes[0],line:6}]));
  const removed = fromOriginal({...job,parent:[inserted]},[{line:5,before:inserted.after,after:[]}],"戻す");
  assert.deepEqual(removed,[]);
  assert.throws(()=>readIdeas(pitch,{...follow,lock:manual},codexScore()),/固定/);
  assert.throws(()=>readIdeas(data(1,"tempo 140"),{...follow,scope:editScope},codexScore()),/範囲/);
  await requestGain(45,true);
  assert.equal(review.choice,0);
  assert.equal(review.options.length,4);
  const session = review;
  const late = askCodex("遅い返事","suggest");
  // Discarded while waiting: the song is back before the proposal.
  const proposed = src, answer42 = data(5,"  mix 42 0 0 0");
  update(original);
  review = original = null;
  respond(answer42);
  await late;
  assert.equal(review,null);
  assert.equal(codexReply().prompt,"遅い返事");
  assert.equal(codexReply().conflict,true);
  assert.equal(session.options.length,4);
  review = session;
  original = job.base;
  update(proposed);
  await requestGain(40);
  await requestGain(35);
  assert.equal(input.maxIdeas,1);
  await askCodex("もう一度","suggest");
  assert.equal(review.options.length,6);
  assert.equal(original,job.base);
  fetch = async (url,options)=>{
    assert.equal(url,"http://127.0.0.1:1234/v1/chat/completions");
    const input = JSON.parse(options.body);
    assert.equal(input.model,"local-test");
    assert.deepEqual(JSON.parse(input.messages.at(-1).content),{current:readMix(tr),prompt:"弱く",choices:{}});
    return {ok:true,json:async()=>({choices:[{message:{content:'{"values":{"gain":55}}'}}]})};
  };
  assert.deepEqual(await localMix("弱く",readMix(tr),1234,"local-test",{}),{values:{gain:55}});
}.toString()+")()",ctx).then(()=>console.log("codex-model OK")).catch(e=>{console.error(e);process.exitCode=1});

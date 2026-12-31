if (process.env.GITHUB_ACTIONS !== "true" || process.platform !== "win32") process.exit(0);
// Windowsの本物の窓と保存・開く画面で、保存から再開までを通す。
// 本人のアプリと混ざらないように、17846番が空いているときだけ動く。
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),cp=require("node:child_process");
const root=require("./app.cjs").desktop,debug=9333,wait=ms=>new Promise(r=>setTimeout(r,ms));
const dialog=(answer,file="",seconds=20)=>new Promise((ok,no)=>cp.execFile("powershell",
  ["-NoProfile","-ExecutionPolicy","Bypass","-File",path.join(__dirname,"native-dialog.ps1"),"-Answer",answer,"-Seconds",String(seconds),...(file?["-Path",file]:[])],
  (e,out)=>e?no(e):ok(out.trim())));
(async()=>{
  if(await fetch(root+"/health").catch(()=>null))throw Error("Theorenoneが起動中です");
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"theo-native-")),first=path.join(dir,"一曲目.theo"),second=path.join(dir,"二曲目.theo");
  const app=cp.spawn(path.resolve(process.env.THEORENONE_EXE??"target/release/theorenone.exe"),[],{env:{...process.env,LOCALAPPDATA:dir,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:"--remote-debugging-port="+debug}});
  let socket;
  try{
    let target;
    for(let i=0;i<150&&!target;i++){
      await wait(200);
      const list=await fetch("http://127.0.0.1:"+debug+"/json").then(r=>r.json()).catch(()=>[]);
      target=list.find(t=>t.type==="page"&&t.url.startsWith(root));
    }
    if(!target){
      const health=await fetch(root+"/health").then(r=>r.status).catch(String);
      const list=cp.execFileSync("powershell",["-NoProfile","-Command","Get-CimInstance Win32_Process | Where-Object Name -match 'theorenone|msedgewebview2' | ForEach-Object { $_.CommandLine }"]).toString().slice(0,3000);
      throw Error("画面が開かない　終了 "+app.exitCode+"　応答 "+health+"\n"+list);
    }
    socket=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok,no)=>{socket.onopen=ok;socket.onerror=no});
    let id=0;const waiting=new Map(),alerts=[];
    socket.onmessage=e=>{
      const m=JSON.parse(e.data);
      if(m.method==="Page.javascriptDialogOpening"){alerts.push(m.params.message);send("Page.handleJavaScriptDialog",{accept:false})}
      if(m.id)waiting.get(m.id)?.(m);
    };
    const send=(method,params={})=>new Promise(ok=>{waiting.set(++id,ok);socket.send(JSON.stringify({id,method,params}))});
    const run=async expression=>{
      const {result}=await send("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});
      if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description);
      return result.result.value;
    };
    const until=async(expression,label)=>{for(let i=0;i<75;i++){if(await run(expression))return;await wait(200)}throw Error(label+"　"+alerts.join(" / "))};
    const ctrlS=shift=>send("Input.dispatchKeyEvent",{type:"rawKeyDown",modifiers:2+(shift?8:0),key:shift?"S":"s",code:"KeyS",windowsVirtualKeyCode:83});
    const add=pitch=>run(`edit(l=>l.splice(c.end,0,"    "+noteText({start:${(pitch-60)*960},pitch:${pitch},len:960,vel:96})))`);
    const saved=f=>fs.readFileSync(f,"utf8");
    await send("Page.enable");
    // 初めて使うプロファイルは、GitHubのWindowsだと最初の要求を出すまでに10秒以上かかることがある。
    // 待った時間の内訳を残し、アプリが返事をしないまま止まった時と見分ける。
    const opened=Date.now(),loading=()=>run(`JSON.stringify((n=>({状態:document.readyState,要求まで:Math.round(n?.requestStart??0),返事まで:Math.round(n?.responseEnd??0),部品:performance.getEntriesByType("resource").map(r=>r.name.split("/").pop()+":"+Math.round(r.responseEnd)).slice(-5)}))(performance.getEntriesByType("navigation")[0]))`);
    let ready=false;
    while(!ready&&Date.now()-opened<60000){ready=await run(`typeof saveSong==="function"&&!!$("save").onclick`);if(!ready)await wait(200)}
    console.log("起動 "+(Date.now()-opened)+"ms　"+await loading());
    assert(ready,"起動しない　"+alerts.join(" / "));
    assert(await run(`performance.now()-(performance.getEntriesByType("navigation")[0]?.requestStart??0)`)<15000,"アプリへ頼んでから画面がそろうまでが遅い");
    await run(`$("title").value="朝の曲";$("title").oninput();$("title").dispatchEvent(new Event("input"))`);
    await add(60);

    ctrlS();
    // 拡張子を隠すWindowsの設定では、名前だけが出る。
    assert.match(await dialog("cancel"),/^name=朝の曲(\.theo)?\r?\n/);
    await until("!saving","取り消しが終わらない");
    assert.equal(await run("c.notes.length"),1);
    assert.equal(await run("activeFile"),null);

    ctrlS();await dialog("ok",first);
    await until("!saving&&activeFile&&!songChanged()","初めて保存できない");
    assert.equal(path.basename(await run("activeFile.path")),"一曲目.theo");
    assert.equal(saved(first),await run("src"));

    await add(61);
    assert(await run("songChanged()"));
    ctrlS();
    await until("!saving&&!songChanged()","上書きできない");
    assert.equal(await dialog("cancel","",3),"none","上書きで画面が出た");
    assert.equal(saved(first),await run("src"));

    ctrlS(true);await dialog("ok",second);
    await until(`!saving&&activeFile.path.endsWith("二曲目.theo")`,"別名で保存できない");
    const old=saved(first);
    await add(62);ctrlS();
    await until("!saving&&!songChanged()","別名の後に上書きできない");
    assert.equal(saved(first),old);
    assert.equal(saved(second),await run("src"));

    run(`$("open").click()`);await dialog("ok",first);
    await until(`activeFile.path.endsWith("一曲目.theo")&&c.notes.length===2`,"開けない");
    await run(`$("recent").click()`);
    const recentRow = name => `[...$("recentRows").querySelectorAll(".recentOpen")].find(b=>b.textContent.includes("${name}.theo"))`;
    await until(`!!(${recentRow("二曲目")})`,"最近の曲に出ない");
    assert.match(await run(`${recentRow("一曲目")}.textContent`),/開いている曲/);
    assert.equal(await run(`${recentRow("二曲目")}.parentElement.querySelector(".recentListen").textContent`),"▶");
    await run(`${recentRow("二曲目")}.click()`);
    await until(`activeFile.path.endsWith("二曲目.theo")&&c.notes.length===3`,"最近の曲から開けない");

    // 前の版で作った曲を開き、弾いた小節を最後まで続け、一度で戻し、もう一度続けて保存して開き直す。
    const older=path.join(dir,"前の曲.theo"),longer=path.join(dir,"続きの曲.theo");
    fs.copyFileSync(path.join(__dirname,"old-song.theo"),older);
    fs.writeFileSync(longer,["tempo 120","meter 4/4","track Keys {",'  instrument "Piano"',"  mix 80 0 0 0","  clip part1 {","    bars 4",
      ...["C4 E4 G4","F4 A4 C5","A3 C4 E4","G3 B3 D4"].flatMap((c,i)=>c.split(" ").map(p=>"    at "+i+"/1 "+p+":1/1(vel=80)")),
      "  }","  at bar 1 use part1","}","track Bass {",'  instrument "Finger Bass"',"  mix 80 0 0 0","  clip part1 {","    bars 1",
      "    at 0/1 C2:1/4(vel=100)","    at 1/2 G2:1/4(vel=70)","  }","  at bar 1 use part1","}"].join("\n"));
    const notes="JSON.stringify(model.plan.notes.map(n=>[n.track,n.start,n.pitch,n.len,n.vel]))";
    const open=async(file,label)=>{
      run(`$("open").click()`);await dialog("ok",file);
      await until(`activeFile?.path.endsWith("${path.basename(file)}")&&!saving`,label);
    };
    await open(older,"前の版の曲を開けない");
    assert.deepEqual(await run("model.tracks.map(t=>t.name)"),["Lead","Beat","Harmony"]);
    assert.equal(await run("src"),saved(older));
    assert(JSON.parse(await run(notes)).some(n=>n[0]===2),"伴奏が読めない");
    await open(longer,"続きの曲を開けない");
    const start=await run(notes);
    await run("select(1,0)");
    const [y,from,to]=await run(`(()=>{const r=document.querySelector("#arr .ruler").getBoundingClientRect();
      return [r.y+12,r.x+trackWidth+barWidth*.05,r.x+trackWidth+barWidth*.95]})()`);
    const mouse=(type,x,buttons)=>send("Input.dispatchMouseEvent",{type,x,y,button:"left",buttons,clickCount:1});
    const pull=async()=>{
      await mouse("mousePressed",from,1);
      for(let i=1;i<=6;i++)await mouse("mouseMoved",from+(to-from)*i/6,1);
      await mouse("mouseReleased",to,0);
      await until(`!!$("continueBars")?.offsetWidth&&!$("continueBars").disabled`,"最後まで続けるボタンが出ない");
      const [x,yy]=await run(`(()=>{const r=$("continueBars").getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
      for(const type of ["mousePressed","mouseReleased"])await send("Input.dispatchMouseEvent",{type,x,y:yy,button:"left",buttons:type==="mousePressed"?1:0,clickCount:1});
      await until("model.plan.notes.filter(n=>n.track===1).length===8","最後まで続かない");
    };
    await pull();
    assert.deepEqual(JSON.parse(await run(notes)).filter(n=>n[0]===1).sort((a,b)=>a[1]-b[1]).map(n=>n[2]),[36,43,41,48,33,40,31,38]);
    send("Input.dispatchKeyEvent",{type:"rawKeyDown",modifiers:2,key:"z",code:"KeyZ",windowsVirtualKeyCode:90});
    await until(`${notes}===${JSON.stringify(start)}`,"一度の取り消しで戻らない");
    send("Input.dispatchKeyEvent",{type:"rawKeyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
    await wait(300);
    await pull();
    const after=await run(notes);
    ctrlS();
    await until("!saving&&!songChanged()","続けた曲を保存できない");
    assert.equal(saved(longer),await run("src"));
    await open(older,"別の曲へ移れない");
    await open(longer,"保存した曲を開き直せない");
    assert.equal(await run(notes),after);
    assert.deepEqual(alerts,[]);

    // 好きな曲のMIDIも、同じ「開く」から選べる。
    const midi=path.join(dir,"好きな曲.mid");
    fs.writeFileSync(midi,Buffer.from([77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,0,0,0,13,0,144,64,90,131,96,128,64,0,0,255,47,0]));
    run(`$("open").click()`);await dialog("ok",midi);
    await until(`$("title").value==="好きな曲"&&model.plan.notes[0]?.pitch===64`,"MIDIを開けない");
    assert.equal(await run("activeFile"),null);
    await open(older,"MIDIの後で曲を開けない");

    // WAVの保存をやめた時は、できたように見える知らせを出さない。名前を変えた時は、変えた名前を知らせる。
    const wav=path.join(dir,"渡す曲.wav");
    await run(`msg("");$("wav").click()`);
    assert.match(await dialog("cancel","",60),/^name=/);
    await until("window.savedAs===null","WAVの取り消しが画面に届かない");
    assert.doesNotMatch(await run(`$("status").textContent`),/wav/);
    await run(`$("wav").click()`);
    assert.match(await dialog("ok",wav,30),/^name=/,"二度目の書き出しで保存の画面が出ない");
    await until(`$("status").textContent.includes("渡す曲.wav")`,"選んだ名前を知らせない");
    for(let i=0;i<50&&!fs.existsSync(wav);i++)await wait(200);
    assert(fs.statSync(wav).size>1000);
    // 知らせの横のボタンで、保存したフォルダが開く。
    await run(`$("showExport").click()`);
    const folders=()=>cp.execFileSync("powershell",["-NoProfile","-Command","(New-Object -ComObject Shell.Application).Windows() | ForEach-Object { $_.Document.Folder.Self.Path }"]).toString();
    let shown=false;
    for(let i=0;i<20&&!shown;i++){await wait(500);shown=folders().includes(path.basename(dir))}
    assert(shown,"保存した場所が開かない　"+await run(`$("status").textContent`));
    assert.deepEqual(alerts,[]);
    console.log("Native save, cancel, overwrite, save as, open, recent, MIDI, older song and continue passed");
  }finally{
    socket?.close();
    app.kill();
    await wait(1500);
    try{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:500})}catch{}
  }
})().catch(e=>{console.error(e);process.exitCode=1});

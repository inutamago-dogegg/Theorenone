// A listening experiment is scoped to one placement. Only Apply updates the score.
function setupListening() {
  const box = $("listening");
  box.innerHTML = `
    <div id="listenHeader">
      <span id="listenScope"></span><div id="listenIdeas" role="group" aria-label="演奏の候補"></div>
      <details id="listenHistory" hidden><summary>適用履歴</summary><div></div></details>
      <button id="closeTrial" title="変更を破棄して閉じる">閉じる</button></div>
    <div id="firstSound">
      <div id="soundPads"></div>
      <div class="listenLine"><span id="padName"></span><button id="putFirst" disabled>クリップの先頭に追加</button></div>
    </div>
    <div id="soundExperiment">
      <div class="listenLine"><select id="listenKind" aria-label="変える要素"></select><output id="listenAmount"></output></div>
      <div id="listenPlot"><svg viewBox="0 0 280 80" preserveAspectRatio="none" aria-label="横は時間、縦は音の高さ"></svg><i hidden></i></div>
      <div id="listenTune"><input type="range" id="listenSlider" aria-label="変化の量">
      <div class="listenLine"><small id="listenLow"></small><small id="listenHigh"></small></div></div>
      <div id="listenMeaning"></div>
    </div>
    <div class="listenLine" id="listenButtons">
      <select id="listenMix" aria-label="聴くパート">
        <option value="all">全トラック</option><option value="solo">選択トラックのみ</option><option value="omit">選択トラック以外</option>
      </select>
      <button id="hearOriginal">変更前</button><button id="hearTrial">変更後</button><button id="endTrial" aria-label="試聴停止">■</button>
    </div>
    <div id="listenActions" hidden><button id="discardTrial">取り消す</button><button id="keepTrial" class="hot">このクリップに適用</button></div>
    <div id="listenStatus" role="status"></div>
    `;
  const slider = $("listenSlider"), kind = $("listenKind"), mix = $("listenMix");
  const plot = $("listenPlot"), status = $("listenStatus");
  const modes = {
    pitch: ["高さ", -12, 12, 0, "半音", "低く", "高く"],
    shift: ["鳴り始め", -8, 8, 0, "目盛", "前へ", "後ろへ"],
    length: ["伸ばす長さ", 25, 200, 100, "%", "短く", "長く"],
    velocity: ["打つ強さ", -48, 48, 0, "", "弱く", "強く"],
    upper: ["一番上の音", -12, 12, 0, "半音", "低く", "高く"],
    lower: ["一番下の音", -12, 12, 0, "半音", "低く", "高く"],
    spread: ["和音をずらす", -8, 8, 0, "目盛", "高音から", "低音から"],
  };
  const toggle = $("explore");
  let expanded = false;
  function show(active) {
    expanded = active && notes.length > 0 && original === null;
    toggle.hidden = !notes.length || original !== null;
    toggle.setAttribute("aria-expanded",String(expanded));
    box.hidden = original !== null || (!!notes.length && !expanded);
    $("listenHeader").hidden = !notes.length;
    if (!expanded) $("listenHistory").open = false;
  }
  function closeTrial() {
    discard();
    show(false);
    toggle.focus({preventScroll:true});
  }
  toggle.onclick = () => {
    if (expanded) return closeTrial();
    show(true);
    ideas();
    setupMode();
    revealNotes();
    box.scrollTop = 0;
  };
  $("closeTrial").onclick = closeTrial;
  box.addEventListener("keydown",e=>{
    if (e.key==="Escape" && expanded) {
      e.stopPropagation();
      closeTrial();
    }
  });
  box.dismiss = () => {
    if (expanded) { discard(); show(false); }
  };
  function revealNotes() {
    const roll=$("roll");
    const i=draft?.changed.keys().next().value ?? picked[0];
    if (!expanded || i==null || !roll.clientHeight) return;
    // Keep the full comparison in view if it fits, otherwise follow the first edit.
    const n=notes[i], other=draft?.changed.get(i) ?? n;
    let low=127, high=0;
    for (const j of picked) {
      const pitch=notes[j].pitch, after=draft?.changed.get(j)?.pitch ?? pitch;
      low=Math.min(low,pitch,after);
      high=Math.max(high,pitch,after);
    }
    if ((high-low+1)*20 > roll.clientHeight-25) {
      low=Math.min(n.pitch,other.pitch);
      high=Math.max(n.pitch,other.pitch);
    }
    const top=25+(127-high)*20, bottom=45+(127-low)*20;
    const x=54+n.start*zoom/960;
    if(top<roll.scrollTop+25 || bottom>roll.scrollTop+roll.clientHeight)
      roll.scrollTop=(top+bottom-roll.clientHeight-25)/2;
    if(x<roll.scrollLeft+54 || x>roll.scrollLeft+roll.clientWidth-20)
      roll.scrollLeft=x-80;
  }
  function ideas() {
    const chord = [...kind.options].some(o=>o.value==="spread");
    const choices = [
      ...(chord ? [["低音から順に","spread",1],["高音から順に","spread",-1]] : []),
      ...(drum ? [["強く打つ","velocity",24],["弱く打つ","velocity",-24]] : [["短く切る","length",50],["長く伸ばす","length",150]]),
      ["少し遅らせる","shift",1],["少し前に出す","shift",-1],
      ...(!drum ? [["高くする","pitch",2],["低くする","pitch",-2]] : [])
    ];
    const group = $("listenIdeas");
    group.replaceChildren();
    for(const [title,key,amount] of choices) {
      try { transform(amount,key); } catch { continue; }
      const button=document.createElement("button");
      button.textContent=title;
      button.dataset.mode=key;
      button.dataset.amount=amount;
      button.onclick=()=>{
        kind.value=key;
        if(mix.value==="omit") mix.value="all";
        setupMode(amount);
        if(draft) hear(true);
      };
      group.append(button);
      if(group.childElementCount===4) break;
    }
  }
  const unit = 120; // 1/32
  let place, selection, notes = [], picked = [], draft, first, auditioning = false;
  let drum, from = 0, span = 1;
  const saved = () => {
    try {
      const data = JSON.parse(localStorage.listeningHistory || "[]");
      return data.filter(x=>x && Object.hasOwn(modes,x.kind) && Number.isInteger(x.amount));
    } catch { return []; }
  };
  function history(add) {
    let items = saved();
    if (add) {
      items = [add,...items.filter(x=>x.kind !== add.kind || x.amount !== add.amount)].slice(0,12);
      try { localStorage.listeningHistory = JSON.stringify(items); }
      catch { notice("適用履歴を保存できませんでした"); }
    }
    const list = $("listenHistory").querySelector("div");
    list.replaceChildren();
    items.forEach(x=>{
      const entry = document.createElement("button");
      entry.textContent = x.title;
      entry.onclick = ()=>{
        if (!notes.length || ![...kind.options].some(opt=>opt.value===x.kind)) {
          status.textContent = "この設定は選択中の音に使えません";
          return;
        }
        $("listenHistory").open=false;
        if(mix.value==="omit") mix.value="all";
        kind.value = x.kind;
        setupMode(x.amount);
        if (draft) hear(true);
      };
      list.append(entry);
    });
    $("listenHistory").hidden = !items.length;
  }
  function pads() {
    const group = $("soundPads");
    group.replaceChildren();
    const entries = drum ? [["キック",36],["スネア",38],["ハット",42],["タム",45],["手拍子",39],["ライド",51]] :
      ["ド","レ","ミ","ファ","ソ","ラ","シ","ド"].map((s,i)=>[s,(tr.voice===3 ? 36 : 60)+[0,2,4,5,7,9,11,12][i]]);
    group.classList.toggle("hits",drum);
    entries.forEach(([name,pitch])=>{
      const pad = document.createElement("button");
      pad.textContent = name;
      pad.title = name+" "+label(pitch);
      pad.onclick = ()=>{
        first = pitch;
        for (const b of group.children) b.setAttribute("aria-pressed",b===pad);
        $("padName").textContent = name+"  "+label(pitch);
        $("putFirst").disabled = false;
        preview(pitch);
      };
      group.append(pad);
    });
  }
  function trialText(changed,extra) {
    if (p.section || p.blockEnd != null || p.holds || !Number.isInteger(p.bar))
      throw Error("この配置形式はピアノロールで編集してください");
    if (tr.vst?.freeze && tr.vst.freeze !== "-") throw Error("フリーズを解除してから試してください");
    const overrides = new Map((p.overrides??[]).map(x=>x.split("=")));
    const value = n => [n.start,n.pitch,n.len,n.vel,n.offsetMs??0,n.cents??0].join(":");
    for (const [i,n] of changed) overrides.set(notes[i].localKey,value(n));
    if (extra) {
      let i=0;
      while(overrides.has("extra"+i)) i++;
      overrides.set("extra"+i,value(extra));
    }
    const text = placeText({...p,overrides:[...overrides].map(([k,v])=>k+"="+v)},p.bar);
    const lines = model.lines.slice();
    if (p.implicit) lines.splice(p.row,0,"  "+text);
    else patch(lines,p.row,text);
    const source = lines.join("\n");
    protect(src,source);
    const song = parse(source);
    return {source, plan:song.plan};
  }
  function transform(amount, mode=kind.value) {
    const changed = new Map(), groups = new Map();
    for (const i of picked) {
      const n = notes[i];
      if (!groups.has(n.start)) groups.set(n.start,[]);
      groups.get(n.start).push(i);
    }
    for (const group of groups.values()) {
      group.sort((a,b)=>notes[a].pitch-notes[b].pitch);
      for (const [order,i] of group.entries()) {
        const n = {...notes[i]};
        switch(mode) {
          case "pitch": n.pitch+=amount; break;
          case "length": n.len=Math.max(1,Math.round(n.len*amount/100)); break;
          case "velocity": n.vel=clamp(n.vel+amount,1,127); break;
          case "shift": n.start+=amount*unit; break;
          case "upper": if(group.length<2 || i!==group.at(-1)) continue; n.pitch+=amount; break;
          case "lower": if(group.length<2 || order) continue; n.pitch+=amount; break;
          case "spread": n.start+=(amount>0?order:group.length-1-order)*Math.abs(amount)*unit; break;
        }
        if (n.start<0 || n.start>=(c.span??c.bars*model.bar) || n.pitch<0 || n.pitch>127)
          throw Error("配置の端か音域を超えます。動かす量を小さくしてください");
        if (["start","pitch","len","vel"].some(k=>n[k]!==notes[i][k])) changed.set(i,n);
      }
    }
    if (!changed.size) throw Error("音が変わりません。対象の音か変更量を変えてください");
    return changed;
  }
  function clearOverlay() {
    $("noteLayer")?.querySelectorAll(".listenOriginal").forEach(el=>el.classList.remove("listenOriginal"));
    $("noteLayer")?.querySelectorAll(".listenGhost").forEach(el=>el.remove());
  }
  function graph(changed = new Map()) {
    clearOverlay();
    const svg = plot.querySelector("svg");
    const targets = picked.map(i=>notes[i]);
    const all = targets.concat([...changed.values()]);
    if (!all.length) return;
    let low=127, high=0, end=0;
    from = Infinity;
    for (const n of all) {
      low=Math.min(low,n.pitch); high=Math.max(high,n.pitch);
      from=Math.min(from,n.start); end=Math.max(end,n.start+n.len);
    }
    from=Math.max(0,from-480);
    span=Math.max(1920,end-from+480);
    const rect=(n,base)=>{
      const x=280*(n.start-from)/span, y=36-(n.pitch-(low+high)/2)*Math.min(8,60/Math.max(1,high-low));
      const h=3+9*n.vel/127;
      return '<rect x="'+x+'" y="'+(y-h/2)+'" width="'+Math.max(2,280*n.len/span-1)+'" height="'+h+'" rx="2" class="'+(base?"previous":"candidate")+'"/>';
    };
    let html="";
    const stride=960*Math.max(1,Math.ceil(span/15360));
    for(let t=Math.ceil(from/stride)*stride;t<from+span;t+=stride) {
      const x=(t-from)*280/span;
      html+='<path d="M'+x+' 0v80" stroke="#537083" opacity=".45"/>';
    }
    if(changed.size) for (const n of targets.slice(0,512)) html+=rect(n,true);
    for(const i of picked.slice(0,512)) html+=rect(changed.get(i)??notes[i],false);
    svg.innerHTML=html;
    for (const [i,n] of changed) {
      $("noteLayer").children[i]?.classList.add("listenOriginal");
      const ghost=document.createElement("i");
      ghost.className="listenGhost";
      Object.assign(ghost.style,{left:54+n.start*zoom/960+"px",top:25+(127-n.pitch)*20+"px",
        width:Math.max(4,n.len*zoom/960)+"px",height:(4+14*n.vel/127)+"px"});
      $("noteLayer").append(ghost);
    }
  }
  function discard() {
    if (auditioning) stop();
    draft=null;
    clearOverlay();
    $("listenActions").hidden=true;
    status.textContent="";
  }
  function adjust() {
    discard();
    const amount=+slider.value, mode=modes[kind.value];
    for(const b of $("listenIdeas").children)
      b.setAttribute("aria-pressed",String(b.dataset.mode===kind.value && +b.dataset.amount===amount));
    $("listenAmount").textContent=(amount>0 && mode[3]===0?"+":"")+amount+mode[4];
    $("listenMeaning").textContent = {
      pitch:"",
      shift:"1目盛り＝32分音符",
      length:"",
      velocity:"太い線ほど強い音",
      upper:"和音の最高音のみ",
      lower:"和音の最低音のみ",
      spread:"各音の間隔は1目盛り＝32分音符"
    }[kind.value];
    try {
      if (amount===mode[3]) return graph();
      const changed=transform(amount);
      draft={...trialText(changed),changed};
      graph(changed);
      $("listenActions").hidden=false;
      status.textContent=changed.size+"音を変更（破線は変更前）";
      revealNotes();
    } catch(e) { graph(); status.textContent=e.message; }
    finally { $("hearTrial").disabled=!draft || mix.value==="omit"; }
  }
  function setupMode(amount) {
    const [,min,max,base,,lo,hi]=modes[kind.value];
    slider.min=min; slider.max=max; slider.value=amount??base;
    $("listenLow").textContent=lo;
    $("listenHigh").textContent=hi;
    adjust();
  }
  function hear(candidate) {
    const trial = candidate && draft && mix.value!=="omit";
    const plan=trial?draft.plan:model.plan;
    const include=n=>mix.value==="all" || (mix.value==="solo"?n.track===ti:n.track!==ti);
    const isolated={...plan,notes:plan.notes.filter(include),regions:plan.regions.filter(include)};
    const local = picked.length && picked.length < notes.length ? Math.max(0, picked.reduce((t,i)=>Math.min(t,notes[i].start),Infinity)-8*unit) : 0;
    const begin = Math.min(p.stop-1,Math.floor(p.start+p.factor*local));
    if (trial && !isolated.notes.some(n=>n.track===ti && n.start<p.stop && n.start+n.len>begin)) {
      stop();
      status.textContent="変更した音が鳴りません。ミュートやソロを確認してください";
      return;
    }
    if (!isolated.notes.some(n=>n.start<p.stop && n.start+n.len>begin) && !isolated.regions.length) {
      stop();
      status.textContent="この範囲には鳴る音がありません。対象とミュートを確認してください";
      return;
    }
    start({plan:isolated,begin,end:p.stop,name:trial?"変更後":"元の音"});
  }
  box.started=name=>{auditioning=true;status.textContent="試聴準備中　"+name;};
  box.ready=name=>{if(auditioning)status.textContent="試聴中　"+name+" ・ "+(name.startsWith("音色 ")? "全トラック":mix.selectedOptions[0].text);};
  box.stopped=()=>{
    if(auditioning) {
      auditioning=false;
      plot.querySelector("i").hidden=true;
      status.textContent=draft?draft.changed.size+"音を変更（破線は変更前）":"";
    }
  };
  box.clock=at=>{
    if(!auditioning) return;
    const ratio=((at-p.start)/p.factor-from)/span, cursor=plot.querySelector("i");
    cursor.hidden=ratio<0||ratio>1;
    cursor.style.left=ratio*100+"%";
  };
  box.sync=()=>{
    const nextSelection=JSON.stringify([selected,...noteGroup,original!==null]);
    if (place===p && selection===nextSelection) {
      if(expanded && draft) graph(draft.changed);
      return;
    }
    discard();
    place=p; selection=nextSelection;
    if(original!==null) return show(false);
    drum=voices[tr.voice]==="Drums" || model.patterns.some(x=>x.name===tr.apply && x.steps);
    notes=(p.overrides?p.clip:localNotes(p,()=>{})).notes;
    const selectedItems=new Set(selectedNotes());
    picked=notes.map((_,i)=>i).filter(i=>!selectedItems.size||selectedItems.has(c.notes[i]));
    $("listenScope").textContent=(tr.meta?.display_name || tr.name)+(notes.length?"　"+(selectedItems.size?"選択中 ":"")+picked.length+"音":"");
    show(expanded);
    $("firstSound").hidden=!!notes.length;
    $("hearOriginal").textContent=notes.length?"変更前":"再生";
    $("hearTrial").hidden=!notes.length;
    $("soundExperiment").hidden=!notes.length;
    $("listenButtons").hidden=!notes.length && !tr.performance?.length && !tr.regions?.length;
    mix.value="all";
    if (!notes.length) {
      first=null; pads();
      $("putFirst").disabled=true; $("padName").textContent="";
      $("hearTrial").disabled=true;
      return;
    }
    const chord = new Set(picked.map(i=>notes[i].start)).size < picked.length;
    const names=drum ? ["velocity","shift","length"] : chord ? Object.keys(modes) : ["pitch","shift","length","velocity"];
    kind.replaceChildren(...names.map(k=>new Option(modes[k][0],k)));
    if(expanded) { ideas(); setupMode(); }
  };
  click("putFirst",()=>{
    if(first==null || original!==null)return;
    try {
      const n={start:0,pitch:first,len:Math.min(480,c.span??model.bar),vel:90};
      if (update(trialText([],n).source))
        $("roll").scrollTop=25+(127-n.pitch)*20-$("roll").clientHeight/2;
    } catch(e) { status.textContent=e.message; }
  });
  kind.onchange=()=>setupMode();
  slider.oninput=adjust;
  slider.onchange=()=>{ if(draft && mix.value!=="omit") hear(true); };
  mix.onchange=()=>{
    $("hearTrial").disabled=!draft || mix.value==="omit";
    hear(!!draft);
  };
  click("hearOriginal",()=>hear(false));
  click("hearTrial",()=>hear(true));
  click("endTrial",stop);
  click("discardTrial",()=>setupMode());
  click("keepTrial",()=>{
    if(!draft || p!==place || original!==null)return;
    const item={kind:kind.value,amount:+slider.value,title:modes[kind.value][0]+" "+$("listenAmount").textContent};
    try {
      protect(src,draft.source);
      if(auditioning) stop();
      selected=-1;
      if(update(draft.source)) {
        history(item);
        show(false);
        notice("クリップに適用しました");
      }
    } catch(e) { status.textContent=e.message; }
  });
  history();
  box.sync();
}

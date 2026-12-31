// The keyboard writes notes directly. Listening experiments wait for Apply.
function setupListening() {
  const box = $("listening");
  box.innerHTML = `
    <div id="listenHeader">
      <span id="listenScope"></span><div id="listenIdeas" role="group" aria-label="演奏の候補"></div>
      <details id="listenHistory" hidden><summary>適用履歴</summary><div></div></details>
      <button id="closeTrial" title="変更を破棄して閉じる">閉じる</button></div>
    <div id="firstSound">
      <button id="lowerKeys" title="1オクターブ下げる (Z)">◀ Z</button>
      <div id="padView"><div id="soundPads"></div></div>
      <button id="higherKeys" title="1オクターブ上げる (X)">X ▶</button>
      <div class="listenLine"><button id="rest" title="音の長さだけ進む">休み</button><button id="placePlayed" class="hot" title="参考曲に合わせて弾いた音を、再生位置へ" hidden>弾いた音を置く</button>
        <label class="inputSwitch" title="鍵盤で弾いた音を曲に入れる"><input type="checkbox" id="playIn">弾いて入力</label></div>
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
      <button id="hearOriginal">変更前</button><button id="hearTrial">変更案</button><button id="endTrial" aria-label="試聴停止">■</button>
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
    spread: ["コードをずらす", -8, 8, 0, "目盛", "高音から", "低音から"],
  };
  const toggle = $("explore");
  let expanded = false;
  function show(active) {
    expanded = active && notes.length > 0 && original === null;
    toggle.hidden = !notes.length || original !== null;
    toggle.setAttribute("aria-expanded",String(expanded));
    box.hidden = false;
    $("firstSound").hidden = expanded;
    $("listening").classList.toggle("padsVisible", !expanded);
    $("listenHeader").hidden = $("soundExperiment").hidden = !expanded;
    $("listenButtons").hidden = !expanded;
    paintInput();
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
  box.tapMode=()=>{
    if (original!==null) {
      show(false);
      if (box.tap) box.syncPads();
    }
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
    if ((pitchRow(low)-pitchRow(high)+1)*rowHeight > roll.clientHeight-25) {
      low=Math.min(n.pitch,other.pitch);
      high=Math.max(n.pitch,other.pitch);
    }
    const top=25+pitchRow(high)*rowHeight, bottom=25+rowHeight+pitchRow(low)*rowHeight;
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
  let place, selection, notes = [], picked = [], draft, auditioning = false;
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
  const enabled=$("playIn"), rest=$("rest");
  enabled.checked=localStorage.playIn!=="off";
  let position=0, target, chord, writing=false, stepping=false;
  const entered=[];
  function canEnter(releasing = false) {
    return enabled.checked && (releasing || !PlayAlong.active()) && playable(releasing);
  }
  function playable(releasing=false) {
    return (releasing || !alternate?.reference) && !expanded && !showA && !listeningRange &&
      !$("editor").open;
  }
  function paintInput() {
    const keyboard=$("keyboardPlayIn");
    if(keyboard) keyboard.checked=enabled.checked;
    for(const el of document.querySelectorAll(".inputSwitch")) el.classList.toggle("on",canEnter());
    $("partHead")?.classList.toggle("armed",playing && canEnter());
    let line=$("stepHead");
    if(!line) {
      line=document.createElement("div");
      line.id="stepHead";
      $("grid").append(line);
    }
    rest.disabled=playing || !canEnter();
    // 再生位置がこのクリップより前なら、弾いた音はここへは入らない。
    line.hidden=rest.disabled || !stepping && !position && tick<p.start;
    // At the end of a clip the line stays inside the grid, where it can be scrolled to.
    line.style.left=54+position*zoom/960+"px";
    line.style.marginLeft=position>=(c.span??c.bars*model.bar) ? "-3px" : "";
  }
  box.paintInput=paintInput;
  function snapped(at,q=p) {
    let local=Math.max(0,(at-q.start)/q.factor);
    if(q.fill==="loop") local%=q.clip.span??q.clip.bars*model.bar;
    return Math.round(local/step())*step();
  }
  function resetInput(at) {
    chord=null;
    stepping=false;
    entered.length=0;
    if(!expanded && !auditioning) status.textContent="";
    position=at;
    paintInput();
  }
  function advance(at, reveal=true) {
    position=at;
    stepping=true;
    paintInput();
    if(reveal) followInputNotes(at,at);
  }
  box.moveInput=resetInput;
  box.seekInput=()=>resetInput(snapped(tick));
  box.inputPosition=()=>position;
  // 止めて弾いている途中なら、鳴らして確かめた後も、弾いた続きへ戻る。
  box.followInput=()=>{ if(!stepping) position=snapped(tick); paintInput(); };
  function syncInput() {
    const key=JSON.stringify([songIdentity,ti,pi,p.name,selected,...noteGroup,original!==null]);
    if(!writing && key!==target) {
      const items=selectedNotes();
      resetInput(items.length ? Math.max(...items.map(n=>n.start+n.len)) : snapped(tick));
    } else if(!writing && place!==p) {
      entered.length=0;
    }
    box.inputDraw=writing;
    target=key;
    writing=false;
    paintInput();
  }
  enabled.onchange=()=>{
    localStorage.playIn=enabled.checked?"on":"off";
    resetInput(position);
  };
  $("placePlayed").onclick=()=>PlayAlong.place();
  rest.onclick=()=>{
    if(chord || playing || !canEnter()) return;
    entered.push({start:position,rest:true});
    advance(position+inputLength());
  };
  box.entering=canEnter;
  box.backstep=()=>{
    if(!canEnter() || !entered.length) return false;
    if(entered.at(-1).rest) {
      advance(entered.pop().start);
      return true;
    }
    if(entered.at(-1).before!==past.at(-1)) return false;
    $("undo").click();
    followInputNotes(position,position,entered.filter(item=>item.start===position && item.pitch!=null).map(item=>item.pitch));
    return true;
  };
  box.writeVoice=(next,grouped=false,live=false)=>{
    if(next===src) return true;
    const before=src;
    writing=true;
    try {
      if(!update(next,!grouped,true)) return false;
      if(!grouped) {
        entered.push({before,voice:true,live});
        if(entered.length>100) entered.shift();
      }
      return true;
    } finally { writing=false; }
  };
  box.undoInput=next=>{
    const last=entered.findLast(item=>!item.rest);
    if(last?.voice && last.before===next) {
      entered.splice(entered.lastIndexOf(last),1);
      writing=true;
      return last.live;
    }
    while(entered.at(-1)?.rest) entered.pop();
    if(!entered.length || entered.at(-1).before!==next) return false;
    chord=null;
    position=entered.pop().start;
    writing=true;
    return true;
  };
  function insert(n) {
    // Clearing a note selection can rebuild the request field during update().
    const field=$("prompt");
    if(!field || field!==document.activeElement) return writeNote(n);
    const {value,selectionStart,selectionEnd,selectionDirection}=field;
    try {
      return writeNote(n);
    } finally {
      const next=$("prompt");
      if(next && next!==field) {
        next.value=value;
        next.focus({preventScroll:true});
        next.setSelectionRange(selectionStart,selectionEnd,selectionDirection);
      }
    }
  }
  function writeNote(n) {
    const end=n.start+n.len, span=c.span??c.bars*model.bar;
    let bars=c.bars;
    // 押したまま次のクリップへ入った音は、クリップを伸ばさずに鳴り終わりまで残す。
    const ringing=end>span && n.start<span && tr.places.some(q=>q!==p && (q.name===p.name ||
      q.start>=p.start && q.start<p.start+Math.ceil(end/model.bar)*model.bar*p.factor));
    if(end>span && !ringing) {
      if(tr.places.some(q=>q!==p && q.name===p.name)) {
        status.textContent="連動コピーのため伸ばせません。「連動を解除」を押してください。";
        return false;
      }
      bars=Math.max(bars,Math.ceil(end/model.bar));
      if(tr.places.some(q=>q!==p && q.start>=p.start && q.start<p.start+bars*model.bar*p.factor)) {
        status.textContent="後ろのクリップに重なるため伸ばせません。";
        return false;
      }
    }
    const lines=model.lines.slice(), voice=chosenVoice();
    const assigning=typeof soundPicker!=="undefined" && soundPicker.tryingBuiltin();
    if(assigning) soundPreview.assignBuiltin(lines,tr,voice);
    const local=onlyHere || p.overrides;
    if(local) {
      const text=overrideText([],null,[n]);
      if(p.implicit) lines.splice(p.row,0,"  "+text);
      else patch(lines,p.row,text);
    }
    if(c.generated && (!local || end>span))
      detachClip(lines,local?p.clip.notes:[...c.notes,n],bars);
    else {
      if(!local) lines.splice(c.end,0,"    "+noteText(n));
      if(end>span && !ringing) {
        if(c.span) patch(lines,c.spanRow,"");
        if(c.size==null) lines.splice(c.end,0,"    bars "+bars);
        else patch(lines,c.size,"bars "+bars);
      }
    }
    if(assigning) {
      try { parse(lines.join("\n")); }
      catch(e) { msg(e.message); return false; }
      const assignment=model.lines.slice();
      soundPreview.assignBuiltin(assignment,tr,voice);
      const remember=soundPicker.inputCallback();
      const previous=model.plan;
      if(!box.writeVoice(assignment.join("\n"),false,true)) return false;
      if(playing && previous!==model.plan) liveEffects.adopt(previous);
      remember();
      soundPicker.cancelInput();
    }
    const before=src;
    selected=-1;
    writing=true;
    try {
      // Keep the current audio pass intact. The key already sounds via preview().
      if(!update(lines.join("\n"),true,true)) return false;
      if(!playing) followInputNotes(n.start,chord?.end??end,[...(chord?.pitches??[]),n.pitch]);
      entered.push({before,start:n.start,pitch:n.pitch});
      if(entered.length>100) entered.shift();
      return true;
    } finally { writing=false; }
  }
  let lastPlayed=null, pickups=[], firstIn=null;
  function keepPickup() {
    const early=pickups, first=firstIn;
    pickups=[];
    firstIn=null;
    if(!early.length || !first) return;
    queueMicrotask(()=>{
      if(playing || showA || first.key!==[songIdentity,ti].join("/")) return;
      const beat=3840/model.plan.denominator, head=first.place, size=step()*p.factor;
      const notes=Pickup.lead(early,first.at,Math.max(960,beat)).map(n=>{
        const start=Math.min(head-size,head+Math.round((n.at-head)/size)*size);
        const local=n.at+model.bar*2, played=FeelModel.record(local,start+model.bar*2,size,null);
        return {start,pitch:n.pitch,vel:n.vel,len:Math.max(1,Math.round(speedTicks(n.ms))),...(played?{played}:{})};
      });
      if(!notes.length) return;
      const made=Pickup.write(src,model,ti,head,notes,songIdentity);
      if(!made) return msg("前のクリップに重なるため、頭より前に弾いた"+notes.length+"音は入れていません");
      const at=tick;
      if(!update(made.source,true,true)) return;
      select(ti,Math.max(0,tr.places.findIndex(q=>q.start===head+made.shift)),true);
      seek(at+made.shift,false);
      if(made.shift) msg("頭より前に弾いた"+notes.length+"音のために、曲の前に1小節足しました");
    });
  }
  // 曲の終わりに再生位置を置いて弾き始めたら、そこに新しいクリップを用意する。何も弾かずに止めたら片付ける。
  // 選んでいるクリップではなく、今鳴っている所のクリップへ入れる。何もない前の小節なら、そこに作る。
  function followClip(at) {
    if(Retake.active()) return;
    const slack=playing ? Math.max(step()*p.factor/2,.08/speed.seconds(1)) : 0;
    if(at>=p.start-slack && at<p.stop-slack) return;
    const there=tr.places.findIndex(q=>at>=q.start-slack && at<q.stop && !(q.stop-at<=slack && tr.places.some(o=>o.start===q.stop)));
    if(there>=0) return there!==pi && select(ti,there,true);
    clipEdit.toward(at,playing ? Infinity : model.bar);
  }
  // 止めている時に入れる所を、再生位置に合わせる。続けて入れている途中なら、弾いた続きのまま。
  box.toPlayhead=()=>{ if(!playing && !stepping && position===snapped(tick)) followClip(tick); };
  // 1音ずつ入れて次のクリップに届いたら、その中へ続ける。
  function stepOver() {
    const at=p.start+position*p.factor;
    const j=at<p.stop ? -1 : tr.places.findIndex(q=>q.name!==p.name && at>=q.start && at<q.stop);
    if(j<0) return;
    select(ti,j,true);
    advance(Math.round((at-p.start)/p.factor));
  }
  let atEnd=null;
  box.openEnd=()=>{
    atEnd=null;
    if(loop || !tick || tick<model.plan.end || !canEnter() || !model.plan.notes.length ||
      repeatSelection.range() || tr.places.some(q=>q.stop>tick)) return;
    const before=src, from=pi;
    clipEdit.make(ti,tick);
    if(src!==before) atEnd={before,made:src,from,song:songIdentity,track:ti,start:p.start};
  };
  function closeEnd() {
    if(!atEnd) return;
    queueMicrotask(()=>{
      if(playing || !atEnd) return;
      const {before,made,from,song,track,start}=atEnd, at=tick;
      atEnd=null;
      if(song===songIdentity && src!==made && !showA) {
        // 弾いた所より後ろの空いた小節は残さない。書き出した曲の終わりに無音が付かないように。
        const q=model.tracks[track]?.places.find(q=>q.start===start), k=q?.clip;
        const used=k && Math.max(0,...k.notes.map(n=>n.start+n.len)), bars=Math.ceil((used-120)/model.bar);
        if(!k || k.span || k.size==null || !used || bars<1 || bars>=k.bars) return;
        const lines=model.lines.slice();
        patch(lines,k.size,"bars "+bars);
        if(update(lines.join("\n"),false,true)) seek(at,false);
        return;
      }
      if(song!==songIdentity || src!==made || past.at(-1)!==before) return;
      if(update(past.pop(),false,true)) { select(ti,from,true); seek(at,false); }
    });
  }
  const speedTicks=ms=>timeline(model.plan).tick(ms/1000);
  // 押したままか、終わりまでの二小節に弾いた音があれば、まだ弾いている途中とみなす。
  box.stillPlaying=end=>canEnter() && (down.size>0 || lastPlayed!=null && lastPlayed>=end-2*model.bar);
  box.playIn=(pitch,vel,midi=false,typing=false,eventMs)=>{
    if(!playing && Retake.trailing()) return;
    repeatSelection.clear();
    const tap=box.tap;
    if(!tap && !playing && playable() && PlayAlong.active()) {
      const release=PlayAlong.press(pitch,vel,eventMs??performance.now());
      return ()=>release?.(performance.now());
    }
    if(!tap && !canEnter()) return;
    if(!tap) PlayAlong.clear();
    if(playing) stepping=false;
    // 聴こえていた位置を目盛りに合わせる。画面の再生位置は、音の遅れの分だけ先にある。
    const heard=playing && anchor!=null ? heardTick(eventMs) : null;
    if(!tap && heard!=null && ctx.currentTime>=anchor) followClip(Math.max(origin,heard));
    box.toPlayhead();
    if(!playing && stepping && !chord) stepOver();
    // 頭の音は少し早く弾きがち。半目盛りか0.08秒までの早さなら、最初の音として受け取る。
    // 弾き直しでは、音を入れる先のクリップがまだ曲に無いこともある。
    const q=tap?.place ?? p;
    const head=tap?.begin??p.start;
    const early=heard!=null && heard>=head-Math.max(step()*p.factor/2,.08/speed.seconds(1));
    if(playing && (anchor==null || (tick<head || ctx.currentTime<anchor) && !early)) {
      // 頭の前から始まる旋律なら、止めた時に前の小節へ入れる。
      if(!tap && heard!=null && !firstIn) {
        const note={at:heard,pitch,vel,down:performance.now(),ms:120};
        pickups.push(note);
        return ()=>{ note.ms=performance.now()-note.down; };
      }
      if(tap?.warm) return tap.warm(pitch,vel);
      if(!tap) status.textContent=anchor!=null && ctx.currentTime>=anchor ? "まだクリップの手前です。" : "再生が始まると、弾いた音が入ります。";
      return;
    }
    const limit=playing && loop && !tap ? SongTools.inputLimit(p,c) : Infinity;
    const rounded=playing ? Math.max(head-q.start,snapped(heard??tick,q)) : position;
    if(playing && !tap) {
      lastPlayed=tick;
      firstIn??={at:heard??tick,place:p.start,key:[songIdentity,ti].join("/")};
    }
    const start=rounded>=limit?SongTools.inputHead(p,limit):rounded;
    const written=pitch-(q.transpose??0);
    const n={start,pitch:q.invert==null?written:2*q.invert-written,vel,len:inputLength()};
    if(heard!=null) {
      const period=Number.isFinite(limit)?limit:q.fill==="loop"?(q.clip.span??q.clip.bars*model.bar):null;
      const local=(heard-q.start)/q.factor;
      const played=FeelModel.record(local,rounded,step(),period);
      if(played) n.played=played;
    }
    n.len=Math.min(n.len,limit-start);
    if(playing && (tap || midi || typing)) {
      const remaining=loop && !tap ? SongTools.loop()[1]-tick : Infinity;
      const at=tick, clip=[songIdentity,ti,pi].join("/"), factor=q.factor, clock=speed, time=ctx.currentTime;
      const duration=()=>{
        const elapsed=clock.tick(clock.seconds(at)+ctx.currentTime-time)-at;
        const held=Math.max(1,Math.round(Math.min(remaining,elapsed)/factor));
        return elapsed>=remaining && rounded<limit ? limit-start : Math.min(limit-start,held);
      };
      if(tap) return tap.press(n,duration,eventMs);
      return ()=>{
        if(!canEnter(true)) return;
        n.len=duration();
        if(clip===[songIdentity,ti,pi].join("/")) return insert(n);
        // 押している間に次のクリップへ移っていたら、弾き始めたクリップへ入れて戻る。
        const [song,track,place]=clip.split("/"), now=pi;
        if(!playing || song!==String(songIdentity) || +track!==ti || !tr.places[place]) return;
        select(ti,+place,true);
        insert(n);
        select(ti,now,true);
      };
    }
    if(!insert(n) || playing) return;
    const group=chord??={held:0,end:start+n.len,pitches:[]};
    group.pitches.push(n.pitch);
    group.held++;
    return ()=>{
      if(group!==chord || --group.held) return;
      chord=null;
      advance(group.end,false);
    };
  };
  function heardTick(eventMs) {
    if(!Number.isFinite(eventMs) || !playbackBus?.position) return null;
    const time=FeelModel.contextTime(ctx,eventMs);
    if(!Number.isFinite(time)) return null;
    if(time>=anchor) return playbackBus.position(time);
    const seconds=speed.seconds(playbackBus.position(anchor))+time-anchor;
    return seconds<0 ? seconds/speed.seconds(1) : speed.tick(seconds);
  }
  const pads=$("soundPads"), lower=$("lowerKeys"), higher=$("higherKeys");
  const down = new Set(), input = box.playIn;
  function notifyHeld() {
    document.dispatchEvent(new CustomEvent("chord-held",{detail:[...down].map(k=>k.pitch)}));
  }
  // 曲へ弾いている途中か。鳴らしながら弾いた時は止めるまで、止めて一音ずつ入れる時は3秒空くまで。
  let whilePlaying=false, steppedAt=-Infinity, dragging=false;
  for(const [type,on] of [["pointerdown",true],["pointerup",false],["pointercancel",false]])
    window.addEventListener(type,()=>{ dragging=on; },true);
  box.busy=()=>{
    return !!box.tap || dragging || down.size>0 || whilePlaying || performance.now()-steppedAt<3000;
  };
  box.playIn = (pitch,...args)=>{
    if(!box.tap && canEnter()) {
      if(playing) whilePlaying=true;
      else steppedAt=performance.now();
    }
    if(box.tap) return input(pitch,...args)??(()=>{});
    const key = {pitch};
    down.add(key);
    notifyHeld();
    const release = input(pitch,...args);
    key.end=()=>{
      if(!down.delete(key)) return;
      notifyHeld();
      release?.();
    };
    return key.end;
  };
  // 押したままの音を、そこまでの長さで曲に残す。
  box.letGo=()=>{
    if(box.tap) stop();
    for(const key of [...down]) key.end();
  };
  const octaves=new Map(), opened=new Set(), held=new Map();
  // 初めて開いたパートに音があれば、その音を一番多く弾ける高さから始める。
  function usualOctave(usual) {
    const pitches=model.plan.notes.filter(n=>n.track===ti).map(n=>n.pitch);
    if(!pitches.length) return usual;
    const within=(from,keys)=>pitches.filter(n=>n>=from && n<from+keys).length;
    const fit=from=>[within(from,25),within(from,13),-Math.abs(from-usual)];
    const higher=(a,b)=>{ const i=a.findIndex((v,i)=>v!==b[i]); return i>=0 && a[i]>b[i]; };
    return Array.from({length:9},(_,i)=>12*(i+1)).reduce((best,from)=>higher(fit(from),fit(best)) ? from : best,usual);
  }
  let song, base, drums;
  function release(code,tap=false) {
    const pad=held.get(code);
    if(!pad) return;
    held.delete(code);
    if(![...held.values()].includes(pad)) pad.removeAttribute("aria-pressed");
    if(![...held.values()].some(p=>p.dataset.pitch===pad.dataset.pitch))
      $("grid").querySelectorAll(".pitch")[pitchRow(+pad.dataset.pitch-gridShift())]?.classList.remove("pressed");
    const pending=liveKeys.get(code);
    if(tap && pending && !pending.node) pending.tap=true;
    releaseKey(code);
  }
  function silence() {
    for(const code of held.keys()) release(code);
  }
  let watching;
  function watch() {
    watching=null;
    if(!held.size) return;
    if(!playable() || document.querySelector("dialog[open]:not(.docked)") || !shown() && !mixing())
      return silence();
    watching=requestAnimationFrame(watch);
  }
  let typedVel=96;
  function press(code,pad,event) {
    const typed=!code.startsWith("pad"), vel=typed ? Math.min(127,typedVel+(event.shiftKey ? 30 : 0)) : 96;
    const eventMs=FeelModel.eventTime(event);
    if(held.has(code) || soundPicker.blocked()) return;
    const pitch=Number(pad.dataset.pitch), pending={};
    if(!watching) watching=requestAnimationFrame(watch);
    held.set(code,pad);
    pad.setAttribute("aria-pressed","true");
    $("grid").querySelectorAll(".pitch")[pitchRow(pitch-gridShift())]?.classList.add("pressed");
    liveKeys.set(code,pending);
    if(!box.tap) preview(pitch,vel,{key:code,pending},0,chosenVoice());
    if(shown()) pending.release=box.playIn(pitch,vel,false,typed,eventMs);
  }
  window.addEventListener("blur",silence);
  window.addEventListener("keyup",e=>release(e.code,true),true);
  document.addEventListener("visibilitychange",()=>{ if(document.hidden) silence(); });
  // ミキサーとエフェクトの画面では、触っている音を弾いて確かめるだけ。マス目が見えないので、曲には入れない。
  const shown=()=>!!pads.getClientRects().length;
  const mixing=()=>document.body.classList.contains("mixView") || liveEffects.visible();
  // K の右も続けて弾ける。旋律は1オクターブに収まらないことが多い。
  const pianoCodes=[..."AWSEDFTGYHUJKOLP"].map(key=>"Key"+key).concat("Semicolon","Quote");
  // 右端のキーの文字は、日本語の配列では「:」。違う配列なら、分かった時に書き換える。
  let quoteKey=":";
  navigator.keyboard?.getLayoutMap?.().then(map=>{
    quoteKey=map.get("Quote") ?? quoteKey;
    const hint=pads.querySelector('[data-code="Quote"] small');
    if(hint) hint.textContent=quoteKey;
  }).catch(()=>{});
  box.typePlay=e=>{
    if(primaryModifier(e) || e.altKey || e.metaKey || !/^(Key[A-Z]|Semicolon|Quote)$/.test(e.code) ||
       e.target.isContentEditable || e.target.closest?.("input:not([type=range],[type=checkbox]),textarea,[role=textbox]") || e.target.matches?.("select") && e.target!==pressedControl ||
       document.querySelector("dialog[open]:not(.docked)") || !playable() ||
       !shown() && !mixing() || shortcutTarget(e)) return false;
    const move=!drums && (e.code==="KeyZ" ? lower : e.code==="KeyX" ? higher : null);
    // 高さや強さを切り替えるキーは、Shift と一緒なら別の操作に譲る。
    if(e.shiftKey && /^Key[ZXCV]$/.test(e.code)) return false;
    if(e.code==="KeyC" || e.code==="KeyV") {
      e.preventDefault();
      typedVel=Math.max(16,Math.min(127,typedVel+(e.code==="KeyV" ? 20 : -20)));
      msg("弾く強さ "+typedVel);
      return true;
    }
    const pad=pads.querySelector('[data-code="'+e.code+'"]');
    if(!move && !pad) return false;
    e.preventDefault();
    if(!e.repeat && !pad?.disabled) {
      if(move) move.click();
      else press(e.code,pad,e);
    }
    return true;
  };
  function shift(amount) {
    octaves.set(ti,base+amount);
    box.syncPads();
    $("roll").scrollTop=(127-base-12+gridShift())*rowHeight-($("roll").clientHeight-25)/2;
    paintParts();
  }
  lower.onclick=()=>shift(-12);
  higher.onclick=()=>shift(12);
  // まだ音のないパートは、窓を縮めても下の鍵盤と同じ高さが見えるように、下の端を保つ。
  let rollHeight=0;
  new ResizeObserver(()=>{
    const now=$("roll").clientHeight, before=rollHeight;
    rollHeight=now;
    if(before>25 && now>25 && before!==now && !gridNotes?.length && !drums) $("roll").scrollTop+=before-now;
  }).observe($("roll"));
  box.syncPads=()=>{
    if(song!==songIdentity) {
      song=songIdentity;
      octaves.clear();
      opened.clear();
    }
    const voice=chosenVoice();
    drums=drumVoice(voice) || (voice===tr.voice && drumTrack(tr));
    const usual=voice===3 || (voice>=45 && voice<=52) ? 36 : 60;
    if(!drums && !opened.has(ti)) {
      opened.add(ti);
      const found=usualOctave(usual);
      if(found!==usual) octaves.set(ti,found);
    }
    base=octaves.get(ti) ?? usual;
    // 音のないパートで低い楽器を選んだら、マス目も鍵盤と同じ高さを見せる。
    const last=(pads.dataset.layout ?? "").split("/");
    if(!drums && last[0]===String(song) && last[1]===String(ti) && (last[3]!==String(base) || last[5]!==String(gridShift())) &&
      !gridNotes.length && $("roll").clientHeight>25)
      $("roll").scrollTop=(129-base+gridShift())*rowHeight-($("roll").clientHeight-25);
    const layout=[song,ti,drums,base,!!externalKit(),gridShift()].join("/");
    if(pads.dataset.layout===layout) return;
    pads.dataset.layout=layout;
    pads.replaceChildren();
    lower.hidden=higher.hidden=drums;
    lower.disabled=base===0;
    higher.disabled=base===120;
    pads.classList.toggle("hits",drums);
    const whites=[0,2,4,5,7,9,11];
    const entries=drums ? drumPads.map(([name,pitch])=>[externalKit()?label(pitch):name,pitch]) :
      Array.from({length:25},(_,i)=>[["ド","レ","ミ","ファ","ソ","ラ","シ"][whites.indexOf(i%12)],base+i])
        .sort(([a],[b])=>Number(!a)-Number(!b));
    entries.forEach(([name,pitch],i)=>{
      const pad=document.createElement("button");
      const letter=drums ? "ASDFGHJK"[i] : ({Semicolon:";",Quote:quoteKey})[pianoCodes[pitch-base]] ?? pianoCodes[pitch-base]?.slice(3);
      pad.dataset.pitch=pitch;
      pad.disabled=pitch>127;
      pad.title=drums ? name : label(pitch);
      pad.setAttribute("aria-label",pad.title);
      if(!name) {
        pad.className="sharp";
        const pos=whites.filter(n=>n<pitch%12).length+(pitch-base>=12 ? 7 : 0);
        pad.style.left=pos*100/15+"%";
      }
      if(letter) {
        pad.dataset.code=drums ? "Key"+letter : pianoCodes[pitch-base];
        const hint=document.createElement("small");
        hint.setAttribute("aria-hidden","true");
        hint.textContent=letter;
        pad.append(hint);
      }
      if(name) pad.append((drums ? name.replace(/(?<=.)ハット/,"\u200bハット") : name)+(!drums && pitch%12===0 ? Math.floor(pitch/12)-1 : ""));
      pad.onpointerdown=e=>{
        if(e.button!==0 || pad.disabled) return;
        pad.setPointerCapture(e.pointerId);
        press("pad"+e.pointerId,pad,e);
      };
      pad.onlostpointercapture=e=>release("pad"+e.pointerId,true);
      pad.onclick=e=>{
        if(e.detail || soundPicker.blocked()) return;
        const eventMs=FeelModel.eventTime(e);
        if(!box.tap) preview(pitch,96,null,0,chosenVoice());
        box.playIn(pitch,96,false,false,eventMs)?.();
      };
      pads.append(pad);
    });
  };
  function trialText(changed) {
    const base=stepScore(), p=base.tracks[ti].places[pi];
    if (p.section || p.blockEnd != null || p.holds || !Number.isInteger(p.bar))
      throw Error("この配置形式はピアノロールで編集してください");
    if (tr.vst?.freeze && tr.vst.freeze !== "-") throw Error("フリーズを解除してから試してください");
    const overrides = new Map((p.overrides??[]).map(x=>x.split("=")));
    const value = n => [n.start,n.pitch,n.len,n.vel,n.offsetMs??0,n.cents??0,...(n.played?[n.played]:[])].join(":");
    for (const [i,n] of changed) overrides.set(notes[i].localKey,value(n));
    const text = placeText({...p,overrides:[...overrides].map(([k,v])=>k+"="+v)},p.bar);
    const lines = base.lines.slice();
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
      Object.assign(ghost.style,{left:54+n.start*zoom/960+"px",top:25+pitchRow(n.pitch)*rowHeight+"px",
        width:drumRows?step()*zoom/960:Math.max(4,n.len*zoom/960)+"px",height:Math.max(1,(rowHeight-1)*(.22+.74*n.vel/127))+"px"});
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
      upper:"コードの最高音のみ",
      lower:"コードの最低音のみ",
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
    start({plan:isolated,begin,end:p.stop,name:trial?"変更案":"変更前"});
  }
  box.started=name=>{auditioning=true;status.textContent="試聴準備中　"+name;};
  box.ready=name=>{if(auditioning)status.textContent="試聴中　"+name+" ・ "+(name.startsWith("音色 ")? "全トラック":mix.selectedOptions[0].text);};
  box.stopped=()=>{
    if(playing) { keepPickup(); closeEnd(); }
    lastPlayed=null;
    whilePlaying=false;
    if(typeof NoteTools!=="undefined") NoteTools.silence();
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
    syncInput();
    const nextSelection=JSON.stringify([selected,...noteGroup,original!==null]);
    if (place===p && selection===nextSelection) {
      if(expanded && draft) graph(draft.changed);
      return;
    }
    discard();
    if(typeof NoteTools!=="undefined") NoteTools.silence();
    place=p; selection=nextSelection;
    if(original!==null) { box.syncPads(); return show(false); }
    drum=drumTrack(tr);
    const entry=gridClip===c ? p : stepScore().tracks[ti].places[pi];
    notes=(entry.overrides?entry.clip:localNotes(entry,()=>{})).notes;
    const selectedItems=new Set(selectedNotes());
    picked=notes.map((_,i)=>i).filter(i=>!selectedItems.size||selectedItems.has(gridNotes[i]));
    $("listenScope").textContent=trackLabel(tr)+(notes.length?"　"+(selectedItems.size?"選択中 ":"")+picked.length+"音":"");
    show(expanded);
    box.syncPads();
    $("hearOriginal").textContent=notes.length?"変更前":"再生";
    $("hearTrial").hidden=!notes.length;
    mix.value="all";
    if (!notes.length) {
      $("hearTrial").disabled=true;
      return;
    }
    const chord = new Set(picked.map(i=>notes[i].start)).size < picked.length;
    const names=drum ? ["velocity","shift","length"] : chord ? Object.keys(modes) : ["pitch","shift","length","velocity"];
    kind.replaceChildren(...names.map(k=>new Option(modes[k][0],k)));
    if(expanded) { ideas(); setupMode(); }
  };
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

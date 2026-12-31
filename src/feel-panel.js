const FeelPanel = (() => {
  let active, view, root, extra = [], frame, busy, pending, gesture, lastTyped;
  const key = r => r.ti+"/"+r.pi;
  const refs = () => [{ti,pi},...extra];
  const chosen = () => refs().map(key).join(",");
  const mixed = (rows,k) => rows.some(r=>JSON.stringify(r.values[k])!==JSON.stringify(rows[0].values[k]));
  function state(s) {
    const rows = s.refs.map(r=>FeelModel.read(s,r));
    const played = rows.filter(r=>r.hasPlayed);
    const values = {...rows[0].values,tight:played[0]?.values.tight ?? 100};
    return {rows,values,played:!!played.length,
      mixed:k=>mixed(k==="tight" ? played : rows,k)};
  }
  function reason(err) {
    return err.code==="EMPTY" ? "クリップを選んでください" :
      err.code==="LOCKED" ? "このクリップは変更できません。別のクリップを選んでください" :
      err.code==="NO_NOTES" ? "音の入ったクリップを選んでください" :
      "試聴できません。クリップを選び直してください";
  }
  function valid(a) {
    return active===a && a.s.source===src && a.s.song===model && a.selection===chosen() &&
      a.ticket===generation && a.live===playing && !alternate && !listeningRange &&
      !audition && !showA && !hardware && (!a.button || (a.button.isConnected && $("studio").open));
  }
  function begin(targets,button) {
    end(false);
    if (typeof soundPicker!=="undefined") soundPicker.cancelInput();
    soundPreview.cancel();
    liveEffects.finishComparison();
    if (alternate || listeningRange) stop();
    $("waveform")?.stopReference?.();
    if (audition) { audition.stop(); audition=null; }
    $("listening")?.dismiss?.();
    if (showA && takeRail.active) takeRail.endPreview();
    else if (showA) compare(false);
    if (hardware) throw Error();
    const s = button ? {song:model,source:src,refs:targets} : FeelModel.open(src,targets,model);
    if (!button) state(s);
    unlock();
    const a = active = {s,selection:chosen(),live:playing,ticket:generation,version:0,button};
    a.watch = setInterval(()=>{ if (!valid(a) && active===a) end(false); },40);
  }
  function fail(a,error) {
    if (active!==a) return;
    end(false);
    msg(reason(error));
  }
  function listen(patch) {
    const a = active;
    if (!a || !valid(a)) return end(false);
    a.patch=patch;
    a.version++;
    a.resolve?.();
    const promise = new Promise(resolve=>a.resolve=resolve);
    if (!frame) frame=requestAnimationFrame(flush);
    return promise;
  }
  function flush() {
    frame=null;
    const a=active;
    if (!a || !valid(a)) return end(false);
    const version=a.version, done=a.resolve;
    const current=()=>valid(a) && version===a.version;
    try {
      const result=a.button ? parse(a.patch) : FeelModel.preview(a.s,a.patch);
      if (result.boxes) show(a,result.boxes);
      const plan=liveEffects.plan(result.plan);
      pending=async ()=>{
        try {
          if (!current()) return;
          const input=await liveEffects.prepare(plan);
          if (!current()) return;
          if (a.live) {
            liveEffects.audition(plan,input,ok=>{
              if (!ok && current()) fail(a,Error());
              done();
            },current,()=>{if(current()) fail(a,Error());});
            return;
          }
          const r=a.s.refs[0], q=result.tracks?.[r.ti].places[r.pi] ?? a.s.song.tracks[r.ti].places[r.pi];
          const node=await soundPreview.loopClip(input,...(typeof SongTools==="undefined" ? [q.start,q.stop] : SongTools.hearing(q)),current,()=>ctx.currentTime-(a.start??ctx.currentTime));
          if (!current()) return node?.stop();
          a.start??=ctx.currentTime;
          a.node?.stop();
          a.node=node;
          done();
        } catch(e) { if(current()) fail(a,e); }
      };
      drain();
    } catch(e) { fail(a,e); }
  }
  async function drain() {
    if (busy) return;
    busy=true;
    try {
      while (pending) {
        const job=pending;
        pending=null;
        await job();
      }
    } finally { busy=false; }
  }
  async function end(commit) {
    const a=active;
    if (!a) return;
    const save=commit && valid(a) && !a.button && a.patch;
    const typed=gesture && gesture.id==null ? gesture.f : null, earlier=src;
    active=gesture=pending=null;
    clearInterval(a.watch);
    if (frame) cancelAnimationFrame(frame);
    frame=null;
    a.resolve?.();
    a.node?.stop();
    if (a.live) liveEffects.audition(null);
    if (a.button) {
      a.button.setAttribute("aria-pressed","false");
      a.button.textContent="聴く";
    }
    if (a.boxes) show(a,null);
    try {
      if (save) {
        const next=FeelModel.write(a.s,a.patch);
        if (next!==src && update(next,true,true)) {
          // 矢印キーで続けて動かした分は、一回で元に戻せるようにまとめる。
          if (typed && lastTyped?.f===typed && lastTyped.src===earlier && Date.now()-lastTyped.at<1500) past.pop();
          lastTyped=typed && {f:typed,src,at:Date.now()};
          if (a.live) liveEffects.adopt(a.s.song.plan);
          extra=a.s.refs.slice(1);
          for (const r of extra) songLanes.box(r.ti,r.pi)?.classList.add("feelSelected");
        }
      }
    } catch(e) { msg(reason(e)); }
    sync();
  }
  function transform(next,button) {
    try {
      if (active?.button!==button) begin([{ti,pi}],button);
      button.setAttribute("aria-pressed","true");
      button.textContent="試聴を止める";
      listen(next);
    } catch(e) { fail(active,e); }
  }

  function show(a,boxes) {
    a.boxes=boxes;
    if (model!==a.s.song) return;
    for (const r of a.s.refs) {
      const list=boxes?.get(key(r));
      if (!boxes || list) songLanes.preview(r,list);
    }
    if (view?.song===a.s.song) render(boxes?.get(key(view.r)) ?? view.base);
  }
  function paint(layer,song,r,notes,unit) {
    // piano() keeps unchanged notes, so take off the last placement's feel first.
    for (const old of view?.original ?? []) if (old) Object.assign(old.el.style,old.style);
    if (view && (key(view.r)!==key(r) || view.song!==song)) {
      if (root && !$("feelList").hidden) hide(false,false);
      if (active && !valid(active)) end(false);
      clearExtra();
    }
    let base;
    const q=song.tracks[r.ti]?.places[r.pi];
    const unchanged=q?.clip && !q.bounce && !q.scatter && !q.feelMap && !notes.some(n=>n.offsetMs) &&
      ((q.tight??100)===100 || !notes.some(n=>n.played));
    try { base=unchanged ? notes : FeelModel.boxes(song,r); } catch { view=null; sync(); return; }
    view={layer,song,r,notes,unit,base,original:[]};
    const preview=active?.boxes?.get(key(r));
    if (preview || base!==notes) render(preview ?? base);
    if (!active) sync();
  }
  function render(boxes) {
    const {layer,notes,unit,original}=view;
    notes.forEach((n,i)=>{
      const b=boxes?.[i];
      if (!b) return;
      if (!original[i] && !b.muted && b.start===n.start && b.len===n.len) return;
      const el=layer.children[i];
      if (!el) return;
      original[i]??={el,style:{width:el.style.width,opacity:el.style.opacity,translate:el.style.translate}};
      const old=original[i].style;
      el.style.translate=b.start===n.start ? old.translate : (b.start-n.start)*unit+"px";
      // 打音の幅は一マス分のまま。鳴る長さでは細すぎて、見えず、つかめない。
      el.style.width=drumRows || b.len===n.len && b.start===n.start ? old.width : Math.max(4,b.len*unit)+"px";
      el.style.opacity=b.muted ? ".35" : old.opacity;
    });
  }
  function clearExtra() {
    for (const r of extra) songLanes.box(r.ti,r.pi)?.classList.remove("feelSelected");
    extra=[];
  }
  function sync() {
    if (!root || root.hidden || active) return;
    let info, error="";
    try {
      if (hardware) error="通常の再生でお試しください";
      else if (!p) error="クリップを選んでください";
      else if (showA) error="ノリを選ぶと「B 変更案」に切り替わります";
      else info=state(FeelModel.open(src,refs(),model));
    } catch(e) { error=reason(e); }
    $("feelReason").textContent=error;
    for (const el of root.querySelectorAll("input,button,select")) el.disabled=!!error && !showA;
    $("feelOld").replaceChildren();
    if (!info) {
      for (const k of ["tight","bounce","scatter","division"]) $("mixed_"+k).textContent="";
      $("feelTake").textContent="なし";
      return;
    }
    const {values:v,played,mixed,rows}=info;
    for (const k of ["tight","bounce","scatter","division"]) {
      const f=$("feel_"+k);
      f.value=v[k];
      $("mixed_"+k).textContent=mixed(k) ? "混在" : "";
      if(k!=="division") describe(f);
    }
    $("feel_tight").disabled=!played;
    $("feel_tight").title=played ? "" : "再生しながら弾いた音をそろえます";
    const silent=rows.every(r=>!r.values.scatter);
    $("feelRoll").disabled=silent;
    $("feelRoll").title=silent ? "先に「ばらつき」を上げてください" : "";
    $("feelTake").textContent=mixed("take") ? "混在" : v.take ? v.take.borrow.replace("/","・")+"（取得時のノリ）" : "なし";
    $("feelTake").title=$("feelTake").textContent;
    const legacy=$("feelOld");
    for (const [k,keys,name] of [
      ["quantize",["quantize"],"以前の音のそろえ方"],["swing",["swing"],"以前のはねる（8分）"],
      ["groove",["groove","blend"],"借りたノリとその強さ"],["jitter",["timing","strength","duration","seed"],"以前の揺れと散り方"]
    ]) {
      const group=rows.map(r=>keys.map(x=>r.legacy[x]));
      if (!group.some(g=>g.some(x=>x!=null))) continue;
      if (!legacy.childNodes.length) legacy.append("以前の設定　");
      const button=document.createElement("button");
      const different=group.some(g=>JSON.stringify(g)!==JSON.stringify(group[0]));
      const note={3840:"全音符",1920:"二分音符",960:"四分音符",480:"八分音符",320:"八分三連",240:"十六分音符",160:"十六分三連",120:"三十二分音符"};
      const detail=different ? "（混在）" : k==="quantize" ? "（"+(note[group[0][0]]??"独自")+"）" : "";
      button.textContent=name+detail+"を外す";
      button.onclick=()=>apply({clearLegacy:[k]});
      legacy.append(button);
    }
  }
  function describe(f) {
    paintFader(f);
    const ends=f.dataset.ends.split("/");
    f.setAttribute("aria-valuetext",+f.value===0 ? ends[0] : +f.value===100 ? ends[1] :
      +f.value<40 ? ends[0]+"寄り" : +f.value>60 ? ends[1]+"寄り" : "中ほど");
  }
  function startEdit() {
    try { begin(refs()); return true; }
    catch(e) { msg(reason(e)); sync(); return false; }
  }
  function apply(patch) {
    if (!startEdit()) return;
    active.patch=patch;
    end(true);
  }
  function borrow() {
    const list=$("feelList");
    if (!list.hidden) return hide();
    const items=[{name:"なし"}];
    model.tracks.forEach((t,i)=>t.clips.forEach((c,j)=>{
      if (c.notes.length) items.push({name:trackLabel(t)+"・"+c.name,i,j});
    }));
    let index=-1, first=-1;
    function draw() {
      const from=Math.max(0,Math.floor(list.scrollTop/30)-4);
      if (from===first) return;
      first=from;
      const space=document.createElement("div");
      space.style.height=items.length*30+"px";
      space.style.position="relative";
      items.slice(from,from+16).forEach((item,k)=>{
        const row=document.createElement("div"), at=from+k;
        row.setAttribute("role","option");
        row.id="feelOption"+at;
        row.dataset.index=at;
        row.style.top=at*30+"px";
        row.textContent=row.title=item.name;
        row.setAttribute("aria-selected",String(at===index));
        space.append(row);
      });
      list.replaceChildren(space);
    }
    function choose(at) {
      if (at===index && active) return;
      if (!active && !startEdit()) return;
      try {
        const item=items[at];
        const take=at ? FeelModel.capture(active.s,item.i,item.j) : null;
        $("feelOption"+index)?.setAttribute("aria-selected","false");
        index=at;
        $("feelOption"+at)?.setAttribute("aria-selected","true");
        list.setAttribute("aria-activedescendant","feelOption"+at);
        listen({take});
      } catch(e) { fail(active,e); }
    }
    list.hidden=false;
    $("feelTake").setAttribute("aria-expanded","true");
    list.scrollTop=0;
    draw();
    list.focus({preventScroll:true});
    list.onscroll=draw;
    list.onpointerover=e=>{
      if(e.target.dataset.index!=null) choose(+e.target.dataset.index);
    };
    list.onpointerleave=()=>{
      $("feelOption"+index)?.setAttribute("aria-selected","false");
      list.removeAttribute("aria-activedescendant");
      index=-1;
      end(false);
    };
    list.onclick=e=>{
      if(e.target.dataset.index==null) return;
      choose(+e.target.dataset.index);
      hide(true);
    };
    list.onkeydown=e=>{
      if (!["ArrowUp","ArrowDown","Enter"," "].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.key.startsWith("Arrow")) {
        if(index>=0) { choose(index); hide(true); }
        return;
      }
      const at=Math.max(0,Math.min(items.length-1,index+(e.key==="ArrowUp"?-1:1)));
      if (at*30<list.scrollTop) list.scrollTop=at*30;
      if ((at+1)*30>list.scrollTop+list.clientHeight) list.scrollTop=(at+1)*30-list.clientHeight;
      draw();
      choose(at);
    };
    list.onblur=()=>{ if (!list.hidden) hide(false,false); };
  }
  function hide(commit=false,focus=true) {
    const list=$("feelList");
    list.hidden=true;
    $("feelTake").setAttribute("aria-expanded","false");
    list.removeAttribute("aria-activedescendant");
    list.replaceChildren();
    list.onscroll=list.onpointerover=list.onpointerleave=list.onclick=list.onkeydown=list.onblur=null;
    end(commit);
    if (focus) $("feelTake").focus({preventScroll:true});
  }
  function slider(k,name,left,right,other="") {
    return '<div><div class="feelHead"><label for="feel_'+k+'">'+name+'</label> <span id="mixed_'+k+'"></span>'+other+
      '</div><div class="feelRange">'+left+'<input type="range" min="0" max="100" id="feel_'+k+
      '" aria-label="'+name+'" data-ends="'+left+'/'+right+'">'+right+'</div></div>';
  }
  function bind() {
    const tools=$("feel").closest(".tools"), bar=document.createElement("div");
    bar.className="feelBar";
    bar.append(...tools.childNodes);
    root=document.createElement("div");
    root.hidden=true;
    root.id="feelPanel";
    tools.append(bar,root);
    tools.classList.add("feelTools");
    const sheet=document.createElement("style");
    sheet.textContent=`
      body .tools.feelTools {display:block;min-width:0;padding:0;overflow:hidden}
      .feelBar {display:flex;align-items:center;gap:2px;padding-inline:0 10px;flex-wrap:wrap;min-height:39px}
      .feelBar #part {min-width:0;overflow:hidden;text-overflow:ellipsis}
      .feelBar button,.feelBar select {flex-shrink:0}
      @media(max-width:1150px){.feelBar {font-size:12px;padding-inline:0 3px;gap:1px}
        body .feelBar :is(button,select) {font-size:12px;padding-inline:2px}}
      /* 「弾き方」が出る前から場所を取り、最初の一音で折り返してマス目が動かないようにする。 */
      .feelBar #explore[hidden] {display:inline-block;visibility:hidden}
      @media(max-width:1500px){.feelBar #explore span {display:none}}
      @media(max-width:1400px){body .feelBar #workspace button {padding-inline:8px} body .feelBar :is(#explore,#otherParts) {padding-inline:4px}}
      #feel[aria-expanded=true],#feelList [aria-selected=true] {background:var(--accent);color:var(--on)}
      #feelPanel:not([hidden]) {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:3px 14px;
        padding:3px 12px 5px;white-space:normal;font-size:12px;max-height:25vh;overflow:auto}
      #feelPanel>* {min-width:0}
      #feelPanel :is(button,select) {font-size:inherit;min-width:0;max-width:100%;padding:2px 5px;height:24px}
      .feelHead,.feelRange {display:flex;align-items:center;gap:4px;min-height:23px}
      .feelHead {flex-wrap:wrap}
      .feelRange input {min-width:0;width:0;flex:1;accent-color:var(--accent);touch-action:none}
      #feelTake,#feelList [role=option] {width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
      #feelList {height:120px;overflow:auto}
      #feelList [role=option] {position:absolute;height:30px;line-height:30px;cursor:pointer}
      #feelOld,#feelReason {grid-column:1/-1}
      #feelOld:empty,#feelReason:empty {display:none}
      #feelOld button {margin-inline:3px}
      #arr .feelSelected {outline:2px solid var(--accent)}
      @media(max-width:1150px){#feelPanel:not([hidden]){grid-template-columns:repeat(2,minmax(0,1fr))}}
    `;
    document.head.append(sheet);
    root.innerHTML=slider("tight","そろえ方","弾いたまま","そろえる")+
      slider("bounce","はねる","なし","強く",'<select id="feel_division" aria-label="はねる刻み"><option value="8">8分</option><option value="16">16分</option></select><span id="mixed_division"></span>')+
      slider("scatter","ばらつき","なし","大きく",'<button id="feelRoll">散り方を変える</button>')+
      '<div><label class="feelHead" for="feelTake">ほかのクリップのノリを借りる</label><button id="feelTake" aria-haspopup="listbox" aria-controls="feelList" aria-expanded="false">なし</button>'+
      '<div id="feelList" role="listbox" aria-label="借りるノリ" tabindex="0" hidden></div></div>'+
      '<div id="feelOld"></div><div role="status" id="feelReason"></div>';
    // 横のパネルを開いて幅が足りない時は、二段に折り返して、右のボタンを隠さない。
    const resize=()=>{
      document.body.style.setProperty("--barHeight",1+bar.offsetHeight+"px");
      document.body.style.setProperty("--toolsHeight",1+bar.offsetHeight+root.offsetHeight+"px");
    };
    new ResizeObserver(resize).observe(bar);
    new ResizeObserver(resize).observe(root);
    $("feel").onclick=()=>{
      if (root.hidden && showA) {
        if (takeRail.active) takeRail.endPreview();
        else compare(false);
      }
      if (!root.hidden) { hide(false,false); clearExtra(); }
      root.hidden=!root.hidden;
      $("feel").setAttribute("aria-expanded",String(!root.hidden));
      sync();
      resize();
    };
    function currentSong() {
      if (!showA) return;
      if (takeRail.active) takeRail.endPreview();
      else compare(false);
    }
    root.addEventListener("pointerdown",currentSong,true);
    root.addEventListener("focusin",currentSong,true);
    for(const k of ["tight","bounce","scatter"]) {
      const f=$("feel_"+k);
      function startGesture(e) {
        if (gesture?.f===f) return;
        if (!startEdit()) return;
        gesture={f,id:e.pointerId};
        if(e.pointerId!=null) f.setPointerCapture(e.pointerId);
      }
      f.onpointerdown=e=>{ if (e.button===0) startGesture(e); };
      f.onkeydown=e=>{
        if (/^(Arrow|Home|End|Page)/.test(e.key) && !e.repeat) startGesture(e);
      };
      f.oninput=()=>{
        if(gesture?.f!==f) return sync();
        describe(f);
        $("mixed_"+k).textContent="";
        listen({[k]:+f.value});
      };
      f.onkeyup=f.onpointerup=e=>{
        if(gesture?.f===f && gesture.id===e.pointerId &&
          (e.type==="pointerup" || /^(Arrow|Home|End|Page)/.test(e.key))) {
          // 混在の時に、見えている値と同じ所を押しても、選んだクリップを全部その値にする。
          if($("mixed_"+k).textContent) {
            $("mixed_"+k).textContent="";
            listen({[k]:+f.value});
          }
          end(true);
        }
      };
      f.onblur=f.onlostpointercapture=f.onpointercancel=()=>{ if(gesture?.f===f) end(false); };
    }
    $("feel_division").onchange=e=>apply({division:+e.target.value});
    $("feelRoll").addEventListener("click",()=>{
      if(!startEdit()) return;
      active.patch={roll:(FeelModel.read(active.s,active.s.refs[0]).values.roll+1)>>>0};
      end(true);
    });
    $("feelTake").addEventListener("pointerdown",e=>{
      if (!$("feelList").hidden) e.preventDefault();
    });
    $("feelTake").addEventListener("click",borrow);
    $("arr").addEventListener("pointerdown",e=>{
      const box=e.target.closest(".clip");
      if (!box || root.hidden) return;
      if(!e.shiftKey) { clearExtra(); sync(); return; }
      e.preventDefault();
      e.stopImmediatePropagation();
      end(false);
      const i=[...$("arr").querySelectorAll(".lane")].indexOf(box.closest(".lane"));
      const j=model.tracks[i]?.places.findIndex((_,j)=>songLanes.box(i,j)===box);
      if (!(j>=0) || (i===ti && j===pi)) return;
      if (box.classList.toggle("feelSelected")) extra.push({ti:i,pi:j});
      else extra=extra.filter(r=>r.ti!==i || r.pi!==j);
      sync();
    },true);
    window.addEventListener("keydown",e=>{
      if (!commandChord(e) || document.querySelector("dialog[open]:not(.docked)")) return;
      if(e.key==="Escape" && (active || !$("feelList").hidden)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!$("feelList").hidden) hide();
        else end(false);
      } else if (shortcutTarget(e)==="undo" && root.contains(e.target)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        end(false);
        $("undo").click();
      }
    },true);
    window.addEventListener("blur",()=>end(false));
    window.addEventListener("pointerdown",e=>{
      if (active && !root.contains(e.target) && !e.target.closest("#transforms,#hearTransform,#commitTransform,#clearTransform")) end(false);
    },true);
    paint($("noteLayer"),model,{ti,pi},gridNotes,zoom/960);
  }
  return {bind,paint,begin,listen,end,transform};
})();
if (typeof document!=="undefined") document.addEventListener("DOMContentLoaded",FeelPanel.bind);

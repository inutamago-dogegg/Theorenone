function rangeActions(arr,band,action,button,get,choose,clear,x,commit) {
  const edit = rangeEditor();
  const timeline = document.getElementById("timeline");
  const group = document.createElement("div");
  group.id = "barActions";
  group.style.cssText = "position:absolute;display:flex;flex-wrap:wrap;width:max-content;gap:2px;bottom:10px;z-index:6;white-space:nowrap";
  const del = document.createElement("button");
  del.id = "deleteRange";
  del.textContent = "消して詰める";

  for (const b of [action,del]) b.style.cssText = "height:24px;padding:1px 5px;font-size:12px";
  // 選んでいるパートだけを弾き直す。
  const redo = document.createElement("button");
  redo.id = "retakeBars";
  redo.textContent = "弾き直す";
  redo.title = "選んでいるパートの、この小節を弾き直す";
  redo.style.cssText = action.style.cssText;
  // 弾いている間も、終えるボタンを押した所に置いておく。
  let held;
  const spotKey = ()=>get().join()+":"+get().part;
  const syncRedo = ()=>{
    const on = Retake.active(), range = get();
    // 音がまだない小節では、弾き直すのではなく初めて弾く。
    const fresh = range && !model.plan.notes.some(n=>n.track===ti && n.start<model.grid.at(range[1]) && n.start+n.len>model.grid.at(range[0]));
    redo.textContent = on ? "● 弾き終える" : fresh ? "ここに弾く" : "弾き直す";
    // 音のない小節には、消す音も動かす音もない。
    group.classList.toggle("fresh",!!fresh && range.part!=null);
    redo.title = on ? "弾いた音だけを残して止める" : "選んでいるパートの、この小節"+(fresh ? "に弾く" : "を弾き直す");
  };
  redo.onclick = e=>{
    e.stopPropagation();
    if (document.body.classList.contains("mixView")) workspace("Arrange");
    const [first,last] = get();
    if (!Retake.active()) held = [group.offsetLeft+redo.offsetLeft-$("timeline").scrollLeft,redo.offsetTop,spotKey()];
    Retake.begin(first,last,()=>{ 
      const on = Retake.active();
      syncRedo();
      document.body.classList.toggle("retaking",on);
      // 書き換わるパートの段だけを赤くする。
      const lane = arr.querySelectorAll(".lane")[ti];
      band.style.setProperty("--retake",`0 ${lane.offsetTop}px / 100% ${lane.offsetHeight}px`);
      if (get()) position();
    });
    redo.blur();
  };
  // 弾いた小節の形を、和音に合わせて曲の終わりまで続ける。
  const extend = document.createElement("button");
  extend.id = "continueBars";
  extend.textContent = "最後まで続ける";
  extend.style.cssText = action.style.cssText;
  // 指している間、伸びる所を曲の並びに破線で出す。
  const unfold = ()=>arr.querySelectorAll(".goesOn").forEach(e=>e.remove());
  extend.onpointerenter = extend.onfocus = ()=>{
    unfold();
    if (!get() || extend.disabled) return;
    const [first,last] = get(), lanes = arr.querySelectorAll(".lane");
    for (const i of ContinueBars.plan(model,ti,first,last) ? [ti] : ContinueBars.others(model,ti,first,last)) {
      const ghost = document.createElement("div");
      ghost.className = "goesOn";
      ghost.style.cssText = "position:absolute;inset-block:3px;z-index:2;pointer-events:none;border:2px dashed var(--accent);border-radius:4px;left:"+
        x(last)+"px;width:"+(x(ContinueBars.plan(model,i,first,last).stop)-x(last))+"px";
      lanes[i]?.append(ghost);
    }
  };
  extend.onpointerleave = extend.onblur = unfold;
  extend.onclick = e=>{
    unfold();
    e.stopPropagation();
    const [first,last] = get();
    commit(()=>({source:extend.dataset.rest ? ContinueBars.writeOthers(src,model,ti,first,last) :
      ContinueBars.write(src,model,ti,first,last).source,first,last}),"continue");
    extend.blur();
  };
  // 案のうち、合わなかった小節だけを案の前の音に戻す。
  const undoBars = document.createElement("button");
  undoBars.id = "revertBars";
  undoBars.textContent = "変更前に戻す";
  undoBars.style.cssText = action.style.cssText;
  undoBars.onclick = e=>{
    e.stopPropagation();
    const [first,last] = get();
    commit(()=>({source:revertNotes(src,original,first,last) ?? restoreBars(src,original,first,last).source,first,last,
      message:barSpan(first,last)+"を変更前に戻しました"}),"restore");
  };
  const space = document.createElement("button");
  space.id = "spaceBars";
  space.textContent = "前を空ける";
  space.title = "選んだ小節の前に、同じ数の空の小節を入れる";
  space.style.cssText = action.style.cssText;
  space.onclick = e=>{ e.stopPropagation(); const [first,last] = get(); run("space",first,last-first); };
  group.append(undoBars,action,extend,redo,del,space);
  const naming = barNamesUI(arr,group,get,choose,x,commit,showBars);
  const syncFade = fadeBarsUI(group,get,commit);
  const syncSteps = shiftBarsUI(group,get,commit);
  function position() {
    if (!get()) return;
    const only = get().part!=null;
    del.textContent = only ? "消す" : "消して詰める";
    del.title = commandHint(only ? trackLabel(tr)+"のこの小節だけを消す" : "全部のパートから選んだ小節を消して詰める","delete");
    handle.title = only ? "ドラッグで、このパートの小節だけを移動" : "ドラッグで全部のパートの小節を移動";
    const narrow = timeline.clientWidth-trackWidth<760;
    extend.textContent = extend.dataset.rest || (extend.dataset.plain || narrow ? "最後まで続ける" : "コードに合わせて最後まで");
    const left = timeline.scrollLeft, right = left+timeline.clientWidth-group.offsetWidth-4;
    const [a,b] = get();
    // トラックを足すボタンと同じ段の、選んだ帯の下。入りきらない時は、足すボタンのすぐ右まで使う。
    const row = $("addParts"), start = row.offsetLeft+row.offsetWidth+6;
    group.style.bottom = "";
    if (held && document.body.classList.contains("retaking")) {
      group.style.top = row.offsetTop+held[1]+"px";
      group.style.left = left+held[0]+"px";
      held[3] = left;
      return;
    }
    group.style.maxWidth = left+timeline.clientWidth-start-4+"px";
    // 名前を出すとボタンが二段になって下のパートが隠れる時は、数で出す。
    const folded = ()=>extend.dataset.rest && group.offsetHeight>action.offsetHeight*1.5;
    if (folded()) {
      extend.textContent = extend.dataset.short;
      if (folded()) extend.textContent = extend.dataset.rest;
    }
    row.style.minHeight = group.offsetHeight+"px";
    group.style.top = row.offsetTop+"px";
    // 弾き終えた後は、もう一度弾くボタンを同じ所に残す。増えた「複製」が指の下へ来ないように。
    const again = held && held[2]===spotKey() && held[3]===left ? left+held[0]-redo.offsetLeft : Math.max(left+trackWidth,x(a));
    group.style.left = Math.max(start,Math.min(right,again))+"px";
  }
  new ResizeObserver(position).observe(timeline);
  function run(op,at,size) {
    const [first,last] = size ? [at,at+size] : get(), part = size ? null : get().part;
    if (part!=null && op!=="paste") {
      if (op==="copy" || op==="cut") PartBars.copy(first,last);
      if (op==="copy") return;
      const name = trackLabel(tr);
      return commit(()=>{
        const done = partBars(src,part,op==="move" ? op : "clear",first,last,at);
        return {...done,message:op==="move" ? partMoved(tr,first,last,done,"へ移しました") :
          name+"の"+barSpan(first,last)+"を消しました"};
      },"part");
    }
    PartBars.forget();
    if (op==="paste") at = Math.floor(model.grid.number(tick));
    if (op==="copy") {
      edit(src,op,first,last,at,songIdentity);
      CarryBars.copy(src,first,last);
      msg((last-first)+"小節をコピーしました");
      return;
    }
    const before = src;
    commit(()=>edit(src,op,first,last,at,songIdentity),op);
    if (op==="cut" && src!==before) CarryBars.copy(before,first,last);
  }
  del.onclick = e=>{ e.stopPropagation(); run("delete"); };
  const menu = document.createElement("form");
  menu.id = "rangeMenu";
  menu.style.cssText = "position:fixed;z-index:10000;background:var(--panel);color:var(--ink);padding:5px;border:1px solid var(--edge)";
  menu.innerHTML = '<input type="number" min="1" max="10000" required aria-label="空ける小節数" style="width:65px"> <button>小節を空ける</button>';
  const input = menu.firstChild;
  // 押した拍から次の小節まで、全部のパートの音を止める。サビの手前の一瞬の休みなどに使う。
  const rest = document.createElement("button");
  rest.type = "button";
  rest.id = "restBeats";
  rest.style.cssText = "display:block;margin-top:5px;width:100%";
  menu.append(rest);
  let menuSong, insertAt;
  function closeMenu() {
    if (!menuSong) return;
    menuSong = null;
    menu.remove();
    line.remove();
  }
  menu.onkeydown = e=>{
    if (e.key==="Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeMenu();
    }
  };
  const number = client=>model.grid.number(Math.max(0,Math.round(
    (client-arr.getBoundingClientRect().left-trackWidth)*model.bar/barWidth)));
  arr.addEventListener("contextmenu",e=>{
    if (!e.target.closest(".ruler") || e.target.closest("button")) return;
    e.preventDefault();
    if (drag) return;
    const at = Math.floor(number(e.clientX));
    menuSong = model;
    insertAt = at;
    showLine(at);
    document.body.append(menu);
    input.value = "4";
    menu.style.left = Math.max(0,Math.min(innerWidth-menu.offsetWidth,e.clientX))+"px";
    menu.style.top = Math.max(0,Math.min(innerHeight-menu.offsetHeight,e.clientY))+"px";
    menu.onsubmit = ev=>{
      ev.preventDefault();
      const valid = menuSong===model;
      closeMenu();
      if (valid) run("space",at,input.valueAsNumber);
    };
    const tapped = model.grid.position(model.grid.at(1)+Math.max(0,Math.round((e.clientX-arr.getBoundingClientRect().left-trackWidth)*model.bar/barWidth)));
    const until = model.grid.at(at+1), from = model.grid.beatAt(at,tapped.beat), range = get();
    const only = range?.part!=null && range[0]<=at && at<range[1] ? range.part : null;
    const what = tapped.beat===1 ? "この小節" : tapped.beat+"拍目から次の小節まで";
    rest.textContent = (only==null ? "" : trackLabel(tr)+"を、")+what+(only!=null ? "" : tapped.beat===1 ? "の音を" : "、音を")+"止める";
    rest.onmouseenter = rest.onfocus = ()=>{ line.style.left = trackWidth+from/model.bar*barWidth+"px"; };
    rest.onmouseleave = rest.onblur = ()=>{ line.style.left = x(at)+"px"; };
    rest.onclick = ()=>{
      const valid = menuSong===model;
      closeMenu();
      if (valid) commit(()=>({source:restBars(src,from,until,only,protection),first:at,last:at+1,
        message:at+"小節目の"+(tapped.beat===1 ? "" : tapped.beat+"拍目からの")+"音を止めました",i:only ?? undefined}),"part");
    };
    input.focus();
    input.select();
  });
  menu.addEventListener("focusout",e=>{
    if (e.relatedTarget && !menu.contains(e.relatedTarget)) closeMenu();
  });
  const line = document.createElement("div");
  line.id = "rangeDrop";
  line.style.cssText = "position:absolute;inset-block:0;pointer-events:none;z-index:8;border-left:3px solid var(--accent,#d34b16)";
  function showLine(at) {
    line.style.left = x(at)+"px";
    arr.append(line);
  }
  const handle = band.cloneNode();
  handle.id = "rangeHandle";
  Object.assign(handle.style,{zIndex:"1",pointerEvents:"auto",cursor:"grab"});
  let drag, suppress;
  function sync(ruler) {
    naming.sync(ruler);
    syncFade();
    undoBars.hidden = !review || get()?.part!=null;
    if (menuSong && menuSong!==model) closeMenu();
    if (menuSong) showLine(insertAt);
    if (drag && drag.song!==model) endDrag();
    const range = get();
    if (!range) {
      $("addParts").style.minHeight = "";
      return handle.remove();
    }
    syncSteps();
    // 名前は全部のパートの小節に付く。だんだん消すのも曲の終わりの全部のパート。
    for (const id of ["nameBars","fadeBars","slowBars","spaceBars"]) {
      const whole = group.querySelector("#"+id);
      if (range.part!=null) whole.hidden = true;
      else if (id!=="fadeBars" && id!=="slowBars") whole.hidden = false;
    }
    syncRedo();
    undoBars.disabled = !!review && (showA || !canRevert(model,original,...range));
    const next = ContinueBars.plan(model,ti,...range);
    // 続けられない小節を選んだ時は出さない。押した後は隣のボタンが指の下へ来ないよう、場所を残す。
    // 旋律だけ先まで弾いてあれば、残りの伴奏をまとめて続ける。
    const rest = next || range.part!=null ? [] : ContinueBars.others(model,ti,...range);
    if (rest.length) {
      const ends = [...new Set(rest.map(i=>ContinueBars.plan(model,i,...range).stop-1))].sort((a,b)=>a-b);
      // 何が伸びるかを名前で出す。長くなる時は、選んでいるパートの残り全部として数で出す。
      const named = rest.map(i=>trackLabel(model.tracks[i])).join("と");
      const goal = "を"+[ends[0],ends.at(-1)].slice(ends.length>1 ? 0 : 1).join("〜")+"小節まで続ける";
      extend.dataset.short = "残りの"+rest.length+"パート"+goal;
      extend.dataset.rest = rest.length<3 ? named+goal : extend.dataset.short;
    }
    else delete extend.dataset.rest;
    extend.disabled = !next && !rest.length;
    const chosen = range.join();
    if (next || rest.length || extend.dataset.bars!==chosen) extend.hidden = extend.disabled;
    extend.dataset.bars = chosen;
    const fits = drumPart(model,tr) || !model.tracks.some((t,i)=>i!==ti && !drumPart(model,t) && t.places.length);
    if (fits) extend.dataset.plain = "1";
    else delete extend.dataset.plain;
    extend.title = next ? trackLabel(tr)+"のこの小節の形を、コードに合わせて"+(next.stop-1)+"小節目まで続ける" : rest.length ? rest.map(i=>trackLabel(model.tracks[i])).join("、")+"の、この小節を繰り返す" : "音があり、後ろが空いている小節を選んでください";
    band.style.left = handle.style.left = x(range[0])+"px";
    band.style.width = handle.style.width = x(range[1])-x(range[0])+"px";
    if (handle.parentNode!==ruler) ruler.append(handle);
  }
  window.addEventListener("blur",()=>{
    closeMenu();
    if (drag) cancel();
  });
  document.addEventListener("pointerdown",e=>{
    if (macContextClick(e)) return;
    suppress = false;
    if (naming.press(e)) return;
    if (menu.contains(e.target)) return;
    closeMenu();
    if (group.contains(e.target) || e.target===button) return;
    // 空の小節を見せているマス目へ置く音は、選んだ小節へ入れる。
    if (bare && e.target.closest("#grid")) return;
    // The chosen bars are what "この小節だけ戻す" brings back, so keep them while using that column. The loop and export buttons read them too.
    if (e.target.closest("#aiRail,#takeRail,#refLane,#loop,#render,#tempoMap,#map,#partMore,.menu,[popovertarget],#commands,#palette,#shiftDown,#shiftUp,#softer,#louder,#chordButton,#chordPanel,#drumBeats")) return;
    // 小節を選んだままパートの名前を押すと、そのパートだけに絞る。
    if (get() && e.target.closest("#arr .lane .row") && !e.target.closest("input,select")) return;
    const ruler = e.target.closest("#arr .ruler");
    // Let the original clip or piano-roll handler receive this same press.
    if (!ruler) return clear();
    if (e.button!==0 || e.target.closest("button,input,select,textarea,[contenteditable=true]") ||
        e.clientX<arr.getBoundingClientRect().left+trackWidth) return;
    if (e.shiftKey) {
      // 選んだ小節から、押した小節まで。選んでいなければ再生位置から。
      const at = Math.floor(number(e.clientX)), here = Math.floor(model.grid.number(tick)), [first,last] = get() ?? [here,here+1];
      choose(Math.min(first,at),Math.max(last,at+1));
      if (!playing) showBars();
      suppress = true;
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    const moving = e.target===handle;
    const capture = moving ? handle : ruler;
    drag = {old:get(),start:number(e.clientX),moving,x:e.clientX,id:e.pointerId,capture,song:model};
    if (moving) handle.style.cursor = "grabbing";
    else if (selectedNotes().length) drag.notes = {selected,group:[...noteGroup]};
    capture.setPointerCapture(e.pointerId);
    e.stopPropagation();
    e.preventDefault();
    document.activeElement?.blur();
  },true);
  document.addEventListener("pointermove",e=>{
    if (!drag || e.pointerId!==drag.id || drag.song!==model ||
        !drag.moved && Math.abs(e.clientX-drag.x)<4) return;
    drag.moved = true;
    const pos = number(Math.min(e.clientX,arr.getBoundingClientRect().right));
    if (drag.moving) {
      drag.at = Math.min(naming.end(),Math.round(pos));
      showLine(drag.at);
    } else {
      const first = Math.floor(Math.min(pos,drag.start));
      choose(first,Math.max(first+1,Math.ceil(Math.max(pos,drag.start))));
    }
  });
  // 選んだ所をそのまま直せるよう、同じパートのマス目と再生の始まりも選んだ小節へ動かす。
  function showBars() {
    const [first,last] = get(), at = model.grid.at(first), until = model.grid.at(last);
    const j = tr.places.findIndex(q=>q.stop>at && q.start<until);
    if (j>=0 && j!==pi) select(ti,j,true);
    seek(at,false);
    showLane();
    if (j<0) return BareBars.sync();
    const from = (at-p.start)/p.factor, to = (until-p.start)/p.factor;
    $("roll").scrollLeft = Math.max(0,from/960*zoom);
    // その小節の音が上や下に隠れていれば、見える高さへ。
    const inside = gridNotes.filter(n=>n.start>=from && n.start<to);
    if (inside.length) followInputNotes(Math.max(0,from),Math.max(0,from),inside.map(n=>n.pitch));
  }
  function endDrag() {
    const before = drag;
    drag = null;
    handle.style.cursor = "grab";
    if (before.capture.hasPointerCapture(before.id)) before.capture.releasePointerCapture(before.id);
    line.remove();
    suppress = true;
    return before;
  }
  function cancel() {
    const before = endDrag();
    if (before.old && before.song===model) choose(...before.old);
    else {
      clear();
      if (before.notes && before.moved && before.song===model) {
        selected = before.notes.selected;
        for (const key of before.notes.group) noteGroup.add(key);
        draw(true);
      }
    }
  }
  document.addEventListener("pointercancel",()=>{ if (drag) cancel(); });
  document.addEventListener("pointerup",e=>{
    if (!drag || e.pointerId!==drag.id) return;
    const d = endDrag();
    if (d.song!==model) return;
    if (d.moved) {
      if (d.moving) run("move",d.at);
      else if (!playing) showBars();
    } else {
      if (d.old) seek(model.grid.at(Math.floor(d.start)));
      else {
        // Keep the ruler's normal beat-level seek when there is no selection.
        suppress = false;
      }
    }
  });
  arr.addEventListener("click",e=>{
    if (suppress && !e.target.closest("button")) e.stopPropagation();
  },true);
  arr.addEventListener("click",e=>{
    const row = get() && e.target.closest(".lane .row");
    if (!row || e.target.closest("button,input,select")) return;
    e.stopPropagation();
    const [first,last,] = get(), i = [...arr.querySelectorAll(".lane")].indexOf(row.closest(".lane"));
    const part = get().part===i ? undefined : i, at = model.grid.at(first), until = model.grid.at(last);
    select(i,Math.max(0,model.tracks[i].places.findIndex(q=>q.stop>at && q.start<until)),true);
    choose(first,last,part);
    if (!playing) showBars();
  },true);
  function pastePart() {
    const at = Math.floor(model.grid.number(tick));
    commit(()=>{
      const done = PartBars.put(at);
      if (done.i!==ti) select(done.i,0,true);
      return done;
    },"part");
  }
  function key(e,op) {
    // 開いているメニューを先に閉じ、小節は選んだままにする。
    if (e.code==="Escape" && !drag && !menu.isConnected && document.querySelector("#bassShortcut:popover-open")) return false;
    if (e.code==="Escape" && (drag || get() || menu.isConnected)) {
      if (menu.isConnected) closeMenu();
      else if (drag) cancel();
      else if (Retake.active()) redo.click();
      else clear();
      return true;
    }
    // 音符を選んだ時と同じキーで、選んだ小節を半音ずつ、1オクターブずつ動かす。
    if (get() && !drag && !selectedNotes().length && ["ArrowUp","ArrowDown"].includes(e.code) && !op &&
        !primaryModifier(e) && !e.altKey && !e.metaKey && !e.target.closest?.("select,[role=tab],[role=menu],input")) {
      const [first,last] = get(), delta = (e.code==="ArrowUp" ? 1 : -1)*(e.shiftKey ? 12 : 1);
      commit(()=>shiftBars(src,first,last,delta,protection,get().part),"shift");
      return true;
    }
    if (!get() || drag || selectedNotes().length || !["copy","cut","paste","delete"].includes(op)) return false;
    if (!e.repeat) run(op);
    return true;
  }
  return {group,position,key,sync,pastePart};
}

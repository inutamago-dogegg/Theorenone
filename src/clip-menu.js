const clipEdit = (() => {
  let manual = false, menu, lastPaste;
  const arr = document.getElementById("arr");
  const commands = [
    ["copy","コピー",""],["cut","切り取り",""],
    ["paste","貼り付け",""],["duplicate","複製",""],["join","結合",""],
    ["split","ここで切る","Ctrl+E"],["rename","名前を変える","F2"],["delete","クリップを削除",""]
  ];
  function reason(action,at,target=tr) {
    if (action==="paste") {
      if (!localCopy?.snapshot) return "先にクリップをコピーしてください";
      if (localCopy.identity!==songIdentity) return "この曲でコピーし直してください";
      const why = clipPasteReason(localCopy,model,target);
      if (why) return why;
    }
    if (action==="copy") return "";
    if (showA) return "「B 変更案」に切り替えてください";
    if (alternate || listeningRange) return "聴き比べ中です。聴き比べを終えてから編集してください";
    if (target.vst && target.vst.freeze!=="-") return "トラックのフリーズを解除してください";
    if (action==="split" && !(p.start<at && at<p.stop)) return "クリップの途中を選んでください";
    return "";
  }
  function run(action,at,name) {
    if (action==="join") return SongTools.join();
    try {
      if (action==="split") at ??= Math.round(tick);
      const why = reason(action,at);
      if (why) return msg(why+"");
      if (action==="rename" && name===undefined) return rename();
      const song = action==="rename" ? model : stepScore();
      const track = song.tracks[ti], place = track.places[pi];
      const saved = {...clipSnapshot(song,track,place),identity:songIdentity};
      if (action==="copy") {
        localCopy = saved;
        manual = false;
        return msg("クリップをコピーしました");
      }
      const copy = action==="duplicate" ? saved : action==="paste" ? localCopy : null;
      if (action==="duplicate") at = place.stop;
      if (action==="paste") {
        at ??= clipPasteAt(copy,model,tr,manual,tick,lastPaste);
        if (copy.snapshot.name===tr.name && copy.cutResult===src && at===copy.start) {
          if (update(copy.original)) {
            select(ti,copy.index,true);
            rememberPaste(copy);
          }
          return;
        }
      }
      const job = clipChange(song,track,place,action,at,copy,name);
      const original = src;
      if (!editPlacement(job.before,job.change,job.copy,null,song)) return;
      if (action==="cut") {
        localCopy = {...saved,original,cutResult:src,index:job.index};
        manual = false;
      }
      select(ti,job.index,action!=="duplicate");
      if (action==="paste") rememberPaste(copy);
      if (job.notice) msg(shortcutLabel(job.notice));
    } catch (err) { msg(err.message); }
  }
  function rememberPaste(copy) {
    manual = false;
    lastPaste = {song:model,track:tr,copy,stop:p.stop};
  }
  function rename() {
    const dialog = document.createElement("dialog");
    dialog.innerHTML = '<form method="dialog"><label>クリップ名 <input required></label> <button>名前を変える</button> <button type="button">キャンセル</button></form>';
    const field = dialog.querySelector("input");
    field.value = p.name;
    dialog.querySelector("form").onsubmit = e=>{
      e.preventDefault();
      dialog.close();
      run("rename",null,field.value.trim());
    };
    dialog.querySelector('[type=button]').onclick = ()=>dialog.close();
    dialog.onclose = ()=>dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    field.select();
  }
  function close() {
    menu?.remove();
    menu = null;
  }
  // 長さが決まっていればそこまで。なければ、押した小節から、名前の付いた区間の終わりか4小節先まで。次のクリップには重ねない。
  function room(track,at,want) {
    const grid = model.grid, first = Math.floor(grid.number(at)+1e-6), start = grid.at(first);
    const named = model.arrangement.barNames?.find(n=>n.first<=first && first<n.last);
    let stop = Number.isFinite(want) ? start+want : grid.at(named?.last ?? first+4);
    for (const q of track.places) if (q.stop>start && q.start<stop) {
      if (q.start<=start) return null;
      stop = q.start;
    }
    return {first,length:stop-start};
  }
  function makeReason(i,at) {
    const why = reason("make",at,model.tracks[i]);
    return why || (room(model.tracks[i],at) ? "" : "ここにはもうクリップがあります");
  }
  // 選んだ小節の頭に、選んでいるパートのクリップがなければ用意する。
  function cover(first,last) {
    const at = model.grid.at(first), there = tr.places.findIndex(q=>q.start<=at && at<q.stop);
    if (there<0) return make(ti,at,model.grid.at(last)-at);
    if (there!==pi) select(ti,there,true);
  }
  // 曲のこの位置へ音を入れるクリップを選ぶ。すぐ前のクリップは延ばせるので、それを使う。離れていれば新しく作る。
  function toward(at,most=model.bar) {
    if (at>=p.start && at<p.stop) return true;
    const alone = q=>tr.places.filter(o=>o.name===q.name).length===1 && q.fill!=="loop";
    let j = tr.places.findIndex(q=>q.start<=at && at<q.stop);
    if (j<0) j = tr.places.findIndex(q=>q.stop<=at && at<q.stop+model.bar && alone(q) && !tr.places.some(o=>o.start>=q.stop && o.start<=at));
    if (j>=0) {
      if (j!==pi) select(ti,j,true);
      return true;
    }
    const before = src, spot = tick;
    make(ti,at,most);
    if (!playing) seek(spot,false);
    return src!==before;
  }
  function make(i,at,most=Infinity) {
    const why = makeReason(i,at);
    if (why) return msg(why+"");
    const track = model.tracks[i], space = room(track,at,most), {first} = space, length = Math.min(space.length,most), j = track.places.length;
    const name = unique(track), bars = Math.ceil(length/model.bar);
    if (editPlacement(track,lines=>{
      const added = ["  clip "+name+" {","    bars "+bars];
      if (bars*model.bar!==length) added.push("    span "+length);
      added.push("  }");
      if (track.places[0]?.implicit) added.unshift("  at bar 1 use "+track.places[0].clip.name);
      lines.splice(track.end,0,...added,"  at bar "+first+" use "+name);
    },null,null,model,playing)) select(i,j,playing);
  }
  function open(x,y,at,empty=false,target=ti) {
    const list = [];
    for (const [action,label,key] of empty ? [["make","ここにクリップを作る","ダブルクリック"],...commands] : commands) {
      const why = action==="make" ? makeReason(target,at) : reason(action,at);
      if (empty && (!["make","paste"].includes(action) || why)) continue;
      list.push({label,why,key:Object.hasOwn(editNames,action) ? commandLabel(action) : shortcutLabel(key),
        run:()=>action==="make" ? make(target,at) : run(action,at)});
    }
    show(x,y,"クリップ",list);
  }
  function openTrack(x,y,row) {
    const locked = showA ? "「B 変更案」に切り替えてください" : "";
    show(x,y,"トラック",[
      {label:"名前を変える",key:"ダブルクリック",why:locked,run:()=>renameTrack(row)},
      {label:"色、役割、メモ",run:metaPanel},
      {label:"楽器を変える",why:locked,run:()=>$("openSoundList").click()},
      {label:"複製",why:locked,run:()=>SongTools.clone()},
      {label:"このパートを書き出し",run:()=>renderPanel(ti)},
      {label:"トラックを削除",why:locked || ($("deleteTrack").disabled ? "最後のトラックは残ります" : ""),run:()=>$("deleteTrack").click()},
    ]);
  }
  // 名前を、その場で書き換える。
  function renameTrack(row) {
    if (showA) return;
    const box = row.getBoundingClientRect(), field = document.createElement("input");
    field.id = "trackName";
    field.value = $("rename").value;
    field.setAttribute("aria-label","トラック名");
    field.style.cssText = `position:fixed;z-index:10000;box-sizing:border-box;left:${box.left+4}px;top:${box.top+4}px;width:${Math.max(120,box.width-90)}px;height:${Math.min(28,box.height-8)}px`;
    const song = model, index = ti;
    const done = keep=>{
      if (!field.isConnected) return;
      field.onblur = null;
      field.remove();
      if (!keep || model!==song || ti!==index) return;
      $("rename").value = field.value.trim();
      $("rename").onchange({target:$("rename")});
    };
    field.onkeydown = e=>{
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key==="Enter" || e.key==="Escape") done(e.key==="Enter");
    };
    field.onblur = ()=>done(true);
    document.body.append(field);
    field.select();
  }
  function show(x,y,name,list) {
    close();
    const current = model;
    menu = document.createElement("div");
    menu.id = "clipMenu";
    menu.setAttribute("role","menu");
    menu.setAttribute("aria-label",name);
    menu.style.cssText = "position:fixed;z-index:10000;max-width:calc(100vw - 8px);max-height:calc(100vh - 8px);overflow:auto;background:var(--panel,#eee);color:var(--ink,#222);border:1px solid var(--edge,#888);padding:3px;box-sizing:border-box;box-shadow:0 3px 12px #0004";
    for (const {label,key,why,run} of list) {
      const button = document.createElement("button");
      button.setAttribute("role","menuitem");
      button.style.cssText = "display:grid;grid-template-columns:1fr auto;gap:2px 24px;width:100%;text-align:left;height:auto;padding:5px 9px;white-space:normal";
      button.innerHTML = "<span>"+label+"</span><kbd>"+(key || "")+"</kbd>";
      if (why) {
        button.setAttribute("aria-disabled","true");
        button.style.opacity = ".65";
        button.title = why;
      }
      button.onclick = ()=>{
        if (why) return;
        close();
        if (model!==current) return msg("曲が変わりました。クリップを選び直してください");
        run();
      };
      menu.append(button);
    }
    if (!menu.children.length) return close();
    document.body.append(menu);
    menu.style.left = Math.max(4,Math.min(x,innerWidth-menu.offsetWidth-4))+"px";
    menu.style.top = Math.max(4,Math.min(y,innerHeight-menu.offsetHeight-4))+"px";
    menu.onkeydown = e=>{
      e.stopPropagation();
      const buttons = [...menu.children];
      const delta = {ArrowUp:-1,ArrowLeft:-1,ArrowDown:1,ArrowRight:1}[e.key];
      if (delta) buttons[(buttons.indexOf(e.target)+buttons.length+delta)%buttons.length].focus();
      else if (e.key==="Escape" || e.key==="Tab") close();
      else if (e.key==="Enter" || e.key===" ") e.target.click();
      e.preventDefault();
    };
    menu.firstChild.focus({preventScroll:true});
    menuOpened(menu,close);
  }
  document.addEventListener("pointerdown",e=>{
    if (menu && !menu.contains(e.target)) close();
  },true);
  window.addEventListener("resize",close);
  window.addEventListener("blur",close);
  arr.addEventListener("contextmenu",e=>{
    const head = e.target.closest(".lane .row");
    if (head && !e.target.closest("input,select")) {
      e.preventDefault();
      select([...arr.querySelectorAll(".lane")].indexOf(head.closest(".lane")),0,true);
      return openTrack(e.clientX,e.clientY,head);
    }
    const lane = e.target.closest(".lane");
    if (!lane || e.target.closest(".row,button:not(.clip *),input,select,textarea") ||
        e.clientX<lane.getBoundingClientRect().left+trackWidth) return;
    e.preventDefault();
    const box = e.target.closest(".clip");
    const i = [...arr.querySelectorAll(".lane")].indexOf(lane);
    const j = box ? [...lane.querySelectorAll(".clip")].indexOf(box) : 0;
    const pos = (e.clientX-lane.getBoundingClientRect().left-trackWidth)*model.bar/barWidth;
    if (!box && reason("paste",pos,model.tracks[i]) && makeReason(i,pos)) return;
    select(i,j,true);
    open(e.clientX,e.clientY,Math.round(Math.round(pos/step())*step()),!box,i);
  });
  arr.addEventListener("dblclick",e=>{
    const head = e.target.closest(".lane .row");
    if (head && !e.target.closest("button,input,select")) return renameTrack(head);
    const lane = e.target.closest(".lane");
    if (!lane || e.target.closest(".row,.clip,svg,button,input,select,textarea")) return;
    const box = lane.getBoundingClientRect();
    if (e.clientX<box.left+trackWidth) return;
    make([...arr.querySelectorAll(".lane")].indexOf(lane),(e.clientX-box.left-trackWidth)*model.bar/barWidth);
  });
  function rangeKey(id) {
    return !!document.getElementById("barRange") && ["cut","copy","paste","delete"].includes(id);
  }
  function key(e,id) {
    if (e.target.isContentEditable || selectedNotes().length) return false;
    if (!id && e.shiftKey && e.code==="F10" && !primaryModifier(e) && !e.altKey) {
      const rect = arr.querySelector(".clip.active").getBoundingClientRect();
      open(rect.left,rect.bottom,Math.round(tick));
      return true;
    }
    const action = id ? (["copy","cut","paste","delete"].includes(id) && id) :
      !e.shiftKey && !e.altKey && (primaryModifier(e) ? e.code==="KeyE" && "split" : e.code==="F2" && "rename");
    if (!action || (action==="paste" && localCopy?.notes) ||
        (action==="copy" && window.getSelection()?.toString())) return false;
    if (!e.repeat) run(action);
    return true;
  }
  function decorate(box,track,j) {
    const q = track.places[j];
    if (track.places.some((x,i)=>i!==j && x.start<q.stop && x.stop>q.start)) {
      box.style.boxShadow = "3px 3px 0 var(--panel,#eee),4px 4px 0 var(--ink,#222)";
      box.title = "クリップが重なっています";
    }
  }
  return {key,make,cover,toward,rangeKey,run,decorate,seek(){manual=true;}};
})();

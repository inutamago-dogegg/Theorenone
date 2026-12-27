function rangeActions(arr,band,action,button,get,choose,clear,x,commit) {
  const edit = rangeEditor();
  const timeline = document.getElementById("timeline");
  const group = document.createElement("div");
  group.style.cssText = "position:absolute;display:flex;gap:3px;top:0;z-index:2;white-space:nowrap";
  const del = document.createElement("button");
  del.id = "deleteRange";
  del.textContent = "消して詰める";
  del.title = "全部のパートから選んだ小節を消して詰める（Delete）";
  for (const b of [action,del]) b.style.cssText = "height:24px;padding:1px 6px;font-size:12px";
  group.append(action,del);
  const naming = barNamesUI(arr,group,get,choose,x,commit);
  const syncFade = fadeBarsUI(group,get,commit);
  shiftBarsUI(group,get,commit);
  group.style.flexWrap = "wrap";
  group.style.width = "max-content";
  function position() {
    if (!get() || !group.isConnected) return;
    const left = timeline.scrollLeft;
    group.style.maxWidth = timeline.clientWidth+"px";
    const [a,b] = get(), width = group.offsetWidth;
    const right = left+timeline.clientWidth-width;
    const after = Math.max(left,x(b)+4), before = Math.min(right,x(a)-width-4);
    const below = after>right && before<left || group.offsetHeight>24;
    group.style.left = (below ? left : after<=right ? after : before)+"px";
    group.style.top = below ? "25px" : "0";
    group.parentNode.style.height = (25+(below ? group.offsetHeight : 0))+"px";
  }
  new ResizeObserver(position).observe(timeline);
  function run(op,at,size) {
    const [first,last] = size ? [at,at+size] : get();
    if (op==="paste") at = Math.floor(model.grid.number(tick));
    if (op==="copy") {
      edit(src,op,first,last,at,songIdentity);
      msg((last-first)+"小節をコピーしました");
      return;
    }
    commit(()=>edit(src,op,first,last,at,songIdentity),op);
  }
  del.onclick = e=>{ e.stopPropagation(); run("delete"); };
  const menu = document.createElement("form");
  menu.id = "rangeMenu";
  menu.style.cssText = "position:fixed;z-index:10000;background:var(--panel);color:var(--ink);padding:5px;border:1px solid var(--edge)";
  menu.innerHTML = '<input type="number" min="1" max="10000" required aria-label="空ける小節数" style="width:65px"> <button>小節を空ける</button>';
  const input = menu.firstChild;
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
  handle.style.height = "24px";
  Object.assign(handle.style,{zIndex:"1",pointerEvents:"auto",cursor:"grab"});
  handle.title = "ドラッグで全部のパートの小節を移動";
  let drag, suppress;
  function sync(ruler) {
    naming.sync(ruler);
    syncFade();
    if (menuSong && menuSong!==model) closeMenu();
    if (menuSong) showLine(insertAt);
    if (drag && drag.song!==model) endDrag();
    const range = get();
    if (!range) { ruler.style.height = ""; return handle.remove(); }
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
    // The chosen bars are what "この小節だけ戻す" brings back, so keep them while using that column. The loop and export buttons read them too.
    if (e.target.closest("#takeRail,#loop,#render,#commands,#palette,#shiftDown,#shiftUp")) return;
    const ruler = e.target.closest("#arr .ruler");
    // Let the original clip or piano-roll handler receive this same press.
    if (!ruler) return clear();
    if (e.button!==0 || e.target.closest("button,input,select,textarea,[contenteditable=true]") ||
        e.clientX<arr.getBoundingClientRect().left+trackWidth) return;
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
  function key(e) {
    if (e.code==="Escape" && (drag || get() || menu.isConnected)) {
      if (menu.isConnected) closeMenu();
      else if (drag) cancel();
      else clear();
      return true;
    }
    if (!get() || drag || e.shiftKey || e.altKey || (e.metaKey && !macShortcuts()) || selectedNotes().length) return false;
    const op = primaryModifier(e) ? {KeyC:"copy",KeyX:"cut",KeyV:"paste"}[e.code] :
      e.code==="Delete" && "delete";
    if (!op) return false;
    if (!e.repeat) run(op);
    return true;
  }
  return {group,position,key,sync};
}

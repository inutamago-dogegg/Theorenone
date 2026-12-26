function rangeActions(arr,action,button,get,choose,clear,x,commit) {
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
  function position() {
    if (!get()) return;
    const left = timeline.scrollLeft, right = left+timeline.clientWidth-group.offsetWidth;
    const [a,b] = get();
    group.style.left = Math.max(left,Math.min(right,x(b)<=right?x(b):x(a)-group.offsetWidth))+"px";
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
  menu.innerHTML = '<input type="number" min="1" max="10000" required aria-label="空ける小節数" style="width:65px"> <button>ここに小節を空ける</button>';
  const input = menu.firstChild;
  menu.onkeydown = e=>{ if (e.key==="Escape") { e.preventDefault(); menu.remove(); } };
  const number = client=>model.grid.number(Math.max(0,Math.round(
    (client-arr.getBoundingClientRect().left-trackWidth)*model.bar/barWidth)));
  arr.addEventListener("contextmenu",e=>{
    if (!e.target.closest(".ruler") || e.target.closest("button")) return;
    e.preventDefault();
    const at = Math.floor(number(e.clientX));
    document.body.append(menu);
    input.value = "4";
    menu.style.left = Math.max(0,Math.min(innerWidth-menu.offsetWidth,e.clientX))+"px";
    menu.style.top = Math.max(0,Math.min(innerHeight-menu.offsetHeight,e.clientY))+"px";
    menu.onsubmit = ev=>{
      ev.preventDefault();
      menu.remove();
      run("space",at,input.valueAsNumber);
    };
    input.focus();
    input.select();
  });
  menu.addEventListener("focusout",e=>{
    if (e.relatedTarget && !menu.contains(e.relatedTarget)) menu.remove();
  });
  const line = document.createElement("div");
  line.id = "rangeDrop";
  line.style.cssText = "position:absolute;inset-block:0;pointer-events:none;z-index:8;border-left:3px solid var(--accent,#d34b16)";
  let drag, suppress;
  document.addEventListener("pointerdown",e=>{
    suppress = false;
    if (menu.contains(e.target)) return;
    menu.remove();
    if (group.contains(e.target) || e.target===button) return;
    const ruler = e.target.closest("#arr .ruler");
    const lane = e.target.closest("#arr .lane");
    if (e.button!==0 || e.target.closest("button,input,select,textarea") ||
        (!ruler && !lane) || e.clientX<arr.getBoundingClientRect().left+trackWidth) {
      if (!(ruler && e.button===2)) clear();
      return;
    }
    const old = get(), start = number(e.clientX);
    const moving = old && start>=old[0] && start<old[1];
    if (!moving && !ruler) return clear();
    if (e.target.closest("[contenteditable=true]")) return;
    drag = {old,start,moving,x:e.clientX,id:e.pointerId,clip:e.target.closest(".clip"),song:model};
    (ruler || lane).setPointerCapture(e.pointerId);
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
      drag.at = Math.min(Math.ceil(model.grid.number(model.plan.end)),Math.round(pos));
      line.style.left = x(drag.at)+"px";
      arr.append(line);
    } else {
      const first = Math.floor(Math.min(pos,drag.start));
      choose(first,Math.max(first+1,Math.ceil(Math.max(pos,drag.start))));
    }
  });
  function cancel() {
    line.remove();
    suppress = true;
    const before = drag;
    drag = null;
    if (before?.old && before.song===model) choose(...before.old);
    else clear();
  }
  document.addEventListener("pointercancel",()=>{ if (drag) cancel(); });
  document.addEventListener("pointerup",e=>{
    if (!drag || e.pointerId!==drag.id) return;
    const d = drag;
    drag = null;
    line.remove();
    suppress = true;
    if (d.song!==model) return;
    if (d.moved) {
      if (d.moving) run("move",d.at);
    } else if (d.clip) {
      const lane = d.clip.closest(".lane");
      clear();
      select([...arr.querySelectorAll(".lane")].indexOf(lane),[...lane.querySelectorAll(".clip")].indexOf(d.clip));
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
      menu.remove();
      if (drag) cancel(); else clear();
      return true;
    }
    if (!get() || drag || e.shiftKey || e.altKey || e.metaKey || selectedNotes().length) return false;
    const op = e.ctrlKey ? {KeyC:"copy",KeyX:"cut",KeyV:"paste"}[e.code] :
      e.code==="Delete" && "delete";
    if (!op) return false;
    if (!e.repeat) run(op);
    return true;
  }
  return {group,position,key};
}

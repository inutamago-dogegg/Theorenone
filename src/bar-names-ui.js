function barNamesUI(arr,group,get,choose,x,commit,show) {
  const create = (tag,css) => {
    const el = document.createElement(tag);
    el.style.cssText = css;
    return el;
  };
  const add = create("button",group.lastChild.style.cssText);
  add.id = "nameBars";
  add.textContent = "名前を付ける";
  group.append(add);
  const row = create("div","position:sticky;top:0;height:23px;z-index:6;background:var(--panel);overflow:clip");
  row.id = "barNames";
  const panel = create("div","position:fixed;z-index:10001;background:var(--panel);color:var(--ink);padding:5px;border:1px solid var(--edge);display:flex;flex-wrap:wrap;gap:3px;max-width:min(390px,96vw)");
  panel.id = "barNameMenu";
  let owner,anchor;
  function close() {
    panel.remove();
    if (anchor?.isConnected) anchor.focus({preventScroll:true});
    anchor = null;
  }
  function option(label,run) {
    const button = create("button","font-size:12px;padding:3px 6px");
    button.textContent = label;
    button.onclick = run;
    panel.append(button);
  }
  function open(target,menu=false) {
    const [first,last] = get();
    const current = owner.arrangement.barNames?.find(n=>n.first===first && n.last===last);
    anchor = target;
    panel.replaceChildren();
    function save(name) {
      close();
      commit(()=>({source:barNameChange(src,{first,count:last-first,name,
        action:name==null?"remove_bar_name":"bars_name"}),first,last}),"name");
    }
    let input;
    if (menu) {
      option("名前を変える",()=>open(target));
      option("名前を外す",()=>save(null));
    } else {
      input = create("input","width:100%;min-width:0");
      input.setAttribute("aria-label","小節の名前");
      input.value = current?.name ?? "";
      input.onkeydown = e=>{
        if (e.isComposing || e.keyCode===229) return e.stopPropagation();
        if (e.key==="Enter") {
          e.preventDefault();
          if (input.value.trim()) save(input.value);
        }
      };
      panel.append(input);
      for (const label of ["イントロ","Aメロ","Bメロ","サビ","間奏","アウトロ"])
        option(label,()=>save(label));
    }
    document.body.append(panel);
    const rect = target.getBoundingClientRect();
    panel.style.left = Math.max(0,Math.min(rect.left,innerWidth-panel.offsetWidth))+"px";
    panel.style.top = Math.max(0,Math.min(rect.bottom,innerHeight-panel.offsetHeight))+"px";
    (input ?? panel.firstChild).focus();
    input?.select();
  }
  panel.onkeydown = e=>{
    e.stopPropagation();
    if (e.key==="Escape" && !e.isComposing) { e.preventDefault(); close(); }
  };
  panel.onfocusout = e=>{
    if (e.relatedTarget && !panel.contains(e.relatedTarget)) {
      anchor = null;
      panel.remove();
    }
  };
  add.onclick = e=>{ e.stopPropagation(); open(add); };
  function sync(ruler) {
    if (owner!==model || !get()) close();
    const names = model.arrangement.barNames;
    if (owner!==model || !row.isConnected || row.nextSibling!==ruler) {
      owner = model;
      row.replaceChildren();
      if (!names) {
        row.remove();
        ruler.style.top = "";
        return;
      }
      ruler.before(row);
      ruler.style.top = "23px";
      for (const n of names.slice().sort((a,b)=>a.first-b.first)) {
        const b = create("button","position:absolute;top:0;height:23px;box-sizing:border-box;min-width:0;padding:0 3px;overflow:clip;white-space:nowrap;text-align:left;font-size:12px");
        b.style.left = x(n.first)+"px";
        b.style.width = (x(n.last)-x(n.first))+"px";
        b.title = n.name;
        // 名前の途中から見ても、どこの小節か読める。
        const label = create("span","position:sticky;left:"+(trackWidth+3)+"px");
        label.textContent = n.name;
        b.append(label);
        b.onclick = e=>{
          e.stopPropagation();
          // Shiftを押しながらなら、選んだ小節からここまで。
          const [first,last] = e.shiftKey && get() || [n.first,n.last];
          choose(Math.min(first,n.first),Math.max(last,n.last));
          if (!playing) show();
        };
        b.ondblclick = e=>{ e.stopPropagation(); open(b); };
        b.oncontextmenu = e=>{
          e.preventDefault();
          e.stopPropagation();
          choose(n.first,n.last);
          open(b,true);
        };
        b.onkeydown = e=>{
          if (["F2","Enter","Space"].includes(e.code)) {
            e.preventDefault();
            e.stopPropagation();
            choose(n.first,n.last);
            if (e.code!=="Space") open(b);
          }
        };
        row.append(b);
        SongTools.sectionButton(b,n,x);
      }
      row.append(create("div","position:sticky;left:0;height:100%;background:var(--panel);width:"+trackWidth+"px"));
    }
  }
  function press(e) {
    if (panel.contains(e.target)) return true;
    if (panel.isConnected) close();
    return row.contains(e.target);
  }
  function end() {
    return (model.arrangement.barNames ?? []).reduce((at,n)=>Math.max(at,n.last),
      Math.ceil(model.grid.number(model.plan.end)));
  }
  return {sync,press,end};
}

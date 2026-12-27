const AudioLanes = (() => {
  const cache=new Map();
  let focus, menu, hints, source;
  function name(r) {
    if (source!==model.lines) {
      source=model.lines;
      hints=mediaHints(source.filter(line=>line.includes("@media ")));
    }
    return hints.get(r.id)?.name ?? "音声素材";
  }
  function remember(id,buffer) {
    cache.set(id,AudioClips.peaks(buffer));
  }
  async function wave(block,r,clock) {
    if (!cache.has(r.id)) {
      const loading=request("asset/"+r.id,{}).then(decodeNewAudio).then(AudioClips.peaks);
      cache.set(r.id,loading);
    }
    let data;
    try {
      data=await cache.get(r.id);
      cache.set(r.id,data);
    } catch {
      block.title+="　見つかりません";
      block.firstChild.textContent=block.title;
      return;
    }
    if (!block.isConnected) return;
    const canvas=document.createElement("canvas"), g=canvas.getContext("2d");
    canvas.width=Math.min(4096,Math.ceil(parseFloat(block.style.width)));
    canvas.height=20;
    canvas.style.cssText="display:block;width:100%;height:20px";
    const stop=AudioClips.end(clock,r), start=clock.seconds(r.start);
    const index=x=>{
      const t=r.start+(stop-r.start)*x/canvas.width;
      const n=clamp(Math.round((clock.seconds(t)-start)*4410000/r.stretch),0,r.length);
      return r.offset+(r.reverse?r.length-n:n);
    };
    g.fillStyle="#163440";
    let a=index(0);
    for (let x=0;x<canvas.width;x++) {
      const b=index(x+1);
      let y=0;
      const last=Math.max(Math.min(a,b),Math.max(a,b)-1)>>8;
      for (let j=Math.min(a,b)>>8;j<=last;j++)
        y=Math.max(y,data.values[j]??0);
      g.fillRect(x,10-9*y,1,1+18*y);
      a=b;
    }
    block.append(canvas);
  }
  function mark(block,on) {
    block.classList.toggle("chosen",on);
    block.closest(".lane")?.classList.toggle("audioChosen",on);
  }
  function clear() {
    if (focus) mark(focus.block,false);
    focus=null;
    menu?.remove();
  }
  function choose(i,k,block) {
    clear();
    select(i,0,true);
    focus={song:model,i,k,block};
    mark(block,true);
    if ($("studio").open && $("studio").classList.contains("docked") && $("workspace").value==="Sound") {
      const pick=$("regions")?.querySelector("select");
      if (pick) { pick.selectedIndex=k; pick.onchange(); }
    }
  }
  function selectedIndex() {
    return focus?.song===model && focus.i===ti ? focus.k : -1;
  }
  function melody(part=tr,r=part.regions?.[selectedIndex()]) {
    if (r && model.tracks.includes(part) && part.regions.includes(r))
      return $("refFile").insertMelody(null,part,r.start,r);
  }
  function placed(part,r) {
    msg("録音を置きました。歌や単音の楽器なら ");
    const button=document.createElement("button");
    button.textContent="旋律を音符にする";
    button.className="statusAction";
    button.onclick=()=>melody(part,r);
    $("status").append(button);
  }
  function run(op,at=Math.floor(tick)) {
    const k=selectedIndex(), r=tr.regions?.[k];
    if (!r) return;
    if (op==="melody") return melody();
    if (tr.vst?.freeze===r.id || tr.returns?.some(x=>x.frozen===r.id))
      return msg("トラックのフリーズを解除してください");
    if (op==="details") {
      soundPage="2";
      soundPanel();
      return;
    }
    try {
      const parts=AudioClips.change(timeline(model.plan),r,op,at,cache.get(r.id)?.length);
      if (!edit(lines=>lines.splice(r.row,1,...parts.map(x=>"  "+regionText(x))))) return;
      clear();
      if (parts.length) {
        const j=k+parts.length-1;
        choose(ti,j,$("arr").querySelectorAll(".lane")[ti].querySelectorAll(".audioBlock")[j]);
      }
    } catch(e) { msg(e.message); }
  }
  function key(e,id) {
    if (selectedIndex()<0 || selectedNotes().length || repeatSelection.range() || e.target.isContentEditable) return false;
    const op=id ? ["duplicate","delete"].includes(id) && id :
      !e.altKey && !e.shiftKey && primaryModifier(e) && e.code==="KeyE" && "split";
    if (!op) return false;
    if (!e.repeat) run(op);
    return true;
  }
  function popup(e) {
    e.preventDefault();
    e.stopPropagation();
    menu=document.createElement("div");
    menu.style.cssText="position:fixed;z-index:10000;padding:4px;background:var(--panel);border:1px solid var(--edge)";
    for (const [op,label] of Object.entries({details:"音声を調整",melody:"旋律を音符にする",split:"再生位置で分割　Ctrl+E",duplicate:"複製",delete:"クリップを削除"})) {
      const b=document.createElement("button");
      b.style.cssText="display:block;text-align:left;width:100%";
      b.textContent=commandHint(shortcutLabel(label),op);
      b.onclick=()=>{menu.remove();run(op);};
      menu.append(b);
    }
    document.body.append(menu);
    menu.style.left=Math.max(0,Math.min(e.clientX,innerWidth-menu.offsetWidth))+"px";
    menu.style.top=Math.max(0,Math.min(e.clientY,innerHeight-menu.offsetHeight))+"px";
  }
  document.addEventListener("pointerdown",e=>{
    if (!menu?.contains(e.target)) menu?.remove();
    if (e.target.closest("#roll,.clip")) clear();
  },true);
  document.addEventListener("keydown",e=>{if(e.key==="Escape") menu?.remove();});
  function draw(el,t,i) {
    el.classList.remove("audioChosen");
    if (!t.regions?.length) return;
    const clock=timeline(model.plan), unit=barWidth/model.bar, ends=[];
    const base=visibleVolumes.has(t.name)?108:40;
    for (const [k,r] of t.regions.entries()) {
      const stop=AudioClips.end(clock,r);
      let row=ends.findIndex(x=>x<=r.start);
      if (row<0) row=ends.length;
      ends[row]=stop;
      const block=document.createElement("div");
      block.className="audioBlock";
      block.title=name(r);
      const title=document.createElement("div");
      title.style.cssText="padding-left:7px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;line-height:15px;font-size:12px";
      title.textContent=block.title;
      block.append(title);
      block.style.top=base+row*40+"px";
      function place(x) {
        block.style.left=trackWidth+x.start*unit+"px";
        block.style.width=Math.max(5,(AudioClips.end(clock,x)-x.start)*unit)+"px";
      }
      place(r);
      el.append(block);
      wave(block,r,clock);
      for (const side of ["left","right"]) {
        const grip=document.createElement("span");
        grip.dataset.edge=side;
        grip.style.cssText="position:absolute;top:15px;bottom:2px;width:min(7px,23%);cursor:ew-resize;z-index:3;"+side+":0;border-"+side+":2px solid currentColor";
        block.append(grip);
      }
      if (focus?.song===model && focus.i===i && focus.k===k) {
        focus.block=block;
        mark(block,true);
      }
      block.oncontextmenu=e=>{choose(i,k,block);popup(e);};
      block.ondblclick=e=>{e.stopPropagation();run("details");};
      block.onpointerdown=e=>{
        if (e.button || macContextClick(e)) return;
        e.stopPropagation();
        choose(i,k,block);
        const song=model, item=tr.regions[k], op=e.target.dataset.edge??"move";
        const origin=op==="right"?AudioClips.end(clock,item):item.start;
        let at;
        SongTools.watch(block,e,ev=>{
          if (showA || model!==song) return;
          const dx=(ev.clientX-e.clientX)/unit;
          if (ev.altKey) at=Math.round(origin+dx);
          else if (op==="move") {
            const delta=Math.round(dx/model.bar);
            at=delta?model.grid.at(Math.max(1,Math.floor(model.grid.number(origin))+delta)):origin;
          } else {
            const beat=3840/(model.plan.meters.findLast(m=>m[0]<=origin)?.[2]??model.plan.denominator);
            at=Math.round(origin+Math.round(dx/beat)*beat);
          }
          at=Math.max(0,at);
          if (op==="left") at=Math.min(at,Math.max(0,Math.ceil(stop)-1));
          place(AudioClips.change(clock,item,op,at,cache.get(item.id)?.length)[0]);
        },()=>{if(at!=null && model===song && at!==Math.round(origin)) run(op,at);},()=>place(item));
      };
    }
    el.style.height=base+ends.length*40+"px";
    el.dataset.audioHeight=el.style.height;
    el.querySelector(".row").style.height=base+ends.length*40-1+"px";
    const line=el.querySelector("svg");
    if (line) line.style.bottom=ends.length*40+"px";
  }
  return {melody,placed,draw,remember,clear,key,selectedIndex,name};
})();

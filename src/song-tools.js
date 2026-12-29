const SongTools = (() => {
  // Keep the mixer, note enumeration and every track reference in source order.
  const tag = "// lane-order ";
  function order(song) {
    const names = song.lines.find(line=>line.startsWith(tag))?.slice(tag.length).trim().split(" ") ?? [];
    const ids = [...new Set(names)].map(name=>song.tracks.findIndex(t=>t.name===name)).filter(i=>i>=0);
    // Names survive deletions. A part the list does not know follows its source neighbour.
    song.tracks.forEach((_,i)=>{ if (!ids.includes(i)) ids.splice(i ? ids.indexOf(i-1)+1 : 0,0,i); });
    return ids;
  }
  function arrange(song,i,to,clone=false) {
    const ids=order(song), lines=song.lines.slice(), t=song.tracks[i];
    const names=song.tracks.map(x=>x.name);
    let index=i;
    if (clone) {
      index=ids.length;
      // 自動の名前のパートは、写しも自動の番号にして、楽器の名前で見せる。
      const auto=/^Track_\d+$/.test(t.name), stem=auto ? "Track_" : t.name+"_";
      let n=2;
      while (names.includes(stem+String(n).padStart(auto?2:1,"0"))) n++;
      const name=stem+String(n).padStart(auto?2:1,"0");
      names.push(name);
      const block=lines.slice(t.row,t.end+1);
      block[0]=block[0].replace(/(track\s+)\S+/,"$1"+name);
      // Local definitions shadow shared clips so editing the copy cannot edit its source.
      for (const c of t.clips) if (c.row<t.row || c.row>t.end)
        block.splice(1,0,...isolatedText(c,c.name));
      lines.push(...block);
      ids.splice(ids.indexOf(i)+1,0,index);
    } else {
      if (!ids.includes(to) || i===to) return;
      const at=ids.indexOf(to);
      ids.splice(ids.indexOf(i),1);
      ids.splice(at,0,i);
    }
    const row=lines.findIndex(line=>line.startsWith(tag));
    lines[row<0?lines.length:row]=tag+ids.map(k=>names[k]).join(" ");
    return {source:lines.join("\n"),index};
  }
  function applyJob(song,t,q,op,at,copy) {
    const job=clipChange(song,t,q,op,at,copy), lines=song.lines.slice();
    job.change(lines);
    return {source:placementScore(job.before,lines,job.copy,null),index:job.index,notice:job.notice};
  }
  function transfer(song,i,j,target,at,copying) {
    song=stepTrackScore(song,song.tracks[i]);
    const t=song.tracks[i], q=t.places[j], copy=clipSnapshot(song,t,q);
    if (t.vst && t.vst.freeze!=="-") throw Error("トラックのフリーズを解除してください");
    if (target!==i && !copying) song=parse(applyJob(song,t,q,"delete").source);
    song=stepTrackScore(song,song.tracks[target]);
    const dest=song.tracks[target];
    if (dest.vst && dest.vst.freeze!=="-") throw Error("トラックのフリーズを解除してください");
    return applyJob(song,dest,dest.places[0],"paste",at,copy);
  }
  function neighbor(t,q) {
    return t.places.filter(x=>x!==q && x.start>=q.stop).sort((a,b)=>a.start-b.start)[0];
  }
  function bounds(t,q,side,at) {
    if (side==="left") return [Math.min(q.stop-1,Math.max(0,at,
      ...t.places.filter(x=>x.stop<=q.start).map(x=>x.stop))),q.stop];
    return [q.start,Math.max(q.start+1,Math.min(at,neighbor(t,q)?.start??20000000))];
  }
  function material(song,t,q,render=false) {
    const feel=render?null:FeelModel.slice(q);
    return {suffix:feel?.suffix??"",notes:[...placedNotes(feel?.score??q,song.bar,()=>{})],
      automation:(t.clipPoints??[]).filter(x=>q.clip.automation?.some(y=>y.row===x.row) &&
        x.tick>=q.start && x.tick<q.stop)};
  }
  function reshape(song,i,j,side,at,render=false) {
    const t=song.tracks[i], q=t.places[j], join=side==="join";
    const other=join && neighbor(t,q);
    if (join && !other) throw Error("次のクリップがありません");
    const [a,b]=join?[q.start,other.stop]:bounds(t,q,side,at);
    if (!join && a===q.start && b===q.stop) return;
    const lines=song.lines.slice(), data=material(song,t,q,render);
    // Store only the hidden events, relative to this placement. Edits to visible notes survive.
    const marker=" // hidden-events ";
    let removed=0;
    for (const place of join?[q,other]:[q]) {
      const line=lines[place.row], atMarker=line.indexOf(marker);
      if (atMarker<0) continue;
      const saved=line.slice(atMarker+marker.length).split(" //")[0];
      const hidden=JSON.parse(saved);
      lines[place.row]=line.slice(0,atMarker)+line.slice(atMarker+marker.length+saved.length);
      for (const n of hidden.notes) {
        const start=n.start+place.start;
        if (join && start>=a && start<b) removed++;
        else data.notes.push({...n,start});
      }
      for (const x of hidden.automation) {
        const tick=x.tick+place.start;
        if (!join || tick<a || tick>=b) data.automation.push({...x,tick});
      }
    }
    if (join) {
      const next=material(song,t,other,render);
      if (next.suffix!==data.suffix) return reshape(song,i,j,side,at,true);
      data.notes=data.notes.concat(next.notes);
      data.automation=data.automation.concat(next.automation);
      patch(lines,other.row,"");
    }
    const clip={bars:Math.ceil((b-a)/song.bar),span:b-a,notes:[],automation:[]};
    const hidden={notes:[],automation:[]};
    for (const [list,key] of [["notes","start"],["automation","tick"]]) {
      for (const event of data[list].sort((x,y)=>x[key]-y[key])) {
        const pos=event[key];
        (pos<a || pos>=b ? hidden : clip)[list].push({...event,[key]:pos-a});
      }
    }
    let k=1;
    while (t.clips.some(c=>c.name==="part"+k)) k++;
    const key="part"+k, bar=Math.floor(song.grid.number(a)), offset=a-song.grid.at(bar);
    const text="at bar "+bar+" use "+key+(offset?" offset="+offset:"")+data.suffix+
      (hidden.notes.length||hidden.automation.length?marker+JSON.stringify(hidden):"");
    if (!q.implicit) {
      patch(lines,q.row,text);
    }
    lines.splice(t.end,0,...isolatedText(clip,key),...(q.implicit?["  "+text]:[]));
    const source=lines.join("\n"), result=parse(source);
    const sounds=s=>JSON.stringify(s.plan.notes.map(({row,key,cents=0,...note})=>Object.entries({...note,cents}).sort(([a],[b])=>a.localeCompare(b))));
    if (join && sounds(song)!==sounds(result)) {
      if (!render) return reshape(song,i,j,side,at,true);
      throw Error("音が変わるため結合できません");
    }
    return {source,index:result.tracks[i].places.findIndex(x=>x.name===key),
      notice:removed ? "隠れていた音符を"+removed+"個削除しました。「元に戻す」で戻せます" : ""};
  }

  let pinned, identity, zoom, intro=false, dragging, indicator;
  function range() {
    return loop ? pinned??[p.start,p.stop] : [0,model.plan.end];
  }
  // A stopped trial repeats the pinned range when it contains part of the clip.
  function hearing(q) {
    return loop && pinned && pinned[0]<q.stop && pinned[1]>q.start ? pinned : [q.start,q.stop];
  }
  function keepLoop(bounds) {
    if (bounds && !pinned && (bounds[0]!==p.start || bounds[1]!==p.stop)) pinned=bounds;
  }
  function toggle() {
    const bars=repeatSelection.range();
    pinned=loop && bars ? bars.map(n=>model.grid.at(n)) : null;
    intro=false;
    if (pinned) tick=pinned[0];
    wakeClock();
    mark();
  }
  function mark() {
    if (identity!==songIdentity) {
      dragging?.clear();
      if (identity!==undefined) {
        loop=false;
        $("loop").classList.remove("on");
        $("loop").setAttribute("aria-pressed","false");
      }
      identity=songIdentity;
      zoom=pinned=null;
      intro=false;
    }
    if (dragging && (dragging.song!==model || !dragging.node.isConnected)) dragging.clear();
    if (!pinned) return indicator?.remove();
    indicator??=document.createElement("div");
    indicator.id="loopRange";
    indicator.style.cssText="position:absolute;bottom:0;height:4px;pointer-events:none;background:#e77823;z-index:5;left:"+
      (trackWidth+pinned[0]*barWidth/model.bar)+"px;width:"+(pinned[1]-pinned[0])*barWidth/model.bar+"px";
    $("arr").querySelector(".ruler").append(indicator);
  }
  function home() {
    intro=true;
    seek(0);
  }
  function jump(at,play=false) {
    intro=true;
    seek(at);
    if (play && !playing) start();
  }
  function section(dir) {
    const starts=(model.arrangement.barNames??[]).map(n=>model.grid.at(n.first)).sort((a,b)=>a-b);
    const at=dir>0?starts.find(x=>x>tick):starts.findLast(x=>x<tick);
    if (at==null) return msg(dir>0?"次の区間がありません":"前の区間がありません");
    jump(at);
  }
  function fit() {
    const el=$("timeline"), old=zoom;
    zoom=old?null:[barWidth,el.scrollLeft];
    // The board keeps empty bars after the song; fit the song itself.
    barWidth=old?old[0]:Math.min(400,Math.max(1,el.clientWidth-trackWidth-2)*model.bar/Math.max(model.bar,model.plan.end));
    draw();
    el.scrollLeft=old?old[1]:0;
  }
  function key(e,id) {
    if (id==="song.fit") { if (!e.repeat) fit(); }
    else if (id==="duplicate" && !selectedNotes().length && !repeatSelection.range()) {
      if (!e.repeat) $("copy").click();
    } else return false;
    return true;
  }
  function reason(t) {
    if (showA) return "変更前を表示中です。「B 変更案」に切り替えてください";
    if (alternate || listeningRange) return "聴き比べ中です。聴き比べを終えてから編集してください";
    if (t.vst && t.vst.freeze!=="-") return "トラックのフリーズを解除してください";
    return "";
  }
  function commit(i,make,part=false) {
    try {
      const why=reason(model.tracks[i]);
      if (why) return msg(why);
      const job=make();
      if (job && update(job.source)) {
        select(part?job.index:i,part?0:job.index,true);
        if (job.notice) msg(shortcutLabel(job.notice));
      }
    } catch (err) { msg(err.message); }
  }
  const resize=(i,j,side,at)=>commit(i,()=>reshape(stepTrackScore(model,model.tracks[i]),i,j,side,at));
  const join=()=>resize(ti,pi,"join");
  const track=(i,to,clone)=>commit(i,()=>arrange(model,i,to,clone),true);
  function commands(actions) {
    const add=(id,title,run)=>actions.push({id:"song."+id,title,run});
    add("fit","曲全体を表示",fit);
    if (typeof clipEdit !== "undefined") {
      add("split","再生位置でクリップを切る",()=>clipEdit.run("split"));
      add("rename","クリップの名前を変える",()=>clipEdit.run("rename"));
    }
    add("join","次のクリップと結合",join);
    add("clone","パートを音符ごと複製",()=>track(ti,ti,true));
    for (const dir of [-1,1]) {
      add("jump"+dir,(dir>0?"次":"前")+"の区間へ",()=>section(dir));
      const ids=order(model), to=ids[ids.indexOf(ti)+dir], label=dir>0?"下":"上";
      if (to!=null) {
        add("row"+dir,"パートを"+label+"へ移動",()=>track(ti,to));
        for (const copy of [false,true]) add("clip"+dir+copy,"クリップを"+label+"のパートへ"+(copy?"複製":"移動"),
          ()=>commit(to,()=>transfer(model,ti,pi,to,p.start,copy)));
      }
      for (const side of ["left","right"]) add(side+dir,"クリップの"+(side==="left"?"左端":"右端")+"を1拍"+(dir>0?"右":"左")+"へ",
        ()=>resize(ti,pi,side,(side==="left"?p.start:p.stop)+dir*3840/model.plan.denominator));
    }
  }

  function watch(node,e,move,end,reset) {
    if (dragging) dragging.clear();
    const song=model, owner=songIdentity;
    node.setPointerCapture(e.pointerId);
    function clear() {
      node.onpointermove=node.onpointerup=node.onpointercancel=node.onlostpointercapture=null;
      window.removeEventListener("blur",clear);
      if (node.hasPointerCapture(e.pointerId)) node.releasePointerCapture(e.pointerId);
      dragging=cancelClipDrag=null;
      reset();
    }
    dragging={song,node,clear};
    window.addEventListener("blur",clear);
    cancelClipDrag=node.onpointercancel=node.onlostpointercapture=clear;
    node.onpointermove=ev=>{
      if (song!==model || owner!==songIdentity || !node.isConnected) return clear();
      move(ev);
    };
    node.onpointerup=ev=>{
      clear();
      if (song===model && owner===songIdentity) end(ev);
    };
  }
  function hit(y) {
    return [...$("arr").querySelectorAll(".lane")].findIndex(el=>{
      const r=el.getBoundingClientRect();
      return y>=r.top && y<r.bottom;
    });
  }
  function header(row,i) {
    row.onpointerdown=e=>{
      if (macContextClick(e)) return;
      if (e.button || e.target.closest("button,input,select")) return;
      let target=i;
      watch(row,e,ev=>{
        target=hit(ev.clientY);
        row.style.transform="translateY("+(ev.clientY-e.clientY)+"px)";
      },()=>{ if (target>=0 && target!==i) track(i,target); },()=>row.style.transform="");
    };
  }
  function layout(rows) {
    const ids=order(model);
    if (ids.every((i,j)=>i===j)) {
      for (const {el} of rows) el.style.top="";
      return;
    }
    const heights=rows.map(({el})=>el.offsetHeight);
    let y=0;
    const positions=heights.map(h=>{ const top=y; y+=h; return top; });
    y=0;
    for (const i of ids) {
      rows[i].el.style.top=y-positions[i]+"px";
      y+=heights[i];
    }
  }
  function edges(box,i,j) {
    for (const side of ["left","right"]) {
      const grip=document.createElement("span");
      box.style.isolation="isolate"; // The edge must not show through the fixed part names.
      grip.dataset.edge=side;
      grip.style.cssText="position:absolute;top:15px;bottom:2px;width:min(7px,23%);cursor:ew-resize;z-index:3;"+side+":0;border-"+side+":2px solid currentColor";
      grip.onpointerdown=e=>{
        if (macContextClick(e)) return;
        if (e.button) return;
        e.stopPropagation();
        const t=model.tracks[i], q=t.places[j], start=side==="left"?q.start:q.stop;
        const old=box.style.cssText, unit=3840/model.plan.denominator;
        let at;
        watch(box,e,ev=>{
          at=start+Math.round((ev.clientX-e.clientX)*model.bar/barWidth/unit)*unit;
          const [a,b]=bounds(t,q,side,at);
          box.style.left=trackWidth+a*barWidth/model.bar+"px";
          box.style.width=Math.max(2,(b-a)*barWidth/model.bar-2)+"px";
        },()=>at==null?select(i,j):resize(i,j,side,at),()=>box.style.cssText=old);
      };
      box.append(grip);
    }
  }
  function drag(box,e,i,j,el,hint,label,ordinary,finish,reset) {
    const t=model.tracks[i], q=t.places[j], copy=clipSnapshot(model,t,q);
    let dest,why,at,copying;
    const reasons=new Map();
    watch(box,e,ev=>{
      dest=hit(ev.clientY);
      copying=primaryModifier(ev) || ev.altKey;
      why=reason(t);
      if (dest===i && !copying && !why) return ordinary(ev);
      if (dest<0) why="パートの上に置いてください";
      if (!why && !reasons.has(dest)) reasons.set(dest,reason(model.tracks[dest]) || clipPasteReason(copy,model,model.tracks[dest]));
      why ||= reasons.get(dest);
      const delta=Math.round((ev.clientX-e.clientX)/barWidth);
      at=delta?model.grid.at(Math.max(1,Math.floor(q.bar)+delta)):q.start;
      const lane=$("arr").querySelectorAll(".lane")[dest]??el;
      box.style.transform="";
      hint.style.left=trackWidth+at/model.bar*barWidth+"px";
      hint.style.borderLeft="3px solid #d34b16";
      label.textContent=why || (copying?"複製":"移動");
      lane.append(hint);
    },()=>{
      if (why) return msg(why);
      if (dest==null || (dest===i && !copying)) return finish();
      commit(dest,()=>transfer(model,i,j,dest,at,copying));
    },reset);
  }
  function sectionButton(b,n,x) {
    const play=document.createElement("button");
    const w=Math.min(24,(x(n.last)-x(n.first))/2);
    b.style.width=x(n.last)-x(n.first)-w+"px";
    play.style.cssText="position:absolute;top:0;height:23px;padding:0;min-width:0;overflow:hidden;left:"+
      (x(n.last)-w)+"px;width:"+w+"px";
    play.title=n.name+"から再生";
    play.textContent="▶";
    play.onclick=e=>{e.stopPropagation();jump(model.grid.at(n.first),true);};
    b.after(play);
  }
  function inputLimit(place,clip) {
    return Math.min(clip.span??clip.bars*model.bar,Math.max(1,Math.round((Math.min(range()[1],place.stop)-place.start)/place.factor)));
  }
  function inputHead(place,limit) {
    return Math.max(0,Math.round((range()[0]-place.start)/place.factor))%limit;
  }
  return {clone:()=>track(ti,ti,true),pinned:()=>!!pinned,loop:range,keepLoop,hearing,leadIn:()=>intro,home,jump,toggle,mark,key,commands,join,sectionButton,inputLimit,inputHead,
    resetZoom:()=>zoom=null,header,layout,watch,edges,drag,order,arrange,transfer,reshape,bounds};
})();

const NoteTools = (() => {
  const limit = (v,min,max) => Math.max(min,Math.min(max,v));
  function ramp(notes,a,b) {
    const first=Math.min(...notes.map(n=>n.start)), last=Math.max(...notes.map(n=>n.start));
    return notes.map(n=>({...n,vel:Math.round(a+(b-a)*(n.start-first)/(last-first||1))}));
  }
  function velocities(notes,delta) {
    const values=notes.map(n=>n.vel);
    delta=limit(delta,1-Math.min(...values),127-Math.max(...values));
    return notes.map(n=>({...n,vel:n.vel+delta}));
  }
  function octave(notes,d) {
    const next=notes.map(n=>({...n,pitch:n.pitch+d*12}));
    return next.every(n=>n.pitch>=0 && n.pitch<=127) ? next : null;
  }
  const intersects=(a,b)=>a.left<=b.right && a.right>=b.left && a.top<=b.bottom && a.bottom>=b.top;

  // Use the same seeded timing and placement transforms as playback. A nonzero
  // probe preserves the unbounded start even for a pickup before tick zero.
  function freeMove(q,bar,tm,targets,size) {
    const span=q.clip.span??q.clip.bars*bar;
    const notes=q.clip.notes.map((n,i)=>targets.has(i) ? {...n,
      start:limit(Math.round(targets.get(i)/size),0,Math.ceil(span/size)-1)*size,offsetMs:1000} : n);
    const result=new Map();
    const probe={...q,clip:{...q.clip,notes},fill:q.fill==="loop"?"trim":q.fill};
    const pass=placedNotes(probe,bar,()=>{},(i,sound)=>{
      if (!targets.has(i)) return;
      const t=targets.get(i), n=notes[i];
      const base=(FeelModel.intervals.get(sound)??sound).start;
      const seconds=base<0 ? base*tm.seconds(1) : tm.seconds(base);
      // Subtracting absolute times can put equal half-ms moves on opposite sides of a tie.
      const ms=Math.round((tm.seconds(q.start+t*q.factor)-seconds)*1000+(targets.size>1?1e-7:0))-(sound.offsetMs-1000);
      result.set(i,{...n,offsetMs:Math.abs(ms)>2000 ? 0 : ms});
    });
    while (!pass.next().done && result.size<targets.size) { /* first pass only */ }
    return result;
  }

  function changes(items,next) {
    if (showA) return msg("変更前を表示中です。「B 変更案」に切り替えてください");
    if (!next) return msg("音域を超える音があるため、移動できません");
    const byNote=new Map(items.map((n,i)=>[n,next[i]]));
    if (items.some((n,i)=>noteText(n)!==noteText(next[i]))) batchNotes(items,n=>byNote.get(n));
  }

  let sample, timer;
  function silence() {
    clearTimeout(timer);
    if (sample) {
      clearInterval(sample.watch);
      sample.node?.stop();
      if (sample.button) sample.button.textContent=sample.label;
      sample=null;
    }
  }
  function excerpt(song,r,clip,items,next) {
    const track=song.tracks[r.ti], q=track.places[r.pi];
    const picked=new Set(), edits=new Map(items.map((n,i)=>[n,next[i]]));
    const notes=clip.notes.map((n,i)=>{
      if (!edits.has(n)) return n;
      picked.add(i);
      return edits.get(n);
    });
    const sounds=FeelModel.selection(song,r,{...q,clip:{...clip,notes}},picked);
    const plan=song.plan;
    return {...plan,original:"",regions:[],notes:sounds,
      inserts:plan.inserts.map((list,i)=>i===r.ti?list:[]),
      freezes:plan.freezes.map(()=>null),
      instruments:plan.instruments.map((v,i)=>i===r.ti && v ? {...v,receives:[],returns:[]} : null),
      zones:plan.zones.filter(v=>v.track===r.ti),channels:plan.channels.filter(v=>v.track===r.ti)};
  }
  async function listen(items,next,button) {
    silence();
    if (!items.length) return;
    if (tr.vst && tr.vst.freeze!=="-") return msg("音符を試聴するにはフリーズを解除してください");
    FeelPanel.end(false);
    stop();
    $("waveform")?.stopReference?.();
    if (audition) { audition.stop(); audition=null; }
    const a=sample={button,label:button?.textContent,song:model,place:p,ticket:generation};
    if (button) button.textContent="試聴を止める";
    const valid=()=>sample===a && a.song===model && a.place===p && a.ticket===generation;
    a.watch=setInterval(()=>{if(sample===a && (!valid() || (button && !button.isConnected))) silence();},60);
    try {
      unlock();
      const plan=excerpt(stepPattern()?stepScore():model,{ti,pi},gridClip,items,next);
      if (!plan.notes.length) throw Error();
      const from=Math.min(...plan.notes.map(n=>n.start)), to=Math.max(...plan.notes.map(n=>n.start+n.len));
      const input=await liveEffects.prepare(liveEffects.plan(plan));
      if (!valid()) return;
      const node=await soundPreview.loopClip(input,from,to,valid,()=>0);
      if (!valid()) return node?.stop();
      a.node=node;
      node.loop=false;
      node.onended=()=>{if(sample===a) silence();};
    } catch {
      if (sample===a) { silence(); msg("選んだ音を鳴らせません。音符を選び直してください"); }
    }
  }

  function capture(e,el,move,end) {
    cancelNoteDrag?.();
    const song=model, place=p, win=el.ownerDocument.defaultView, here=onlyHere;
    const current=()=>song===model && place===p && here===onlyHere && !showA && el.isConnected;
    function finish(commit) {
      clearInterval(watch);
      win.removeEventListener("blur",cancel);
      win.removeEventListener("keydown",escape,true);
      el.onpointermove=el.onpointerup=el.onlostpointercapture=el.onpointercancel=cancelNoteDrag=null;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      end(commit && current(),current());
    }
    const cancel=()=>finish(false);
    const escape=ev=>{
      if (ev.key==="Escape") { ev.preventDefault(); ev.stopPropagation(); cancel(); }
    };
    const watch=setInterval(()=>{if(!current()) cancel();},50);
    win.addEventListener("blur",cancel);
    win.addEventListener("keydown",escape,true);
    el.setPointerCapture(e.pointerId);
    cancelNoteDrag=el.onlostpointercapture=el.onpointercancel=cancel;
    el.onpointermove=ev=>{if(ev.pointerId===e.pointerId && current()) move(ev);};
    el.onpointerup=ev=>{if(ev.pointerId===e.pointerId) finish(true);};
  }

  function marquee(e,g,click) {
    const roll=$("roll"), layer=$("noteLayer"), initial=new Set(selectedNotes());
    const origin=g.getBoundingClientRect(), x=e.clientX-origin.left, y=e.clientY-origin.top;
    let box, bounds, frame, last, chosen;
    function paint() {
      const r=g.getBoundingClientRect(), a=last.clientX-r.left, b=last.clientY-r.top;
      const area={left:Math.min(x,a),right:Math.max(x,a),top:Math.min(y,b),bottom:Math.max(y,b)};
      Object.assign(box.style,{left:area.left+"px",top:area.top+"px",width:Math.abs(x-a)+"px",height:Math.abs(y-b)+"px"});
      chosen=new Set(e.shiftKey?initial:[]);
      for (const item of bounds) {
        if (intersects(area,item)) chosen.add(item.n);
        const on=chosen.has(item.n);
        if (item.on!==on) item.el.classList.toggle("sel",on);
        item.on=on;
      }
    }
    function scroll() {
      const r=roll.getBoundingClientRect();
      const dx=last.clientX<r.left+64?-12:last.clientX>r.right-18?12:0;
      const dy=last.clientY<r.top+35?-10:last.clientY>r.bottom-18?10:0;
      const x=roll.scrollLeft,y=roll.scrollTop;
      roll.scrollBy(dx,dy);
      if (x!==roll.scrollLeft || y!==roll.scrollTop) paint();
      frame=requestAnimationFrame(scroll);
    }
    capture(e,g,ev=>{
      last=ev;
      if (!box) {
        if (Math.hypot(ev.clientX-e.clientX,ev.clientY-e.clientY)<4) return;
        const r=g.getBoundingClientRect();
        bounds=gridNotes.map((n,i)=>{
          const el=layer.children[i], b=el.getBoundingClientRect();
          return {el,n,on:initial.has(n),left:b.left-r.left,right:b.right-r.left,top:b.top-r.top,bottom:b.bottom-r.top};
        });
        box=g.ownerDocument.createElement("div");
        box.style.cssText="position:absolute;pointer-events:none;z-index:3;border:1px solid var(--accent);background:color-mix(in srgb,var(--accent) 15%,transparent)";
        g.append(box);
        frame=requestAnimationFrame(scroll);
      }
      paint();
    },ok=>{
      if (!box) { if(ok) click(); return; }
      cancelAnimationFrame(frame);
      box.remove();
      for (const {el,n} of bounds) el.classList.toggle("sel",initial.has(n));
      if (!ok) return;
      noteGroup.clear();
      for (const n of chosen) noteGroup.add(noteKey(n));
      selected=[...noteGroup].at(-1)??-1;
      draw(true);
      if (chosen.size) msg(chosen.size+" 音を選択");
    });
  }

  function drag(e,el,n,unit,size,max,drums=false,toggle=null) {
    const items=selectedNotes(), resize=!toggle && e.target===el.querySelector("i"), free=e.altKey && !resize;
    const layer=$("noteLayer"), before=src, tm=free && timeline(model.plan);
    const index=new Map(gridNotes.map((n,i)=>[n,i]));
    const visuals=items.map(note=>{
      const element=layer.children[index.get(note)];
      return {element,style:element.style.cssText,start:(parseFloat(element.style.left)-54+(parseFloat(element.style.translate)||0))/unit};
    });
    const clip=drums?gridClip:c, span=clip.span??max;
    const lower=drums ? -Math.min(...visuals.map(v=>v.start)) : 0;
    const upper=drums ? span-1-Math.max(...visuals.map(v=>v.start)) : 0;
    let next, targets, copying=!!toggle, stay=[];
    // 端は、見えている位置からグリッドの線に合わせる。弾いた半端な長さも、引けば線で終わる。
    const stretch=dx=>{
      if (Math.abs(dx)<3) return 0;
      const from=visuals[items.indexOf(n)].start, end=from+n.len;
      let to=Math.round((end+dx/unit)/size)*size;
      if (to-from<size/2) to=(Math.floor(from/size)+1)*size;
      if (to-from<size/2) to+=size;
      return Math.round(to-end);
    };
    // 複製の間は、元の音を元の場所に見せておく。
    const originals=on=>{
      if (on===!!stay.length) return;
      for (const old of stay) old.remove();
      stay=on ? visuals.map(v=>{
        const old=v.element.cloneNode(true);
        old.style.cssText=v.style;
        old.classList.remove("sel");
        layer.append(old);
        return old;
      }) : [];
    };
    capture(e,el,ev=>{
      copying=primaryModifier(ev);
      const dx=(ev.clientX-e.clientX)/unit, delta=resize ? stretch(ev.clientX-e.clientX) : Math.round(dx/size)*size;
      const pitch=resize||drums?0:limit(-Math.round((ev.clientY-e.clientY)/rowHeight),-n.pitch,127-n.pitch);
      const shift=limit(delta,-n.start,Math.max(0,max-size-n.start));
      originals(copying && !resize && !free && !!(shift || pitch));
      targets=new Map();
      if (free) items.forEach((x,i)=>targets.set(index.get(x),drums ?
        visuals[i].start+limit(dx,lower,upper) : limit(visuals[i].start+dx,0,span-1)));
      next=items.map((x,i)=>{
        const id=index.get(x), v=visuals[i], style=v.element.style;
        const result=resize ? {...x,len:Math.max(Math.min(x.len,size),x.len+delta)} :
          {...(free ? x : {...x,start:x.start+shift}),pitch:x.pitch+pitch};
        if (free) style.translate="none";
        style.left=54+(free?targets.get(id):result.start)*unit+"px";
        if (resize) style.width=Math.max(4,result.len*unit)+"px";
        if (!drums) {
          style.top=25+(127-result.pitch)*rowHeight+"px";
          v.element.firstChild.nodeValue=gridLabel(result.pitch);
        }
        return result;
      });
    },ok=>{
      originals(false);
      for (const [i,v] of visuals.entries()) {
        v.element.style.cssText=v.style;
        if (!drums) v.element.firstChild.nodeValue=gridLabel(items[i].pitch);
      }
      if (!ok) return;
      if (next && free) {
        const moved=freeMove({...p,clip},model.bar,tm,targets,size);
        if (moved.size!==items.length) return msg("音符が再生範囲を外れます。範囲に収まるように動かしてください");
        next=items.map((x,i)=>({...moved.get(index.get(x)),pitch:next[i].pitch}));
      }
      const moved=next && items.some((x,i)=>noteText(x)!==noteText(next[i]));
      if (toggle && !moved) return toggle();
      // 選んだ音の一つを押しただけなら、その音だけを選び直す。引いた時は、選んだ音がまとめて動く。
      if (!moved && items.length>1) {
        noteGroup.clear();
        selected=noteKey(n);
        draw(true);
        if (gridLabel(n.pitch)) preview(n.pitch+gridShift(),n.vel,null,n.cents);
        return;
      }
      if (copying && moved && !resize && !free) {
        noteGroup.clear();
        pasteNotes(next,Math.min(...next.map(x=>x.start)),gridShift());
        return;
      }
      const result=next?.[items.indexOf(n)]??n;
      if (next) changes(items,next);
      if (resize && src!==before && $("noteLength").value!=="grid") rememberLength(Math.max(size,Math.round(result.len/size)*size));
      if (gridLabel(result.pitch)) preview(result.pitch+gridShift(),result.vel,null,result.cents);
    });
  }

  // 直した音を、曲の流れの中で聴く。押すたびに同じ所へ戻る。選んだ音がなければ、今の位置の1小節前から。
  function fromBefore() {
    const items=selectedNotes();
    const at=items.length ? p.start+Math.min(...items.map(n=>n.start))*p.factor : tick;
    silence();
    stop();
    seek(Math.max(0,Math.floor((at-model.bar)/960)*960));
    start();
  }

  function inspector(n) {
    silence();
    const field=$("vel"), items=selectedNotes();
    const panel=field.ownerDocument.createElement("div");
    panel.style.cssText="display:grid;gap:4px";
    panel.innerHTML='<div style="display:grid;grid-template-columns:1fr 1fr;gap:4px"><button id="hearNotes">選んだ音を聴く</button>'+
      '<button id="hearLead">1小節前から聴く</button></div>'+
      (items.length>1 ? '<details id="noteRamp"><summary>強さを線で変える</summary>'+
      '<label>始点 <output></output><input type="range" min="1" max="127" style="width:100%" id="noteFrom"></label>'+
      '<label>終点 <output></output><input type="range" min="1" max="127" style="width:100%" id="noteTo"></label>'+
      '<button id="hearRamp">変更案を聴く</button><button id="applyRamp">強さを変える</button></details>' : "");
    field.closest(".noteEditor").append(panel);
    ChordPanel.selectedRhythm(panel,items);
    Harmony.tools(panel,items);
    if (items.length>1) field.closest(".noteEditor").querySelector("strong").textContent=items.length+"音";
    const hear=$("hearNotes");
    if (tr.vst && tr.vst.freeze!=="-") {
      hear.disabled=true;
      hear.title="フリーズ中はパート全体が音声になっているため、選んだ音だけを聴けません。";
      const why=field.ownerDocument.createElement("small");
      why.textContent=hear.title;
      const open=field.ownerDocument.createElement("button");
      open.textContent="フリーズの解除へ";
      open.onclick=()=>{
        soundPage="0";
        soundPanel();
        if ($("studio").classList.contains("board")) revealTile("音源・素材");
        focusControl("resumeInstrument");
      };
      hear.parentElement.after(why,open);
    }
    $("hearLead").title=commandHint("曲を1小節前から聴く","hearLead");
    $("hearLead").onclick=fromBefore;
    hear.onclick=()=>sample?.button===hear?silence():listen(items,items,hear);
    const locked=showA;
    for (const id of ["vel","noteOffset","noteCents","del"]) $(id).disabled=locked;
    if (locked) { panel.querySelector("details")?.remove(); return; }
    field.min=1;
    field.max=127;
    field.title="上下に引いて強さを変更";
    field.style.cursor="ns-resize";
    const anchor=items.indexOf(n);
    field.value=heardVel(n.vel);
    field.onchange=()=>{
      if (!field.value || !field.checkValidity()) { field.value=heardVel(n.vel); return msg("強さは1から127の整数で指定してください"); }
      const next=velocities(items,writtenVel(+field.value)-n.vel);
      field.value=heardVel(next[anchor].vel);
      changes(items,next);
    };
    field.onpointerdown=e=>{
      if (e.button!==0 || e.clientX>field.getBoundingClientRect().right-16) return;
      let next;
      const old=field.value;
      capture(e,field,ev=>{
        const dy=e.clientY-ev.clientY;
        if (!next && Math.abs(dy)<3) return;
        next=velocities(items,writtenVel(heardVel(n.vel)+Math.round(dy))-n.vel);
        field.value=heardVel(next[anchor].vel);
        clearTimeout(timer);
        timer=setTimeout(()=>listen([n],[next[anchor]]),55);
      },ok=>{
        if (!next) return;
        silence();
        field.value=old;
        if (ok) changes(items,next);
      });
    };
    if (items.length<2) return;
    const ordered=items.slice().sort((a,b)=>a.start-b.start);
    const first=$("noteFrom"), last=$("noteTo"), trial=$("hearRamp");
    const draft=()=>ramp(items,writtenVel(+first.value),writtenVel(+last.value));
    function reset() {
      first.value=heardVel(ordered[0].vel);
      last.value=heardVel(ordered.at(-1).vel);
      for (const input of [first,last]) input.previousElementSibling.value=input.value;
    }
    reset();
    const details=$("noteRamp");
    details.onkeydown=e=>{
      if(e.key==="Escape") { e.preventDefault(); details.open=false; }
    };
    for (const input of [first,last]) {
      input.onpointerdown=e=>{
        const old=input.value;
        capture(e,input,()=>{},ok=>{
          if (!ok) {
            silence();
            input.previousElementSibling.value=input.value=old;
          }
        });
      };
      input.oninput=()=>{
        input.previousElementSibling.value=input.value;
        clearTimeout(timer);
        timer=setTimeout(()=>listen(items,draft(),trial),80);
      };
    }
    trial.onclick=()=>sample?.button===trial?silence():listen(items,draft(),trial);
    $("applyRamp").onclick=()=>{silence(); changes(items,draft());};
    details.ontoggle=e=>{if(!e.target.open) {silence(); reset();}};
  }

  let saved;
  function focus() {
    const roll=$("roll"), items=selectedNotes();
    if (saved?.place===p) {
      ({zoom,rowHeight}=saved);
      draw();
      roll.scrollTo(saved.left,saved.top);
      saved=null;
    } else {
      saved={place:p,zoom,rowHeight,left:roll.scrollLeft,top:roll.scrollTop};
      const notes=items.length?items:gridNotes;
      const chosen=new Set(notes), boxes=[];
      const layer=$("noteLayer");
      gridNotes.forEach((n,i)=>{
        if (!chosen.has(n)) return;
        const el=layer.children[i];
        const left=(parseFloat(el.style.left)-54+(parseFloat(el.style.translate)||0))*960/zoom;
        boxes.push({left,right:left+parseFloat(el.style.width)*960/zoom});
      });
      const start=items.length?Math.min(...boxes.map(b=>b.left)):0;
      const end=Math.max(items.length?0:gridClip.bars*model.bar,...boxes.map(b=>b.right));
      const rows=notes.map(n=>pitchRow(n.pitch));
      const top=rows.length?Math.min(...rows):0, bottom=rows.length?Math.max(...rows):(drumRows?.length??128)-1;
      zoom=limit((roll.clientWidth-70)*960/Math.max(1,end-start),0.01,320);
      wakeClock();
      rowHeight=limit(Math.floor((roll.clientHeight-32)/(bottom-top+1)),1,36);
      draw();
      roll.scrollTo((start+end)*zoom/1920-(roll.clientWidth-54)/2,
        (top+bottom+1)*rowHeight/2-(roll.clientHeight-25)/2);
    }
    paintParts();
  }
  function key(e,id) {
    if (cancelNoteDrag) return false;
    if (id || !e.shiftKey || primaryModifier(e) || e.altKey || e.metaKey) {
      if (!id) return false;
      const action=commands().find(a=>a.id===id);
      if (!action) return false;
      if (!action.disabled && !(id==="zoomNotes" && e.repeat)) action.run();
      return true;
    }
    if (!["ArrowUp","ArrowDown","ArrowLeft","ArrowRight"].includes(e.code)) return false;
    const items=selectedNotes();
    if (!items.length) return false;
    if (e.code==="ArrowLeft" || e.code==="ArrowRight") {
      changes(items,longer(items,(e.code==="ArrowRight"?1:-1)*step()));
      return true;
    }
    changes(items,octave(items,e.code==="ArrowUp"?1:-1));
    followMovedNotes();
    return true;
  }
  // 一番短い音がなくなる所では、まとめて止める。
  function longer(items,by) {
    if (Math.min(...items.map(n=>n.len))+by<=0) return items;
    return items.map(n=>({...n,len:n.len+by}));
  }
  function align() {
    const chosen=selectedNotes(), items=chosen.length?chosen:gridNotes, grid=step();
    const end=c.span ?? c.bars*model.bar;
    const next=items.map(n=>{
      const at=Math.round(n.start/grid)*grid;
      return {...n,start:at<end ? at : at-grid,offsetMs:0,played:0};
    });
    if (items.every((n,i)=>n.start===next[i].start && !n.offsetMs && !n.played)) return msg("もうグリッドにそろっています");
    changes(items,next);
    // 何も選ばずにそろえた後は、選ばないまま残す。次に押した音だけを直せる。
    if (!chosen.length) clearNoteSelection();
  }
  function choose() {
    const doc=$("grid").ownerDocument, dialog=doc.createElement("dialog");
    dialog.innerHTML='<form method="dialog"><label>音符を選択<br><select multiple size="12"></select></label><br>'+
      '<button value="ok">選択</button><button value="cancel">キャンセル</button></form>';
    const list=dialog.querySelector("select"), chosen=new Set(selectedNotes()), notes=gridNotes;
    notes.forEach((n,i)=>{
      const name=gridLabel(n.pitch)+"　"+(Math.floor(n.start/model.bar)+1)+"小節目　"+ +(n.start%model.bar/960+1).toFixed(3)+"拍目";
      list.add(new Option(name,i,false,chosen.has(n)));
    });
    dialog.onclose=()=>{
      dialog.remove();
      if (dialog.returnValue!=="ok" || notes!==gridNotes) return;
      noteGroup.clear();
      for(const option of list.selectedOptions) noteGroup.add(noteKey(notes[+option.value]));
      selected=[...noteGroup].at(-1)??-1;
      draw(true);
    };
    doc.body.append(dialog);
    dialog.showModal();
    list.focus();
  }
  function commands() {
    return [
      {id:"zoomNotes",title:"選んだ所を拡大（音符・クリップ）",run:focus},
      {id:"hearLead",title:"曲を1小節前から聴く",run:fromBefore},
      {id:"pickNote",title:"音符を選択",disabled:!gridNotes.length,run:choose},
      {id:"alignNotes",title:"音符をグリッドにそろえる",disabled:!gridNotes.length || !!bare,run:align},
      {id:"noteStrength",title:"音符の強さ",run:()=>focusControl("vel")},
      {id:"noteTiming",title:"音符のずれ (ms)",run:()=>focusControl("noteOffset")},
      ...Harmony.commands(selectedNotes()),
      {id:"rampNotes",title:"強さを線で変える",disabled:!$("noteRamp"),run:()=>{
        $("noteRamp").open=true;
        focusControl("noteFrom");
      }}
    ];
  }
  return {key,commands,fromBefore,inspector,marquee,drag,silence,freeMove,ramp,velocities,octave,intersects,excerpt,listen};
})();

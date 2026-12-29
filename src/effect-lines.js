const EffectLines = (() => {
  const names = ["音量","残響","ディレイ","ドライブ","ローパス","パン"];
  const keys = ["gain","send","delay","drive","lowpass","pan"];
  const selected = new Map();
  function range(track,lane) {
    const min = lane===5 ? -1 : lane===4 ? 20 : 0;
    const max = lane===4 ? 22000 : lane===0 ? 2 : 1;
    const base = lane===0 ? 1 : lane===5 ? track.pan/100 :
      lane===4 ? track.fx?.lowpass ?? 22000 : (track.fx?.[keys[lane]] ?? 0)/100;
    return {min,max,base,unit:lane===4 ? 1 : .01};
  }
  function format(lane,v) {
    const n = Math.round(v*100);
    if (lane===5) return n ? (n<0?"左":"右")+Math.abs(n) : "中央";
    return lane===4 ? Math.round(v)+" Hz" : n+"%";
  }
  function moved(r,initial,dy,fine) {
    const value = initial-dy*(r.max-r.min)/(fine?520:52);
    const scale=1/r.unit;
    return Math.max(r.min,Math.min(r.max,Math.round(value*scale)/scale));
  }
  function modulation(m,tick) {
    const x=tick/m.period, f=x%1;
    let y;
    switch (m.wave) {
      case "sine": y=.5+.5*Math.cos(f*2*Math.PI); break;
      case "triangle": y=Math.abs(f*2-1); break;
      case "square": y=f<.5?1:0; break;
      case "saw": y=f; break;
      case "random": {
        let n=Math.imul(Math.floor(x)+m.seed,0x9e3779b1);
        y=(Math.imul(n^(n>>>16),0x85ebca6b)>>>0)/4294967295;
        break;
      }
      default: {
        const pos=f*m.steps.length, i=Math.floor(pos);
        y=m.steps[i];
        if (m.wave==="draw") y+=(m.steps[(i+1)%m.steps.length]-y)*(pos-i);
      }
    }
    return 1-m.depth*(1-y);
  }
  function wave(list,base,m,clock,end,step,min) {
    const result=[];
    let i=0;
    for (let tick=0;tick<=end;tick+=Math.max(step,end/12000)) {
      while (list[i+1]?.tick<=tick) i++;
      const a=list[i], b=list[i+1];
      const v=a && b && tick>a.tick ? volumeBetween(a,b,
        (clock.seconds(tick)-clock.seconds(a.tick))/(clock.seconds(b.tick)-clock.seconds(a.tick))) : a?.value ?? base;
      result.push({tick,value:Math.max(min,v*modulation(m,tick))});
    }
    return result;
  }
  function shared(track,points,old,source,bar) {
    const list=points.filter(p=>p.row!==old.row);
    for (const place of track.places) {
      if (!place.clip.automation?.some(p=>p.row===old.row)) continue;
      const span=place.clip.span??place.clip.bars*bar;
      const local=place.reverse?span-1-source.tick:source.tick;
      for (let tick=place.start+Math.round(local*place.factor);tick<place.stop;tick+=span) {
        list.push({...source,tick,row:old.row});
        if (place.fill!=="loop") break;
      }
    }
    return list.sort((a,b)=>a.tick-b.tick);
  }
  function preview(plan,track,lane,list) {
    const old=plan.channels.find(c=>c.track===track) ??
      {track,lowpass:22000,drive:0,send:0,delay:0,mono:false,invert:false,automation:[]};
    const fresh=lane===1 && !old.send && ![old.automation,old.modulators].some(items=>items?.some(p=>p.lane===1));
    const space=old.space ?? (fresh ? "hall" : "");
    return {...old,...(space ? {space} : {}),automation:[...old.automation.filter(p=>p.lane!==lane),...list.map(p=>({...p,lane}))]};
  }
  function writable() {
    if (showA || alternate || listeningRange || liveEffects.comparing()) {
      msg("聴き比べを終えてから線を編集してください");
      return false;
    }
    return true;
  }
  function active(track,lane) {
    return [track.combined??track.automation,track.macroPoints,track.modulators]
      .some(items=>items?.some(p=>p.lane===lane));
  }
  function mark(box,on) {
    if (!box) return;
    const old=box.querySelector(".movingLine");
    if (!on) old?.remove();
    else if (!old) {
      const note=document.createElement("small");
      note.className="movingLine";
      note.innerHTML='<svg viewBox="0 0 16 14" aria-hidden="true"><path d="M1 11L5 4 10 8 15 2"/></svg>';
      note.title="線に沿って動きます";
      box.append(note);
    }
  }
  let observed;
  function watchMixer(rack) {
    if (!rack || rack===observed) return;
    observed=rack;
    function labels() {
      rack.querySelectorAll(".strip:not(#songVolume)").forEach((strip,i)=>{
        const track=model.tracks[i];
        if (!track) return;
        for (const lane of [0,5]) {
          const input=strip.querySelector('input[aria-label="'+names[lane]+'"]');
          mark(input?.parentElement.previousElementSibling,active(track,lane));
        }
      });
    }
    new MutationObserver(labels).observe(rack,{childList:true});
    labels();
  }
  function follow() {
    const track=tr;
    EffectLines.cancelStale?.();
    queueMicrotask(()=>{
      if (tr!==track) return;
      EffectLines.cancelStale?.();
      const row=$("arr").querySelector(".lane .row.active");
      const focus=row?.querySelector(".volumeScale:not([hidden]) select") ?? row?.querySelector(".volumeToggle");
      if (focus && focus.id!=="effectLine") {
        $("effectLine")?.removeAttribute("id");
        focus.id="effectLine";
      }
      for (const row of $("arr").querySelectorAll(".volumeOpen")) row.parentElement.refreshLine?.();
      watchMixer($("rack"));
      keys.forEach((id,i)=>mark($(id)?.closest(".fader,.effectRow"),active(track,i)));
    });
  }
  return {names,selected,range,format,moved,modulation,wave,shared,preview,writable,active,follow};
})();

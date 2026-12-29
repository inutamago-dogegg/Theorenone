// 選んだ旋律に、音階に合った3度のハモリを重ねる。元の音は動かさない。
const HarmonyModel = (() => {
  const natural=[0,2,4,5,7,9,11], mod=n=>(n%12+12)%12;
  // 曲で長く鳴っている音から音階を選ぶ。選んだ所の前後1小節を重く見て、途中の転調に付いていく。
  function scale(notes,from,to,preferred) {
    const weight=Array(12).fill(0);
    for (const n of notes) {
      const near=Math.min(n.start+n.len,to)-Math.max(n.start,from);
      weight[mod(n.pitch)]+=n.len+(near>0 ? near*8 : 0);
    }
    const total=root=>natural.reduce((sum,step)=>sum+weight[mod(root+step)],0);
    let best=preferred;
    for (let root=0;root<12;root++) if (total(root)>total(best)) best=root;
    return new Set(natural.map(step=>mod(best+step)));
  }
  // 長3度と短3度のうち、その時に伴奏で鳴っている方、次に音階にある方を取る。
  function third(pitch,up,fits,sounding) {
    const choices=[3,4].map(size=>pitch+(up ? size : -size));
    const heard=choices.filter(n=>sounding.has(mod(n)));
    if (heard.length===1) return heard[0];
    return choices.find(n=>fits.has(mod(n))) ?? choices[0];
  }
  return {scale,third,mod};
})();
if (typeof module!=="undefined") module.exports=HarmonyModel;
const Harmony = (() => {
  // 同時に始まる音がある時は和音なので、旋律として扱わない。
  const melody=items=>items.length>1 && new Set(items.map(n=>n.start)).size===items.length;
  function add(items,up) {
    const shift=gridShift(), at=t=>p.start+t*p.factor, bar=model.bar;
    const others=model.plan.notes.filter(n=>!drumPart(model,model.tracks[n.track]) && !drumVoice(n.voice));
    const from=at(Math.min(...items.map(n=>n.start))), to=at(Math.max(...items.map(n=>n.start+n.len)));
    const key=model.key, minor=key.endsWith("m");
    const preferred=HarmonyModel.mod(pitchClass(key.replace(/m$/,""))+(minor ? 3 : 0));
    const fits=HarmonyModel.scale(others,from-bar,to+bar,preferred);
    const added=[];
    let outside=false;
    for (const n of items) {
      const a=at(n.start), b=at(n.start+n.len), heard=n.pitch+shift;
      const sounding=new Set(p.reverse ? [] : others.filter(x=>x.track!==ti && x.start<b && x.start+x.len>a).map(x=>HarmonyModel.mod(x.pitch)));
      const pitch=HarmonyModel.third(heard,up,fits,sounding)-shift;
      if (pitch<0 || pitch>127 || !gridLabel(pitch)) { outside=true; continue; }
      if (gridNotes.some(x=>x.pitch===pitch && x.start<n.start+n.len && x.start+x.len>n.start)) continue;
      added.push({...n,pitch});
    }
    if (!added.length) return msg(outside ? "鳴らせる高さを超えます" : "同じ高さに、もう音があります");
    const before=src, wanted=new Set(added.map(n=>n.pitch+"/"+n.start));
    noteGroup.clear();
    pasteNotes(added,Math.min(...added.map(n=>n.start)),shift);
    if (src===before) return;
    // 重ねた音だけを選ぶ。続けて強さや高さを変えられる。
    noteGroup.clear();
    for (const n of gridNotes) if (wanted.has(n.pitch+"/"+n.start)) noteGroup.add(noteKey(n));
    selected=[...noteGroup].at(-1) ?? -1;
    draw(true);
    const starts=new Set(items.map(n=>n.start)), both=gridNotes.filter(n=>starts.has(n.start));
    if (!playing) NoteTools.listen(both,both);
  }
  const usable=items=>!showA && melody(items) && !drumPart(model,tr) && p.invert==null;
  const commands=items=>[["harmonyDown","3度下",false],["harmonyUp","3度上",true]].map(([id,text,up])=>
    ({id,title:"ハモリを重ねる（"+text+"）",disabled:!usable(items),run:()=>add(items,up)}));
  function tools(parent,items) {
    if (!usable(items)) return;
    const row=parent.ownerDocument.createElement("div");
    row.className="chordRhythm";
    row.setAttribute("role","group");
    row.setAttribute("aria-label","ハモリ");
    for (const [text,up] of [["3度下",false],["3度上",true]]) {
      const button=parent.ownerDocument.createElement("button");
      button.textContent=text;
      button.title="選んだ音はそのままで、音階に合う"+text+"の音を重ねる";
      button.onclick=()=>add(items,up);
      row.append(button);
    }
    parent.append("ハモリ",row);
  }
  return {tools,commands};
})();

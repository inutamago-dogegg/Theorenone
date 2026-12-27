// 曲の終わりを、全部のパートまとめてだんだん消す。すでに点がある所は、作った人の形を残す。
function fadeBars(source,first,last) {
  const song = parse(source);
  const start = song.grid.at(first), stop = song.grid.at(last);
  const lines = source.split("\n"), kept = [];
  let faded = 0;
  for (const track of song.tracks.slice().sort((a,b)=>b.end-a.end)) {
    const clock = timeline(song.plan);
    const sounding = track.places.some(q=>q.start<stop && q.stop>start) ||
      track.regions?.some(r=>r.start<stop && clock.seconds(r.start)+Math.round(r.length*r.stretch/100)/44100>clock.seconds(start));
    if (!sounding) continue;
    const points = (track.combined ?? track.automation ?? []).filter(p=>p.lane===0);
    let add;
    try { add = volumeFade(points,{start,stop},start,false); }
    catch { kept.push(trackLabel(track)); continue; }
    const own = (track.automation ?? []).filter(p=>p.lane===0);
    for (const p of add.reverse())
      lines.splice(own.find(q=>q.tick>p.tick)?.row ?? track.end,0,"  "+pointText({...p,lane:0}));
    faded++;
  }
  if (!faded) throw Error(kept.length ? "選んだ小節に音量の点があるため変更しませんでした。「線」を開いて調整してください" : "選んだ小節に音がありません");
  return {source:lines.join("\n"),kept};
}

function fadeBarsUI(group,get,commit) {
  const button = document.createElement("button");
  button.id = "fadeBars";
  button.style.cssText = group.lastChild.style.cssText;
  button.textContent = "だんだん消す";
  button.title = "選んだ小節で、全部のパートの音量をだんだん下げて消す";
  button.onclick = e=>{
    e.stopPropagation();
    const [first,last] = get();
    let kept;
    commit(()=>{
      const next = fadeBars(src,first,last);
      kept = next.kept;
      return {source:next.source,first,last};
    },"fade");
    if (kept && !kept.length) msg(first+"〜"+(last-1)+"小節で、全部のパートをだんだん消します");
    if (kept?.length) msg(kept.join("、")+" は、元からある音量の点を残しました");
  };
  group.append(button);
  // 曲の終わりを選んだ時だけ出す。
  return ()=>{ const range = get(); button.hidden = !range || model.grid.at(range[1])<model.plan.end; };
}
if (typeof module !== "undefined") module.exports = {fadeBars};

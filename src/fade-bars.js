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

// 速さの点を、間を空けて置き直す。始めの速さは、今その場所で鳴っている速さのまま。
function tempoAt(song,tick) {
  const clock = timeline(song.plan);
  return Math.round((clock.seconds(tick + 1) - clock.seconds(tick)) * 960000000);
}
function placeTempo(song,lines,{from,to,us,shape,unit}) {
  const line = (at,us,kind,beat) =>
    ["tempo_at",at,us,kind || null,beat === "1/4" ? null : beat].filter(x => x != null).join(" ");
  // 間にある変更は、新しい変わり方に置き換える。
  const kept = song.tempoPoints.filter(t => t.tick < from || t.tick > to || (shape && t.tick === from))
    .map(t => [t.tick,song.lines[t.row]]);
  if (shape && from > 0 && !kept.some(([at]) => at === from)) kept.push([from,line(from,tempoAt(song,from),"","1/4")]);
  if (shape || from > 0) kept.push([to,line(to,us,shape,unit)]);
  kept.sort((a,b) => a[0] - b[0]);
  const rows = song.tempoPoints.map(t => t.row).sort((a,b) => b - a), at = rows.at(-1) ?? song.tracks[0].row;
  for (const row of rows) lines.splice(row,1);
  lines.splice(at,0,...kept.map(k => k[1]));
}
// 曲の終わりを、だんだん遅くする。押すたびにもう少し遅くなるので、聴きながら決められる。
function slowBars(source,first,last) {
  const song = parse(source), from = song.grid.at(first), to = song.grid.at(last);
  if (song.tempoPoints.some(t => t.tick > from && (t.tick < to || (t.tick === to && !t.shape))))
    throw Error("選んだ小節で速さが変わっているため変更しませんでした。上のBPMの右の「▾」で直してください");
  const begin = tempoAt(song,from), end = song.tempoPoints.find(t => t.tick === to)?.us ?? begin;
  const us = Math.round(end / .85), lines = source.split("\n");
  if (us > 2000000) throw Error("これ以上は遅くできません");
  placeTempo(song,lines,{from,to,us,shape:"linear",unit:song.beatUnit});
  const bpm = us => Math.round(convertBeat(60000000 / us,"1/4",song.beatUnit));
  return {source:lines.join("\n"),message:barSpan(first,last)+"で、"+bpm(begin)+"から"+bpm(us)+" BPMまでだんだん遅くします"};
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
    if (kept && !kept.length) msg(barSpan(first,last)+"で、全部のパートをだんだん消します");
    if (kept?.length) msg(kept.join("、")+" は、元からある音量の点を残しました");
  };
  const slow = document.createElement("button");
  slow.id = "slowBars";
  slow.style.cssText = button.style.cssText;
  slow.textContent = "だんだん遅く";
  slow.title = "選んだ小節で、曲の速さをだんだん遅くする。もう一度押すと、もっと遅くなる";
  slow.onclick = e=>{
    e.stopPropagation();
    const [first,last] = get();
    commit(()=>({...slowBars(src,first,last),first,last}),"slow");
  };
  group.append(button,slow);
  // 曲の終わりを選んだ時だけ出す。
  return ()=>{ const range = get(); button.hidden = slow.hidden = !range || model.grid.at(range[1])<model.plan.end; };
}
if (typeof module !== "undefined") module.exports = {fadeBars,slowBars};

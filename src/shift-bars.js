// Removing transpose at zero loses its position among other settings.
// Remember the spelling for an immediate reverse edit, only for this exact score.
let lastBarShift;
function shiftBars(source,first,last,delta,lock=null) {
  const originalSong = parse(source);
  let song = originalSong;
  const a = song.grid.at(first), b = song.grid.at(last), clock = timeline(song.plan);
  const fixed = new Set([...(lock?.manual ?? (lock?.name ? [lock.name] : [])),...(lock?.keep ?? [])]);
  const totals = new Set(), blocked = [], targets = [];
  let audio = false, drums = false;
  const inside = n=>a<=n.start && n.start<b;
  const notes = q=>[...placedNotes(q,song.bar,()=>{})];
  const labelOf = t=>typeof trackLabel==="function" ? trackLabel(t) : t.name;
  for (const [i,t] of song.tracks.entries()) {
    const frozen = t.vst && t.vst.freeze!=="-";
    const region = t.regions?.some(r=>r.start<b &&
      clock.seconds(r.start)+Math.round(r.length*r.stretch/100)/44100>clock.seconds(a));
    if (region && !frozen) audio = true;
    if (drumPart(song,t) || voices[t.voice]==="Taiko") {
      drums ||= t.places.some(q=>q.start<b && q.stop>a);
      continue;
    }
    const following = t.harmony?.some(h=>h.start<b && h.start+h.len>a);
    const selected = t.places.flatMap(notes).filter(inside);
    if (!selected.length && !following && !(frozen && region)) continue;
    const reason = frozen ? "フリーズを解除してください" :
      fixed.has(t.name) ? "音符の固定またはパートの保護を解除してください" :
      following ? "進行に従う伴奏です。和音名と音を一緒に変えるには進行を編集してください" :
      selected.some(n=>n.pitch+delta<0 || n.pitch+delta>127) ? "音域（0〜127）を超えます。端の音を直してください" : "";
    if (reason) blocked.push(labelOf(t)+" は"+reason);
    else targets.push(i);
  }
  const unchanged = "。曲は変更していません";
  const notice = audio ? "。音声の素材はそのままです" : "";
  if (blocked.length) throw Error(blocked.join("。")+unchanged+notice);
  if (!targets.length) throw Error((drums ? "ドラムや打楽器以外に移せる音がありません" :
    "選んだ小節で始まる音符がありません")+notice);

  // Cut every part before reading the song again: a long song takes half a second to read.
  // Going from the last part up keeps the rows of the parts still to be cut.
  targets.reverse();
  for (const edge of [a,b]) {
    for (;;) {
      const lines = song.lines.slice();
      let cut = false;
      for (const i of targets) {
        const t = song.tracks[i];
        const q = t.places.find(p=>p.start<edge && edge<p.stop && notes(p).some(inside));
        if (!q) continue;
        clipChange(song,t,q,"split",edge,null,null,true).change(lines);
        cut = true;
      }
      if (!cut) break;
      song = parse(lines.join("\n"));
    }
  }
  const lines = song.lines.slice();
  for (const i of targets) {
    const t = song.tracks[i];
    for (const q of t.places) {
      const events = notes(q);
      if (!events.some(inside)) continue;
      if (!events.every(inside) || q.section || q.blockEnd!=null)
        throw Error(labelOf(t)+" は配置をそのまま移調できません。「ここで切る」で分けてください"+unchanged);
      const value = (q.transpose ?? 0)+delta;
      totals.add(value);
      if (q.implicit) {
        lines.splice(t.end,0,"  at bar 1 use "+q.name+" transpose="+value+" // implicit");
        continue;
      }
      const line = lines[q.row];
      if (!value && t.places.length===1 && line==="  at bar 1 use "+q.name+" transpose="+q.transpose+" // implicit") {
        lines.splice(q.row,1);
        continue;
      }
      const token = "transpose="+value;
      lines[q.row] = q.transpose!=null
        ? line.replace(/\stranspose=-?\d+/,s=>value ? s[0]+token : "")
        : line.replace(/\s*(?:\/\/.*)?$/,tail=>" "+token+tail);
    }
  }
  let result = lines.join("\n");
  if (song===originalSong && lastBarShift?.result===source &&
      lastBarShift.first===first && lastBarShift.last===last && lastBarShift.delta===-delta)
    result = lastBarShift.source;
  const after = parse(result);
  if (song!==originalSong) {
    // A cut can change the timing of a groove. Reject the whole edit in that case.
    const sounds = (t,shift)=>t.places.flatMap(notes).map(n=>[
      n.start,n.len,n.pitch+(shift && inside(n) ? delta : 0),n.vel,n.cents??0,n.offsetMs??0
    ].join(":")).sort().join("|");
    for (const i of targets) {
      const t = originalSong.tracks[i];
      if (sounds(t,true)!==sounds(after.tracks[i],false))
        throw Error(labelOf(t)+" は切ると演奏が変わります。クリップ全体を選んでください"+unchanged);
    }
  }
  lastBarShift = song===originalSong ? {source,result,first,last,delta} : null;
  const total = totals.values().next().value;
  const sum = totals.size===1 ? "(合わせて"+(total>0?"+":"")+total+")" : "";
  return {source:result,first,last,message:first+"〜"+(last-1)+"小節を、全部のパートで半音"+
    (delta>0?"上げ":"下げ")+"ました"+sum+notice};
}

function shiftBarsUI(group,get,commit) {
  for (const delta of [-1,1]) {
    const button = document.createElement("button");
    button.id = delta>0 ? "shiftUp" : "shiftDown";
    button.style.cssText = group.lastChild.style.cssText;
    // 目盛りの幅に収まるように、ボタンは短くする。
    button.textContent = delta>0 ? "半音↑" : "半音↓";
    button.title = "選んだ小節を全部のパートで半音"+(delta>0 ? "上げる" : "下げる");
    button.setAttribute("aria-label",button.title);
    button.onclick = e=>{
      e.stopPropagation();
      const [first,last] = get();
      commit(()=>shiftBars(src,first,last,delta,protection),"shift");
      button.focus({preventScroll:true});
    };
    group.append(button);
  }
}

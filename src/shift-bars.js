// 一小節だけなら「3小節目」。「3小節」だと三つ分にも読める。last は終わりの次の小節。
const barSpan=(first,last)=>last===first+1 ? first+"小節目" : first+"〜"+(last-1)+"小節";
// Keep the original spelling while stepping up or down over the same bars.
let lastBarShift;
function shiftWrittenNotes(lines,t,q,value,uses) {
  const clip=q.clip;
  if (uses.get(clip.row)!==1 || clip.generated || clip.origin || q.overrides || q.holds ||
      q.invert!=null || q.factor!==1 || q.fill || t.follow || t.apply || t.programRow!=null) return false;
  const rows=new Map();
  for (const n of clip.notes) {
    if (n.pitch+value<0 || n.pitch+value>127 || !n.spelling) return false;
    if (!rows.has(n.row)) rows.set(n.row,[]);
    rows.get(n.row).push(n);
  }
  for (const [row,notes] of rows) {
    let i=0;
    // Skip comments and options. A chord() call has no literal pitches to edit.
    const line=lines[row].replace(/\/\/.*|\([^()]*\)|(?<![\w#])[A-G](?:##|bb|[#b]?)(?:-?\d+)?(?=[:*(\s\]|}]|$)/g,token=>{
      if (token.startsWith("/") || token.startsWith("(")) return token;
      const n=notes[i++];
      return n && value ? label(n.pitch+value) : token;
    });
    if (i!==notes.length) return false;
    rows.set(row,line);
  }
  for (const [row,line] of rows) lines[row]=line;
  return true;
}

// 選んだ小節の音だけを変えられるよう、対象のパートのクリップを区切りで切る。
function cutBars(source,first,last,lock,refuse,none,only) {
  const originalSong = parse(source);
  let song = originalSong;
  const a = song.grid.at(first), b = song.grid.at(last), clock = timeline(song.plan);
  const fixed = new Set([...(lock?.manual ?? (lock?.name ? [lock.name] : [])),...(lock?.keep ?? [])]);
  const blocked = [], targets = [];
  let audio = false, skipped = false;
  const inside = n=>a<=n.start && n.start<b;
  const notes = q=>[...placedNotes(q,song.bar,()=>{})];
  const labelOf = t=>typeof trackLabel==="function" ? trackLabel(t) : t.name;
  for (const [i,t] of song.tracks.entries()) {
    if (only!=null && i!==only) continue;
    const frozen = t.vst && t.vst.freeze!=="-";
    const region = t.regions?.some(r=>r.start<b &&
      clock.seconds(r.start)+Math.round(r.length*r.stretch/100)/44100>clock.seconds(a));
    if (region && !frozen) audio = true;
    if (refuse.part?.(song,t)) {
      skipped ||= t.places.some(q=>q.start<b && q.stop>a);
      continue;
    }
    const following = t.harmony?.some(h=>h.start<b && h.start+h.len>a);
    const selected = t.places.flatMap(notes).filter(inside);
    if (!selected.length && !following && !(frozen && region)) continue;
    const reason = frozen ? "フリーズを解除してください" :
      fixed.has(t.name) ? "音符の固定またはパートの保護を解除してください" :
      following ? refuse.following : refuse.notes?.(selected) ?? "";
    if (reason) blocked.push(labelOf(t)+" は"+reason);
    else targets.push(i);
  }
  const notice = audio ? "。音声の素材はそのままです" : "";
  if (blocked.length) throw Error(blocked.join("。")+notice);
  if (!targets.length) throw Error((skipped ? none : "選んだ小節で始まる音符がありません")+notice);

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
  // A cut can change the timing of a groove. Reject the whole edit in that case.
  function check(after,change) {
    if (song===originalSong) return;
    const sounds = (t,edit)=>t.places.flatMap(notes).map(n=>edit && inside(n) ? change(n) : n).map(n=>[
      n.start,n.len,n.pitch,n.vel,n.cents??0,n.offsetMs??0
    ].join(":")).sort().join("|");
    for (const i of targets) {
      const t = originalSong.tracks[i];
      if (sounds(t,true)!==sounds(after.tracks[i],false))
        throw Error(labelOf(t)+" は切ると演奏が変わります。クリップ全体を選んでください");
    }
  }
  // 選んだ小節にある配置を、パートごとに順に渡す。
  function each(verb,work) {
    for (const i of targets) {
      const t = song.tracks[i];
      for (const q of t.places) {
        const events = notes(q);
        if (!events.some(inside)) continue;
        if (!events.every(inside) || q.section || q.blockEnd!=null)
          throw Error(labelOf(t)+" は配置をそのまま"+verb+"。「ここで切る」で分けてください");
        work(t,q,events);
      }
    }
  }
  return {song,notice,check,each};
}
const barTarget = (song,first,last,only) => only==null ? barSpan(first,last)+"を、全部のパートで" :
  (typeof trackLabel==="function" ? trackLabel(song.tracks[only]) : song.tracks[only].name)+"の"+barSpan(first,last)+"を";
// 配置の設定を一つだけ書き換える。none は、書かなくても同じになる値。
function placeOption(lines,t,q,name,value,none) {
  const only = "  at bar 1 use "+q.name+" "+name+"=";
  if (q.implicit) {
    lines.splice(t.end,0,only+value+" // implicit");
    return;
  }
  const line = lines[q.row];
  if (value===none && t.places.length===1 && line===only+q[name]+" // implicit") {
    lines.splice(q.row,1);
    return;
  }
  const token = name+"="+value;
  lines[q.row] = q[name]!=null
    ? line.replace(RegExp("\\s"+name+"=-?\\d+"),s=>value!==none ? s[0]+token : "")
    : line.replace(/\s*(?:\/\/.*)?$/,tail=>" "+token+tail);
}

function shiftBars(source,first,last,delta,lock=null,only=null) {
  const {song,notice,check,each} = cutBars(source,first,last,lock,{
    part:(song,t)=>drumPart(song,t) || voices[t.voice]==="Taiko",
    following:"進行に従う伴奏です。コード名と音を一緒に変えるには進行を編集してください",
    notes:list=>list.some(n=>n.pitch+delta<0 || n.pitch+delta>127) ? "音域（0〜127）を超えます。端の音を直してください" : "",
  },"ドラムや打楽器以外に移せる音がありません",only);
  const totals = new Set();
  const lines = song.lines.slice();
  const uses=new Map();
  for (const t of song.tracks) for (const q of t.places) {
    const row=t.clips.find(c=>c.name===q.name)?.row;
    uses.set(row,(uses.get(row)??0)+1);
  }
  const prior=lastBarShift?.result===source && lastBarShift.first===first && lastBarShift.last===last && lastBarShift.only===only
    ? lastBarShift : null;
  each("移調できません",(t,q)=>{
    let value = (q.transpose ?? 0)+delta;
    totals.add(value);
    if (shiftWrittenNotes(lines,t,q,value,uses)) {
      if (q.transpose==null) return;
      value=0;
    }
    placeOption(lines,t,q,"transpose",value,0);
  });
  let result = lines.join("\n");
  const distance=(prior?.distance??0)+delta;
  if (!distance && prior) result=prior.source;
  check(parse(result),n=>({...n,pitch:n.pitch+delta}));
  const total = prior ? (prior.total==null ? null : prior.total+delta) :
    totals.size===1 ? totals.values().next().value : null;
  lastBarShift = {source:prior?.source??song.lines.join("\n"),result,first,last,only,distance,total};
  const sum = total!=null ? "(合わせて"+(total>0?"+":"")+total+")" : "";
  return {source:result,first,last,message:barTarget(song,first,last,only)+(Math.abs(delta)===12 ? "1オクターブ" : "半音")+
    (delta>0?"上げ":"下げ")+"ました"+sum+notice};
}

// 選んだ小節の全部のパートを、強弱の差を残したまま強く、または弱くする。
function strengthenBars(source,first,last,delta,lock=null,only=null) {
  const {song,notice,check,each} = cutBars(source,first,last,lock,{
    following:"進行に従う伴奏です。クリップにしてから強さを変えてください",
  },undefined,only);
  check(song,n=>n);
  const lines = song.lines.slice(), totals = new Set();
  let room = false, within = true;
  each("強さを変えられません",(t,q,events)=>{
    const value = (q.velocity ?? 100)+delta;
    within &&= value>=10 && value<=400;
    room ||= events.some(n=>n.vel!==(delta>0 ? 127 : 1));
    totals.add(value);
    placeOption(lines,t,q,"velocity",value,100);
  });
  // 端に届いたパートだけを止めると、戻した時にパートどうしの釣り合いが変わる。全部が届くまで一緒に動かす。
  if (!room || !within) throw Error("これ以上"+(delta>0 ? "強く" : "弱く")+"できません"+notice);
  const value = totals.values().next().value;
  const sum = totals.size!==1 ? "" : value===100 ? "(もとの強さ)" : "(もとの"+value+"%)";
  return {source:lines.join("\n"),first,last,
    message:barTarget(song,first,last,only)+(delta>0?"強く":"弱く")+"しました"+sum+notice};
}

function shiftBarsUI(group,get,commit) {
  // 名前を一つにして、下げると上げるを隣に置く。
  const titles = [];
  for (const [name,run,step,down,up] of [
    ["半音",shiftBars,1,["shiftDown","半音下げる"],["shiftUp","半音上げる"]],
    ["強さ",strengthenBars,10,["softer","弱くする"],["louder","強くする"]],
  ]) {
    const pair = document.createElement("span");
    pair.className = "barStep";
    pair.append(name);
    for (const [[id,verb],text,delta] of [[down,"−",-step],[up,"+",step]]) {
      const button = document.createElement("button");
      button.id = id;
      button.textContent = text;
      titles.push(()=>{
        button.title = "選んだ小節を"+(get()?.part==null ? "全部のパートで" : trackLabel(tr)+"だけ")+verb;
        button.setAttribute("aria-label",button.title);
      });
      titles.at(-1)();
      button.onclick = e=>{
        e.stopPropagation();
        const [first,last] = get();
        commit(()=>run(src,first,last,delta,protection,get().part),"shift");
        button.focus({preventScroll:true});
      };
      pair.append(button);
    }
    group.append(pair);
  }
  return ()=>titles.forEach(name=>name());
}

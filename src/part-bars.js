// そのパートの音が、この小節にあるか。ミュート中の音も数える。
function partHasNotes(song,ti,first,last) {
  const from = song.grid.at(first), to = song.grid.at(last);
  return song.tracks[ti].places.some(q=>q.start<to && q.stop>from &&
    [...placedNotes(q,song.bar,()=>{})].some(n=>n.start<to && n.start+n.len>from));
}
// 一つのパートだけの、選んだ小節を扱う。曲の長さも、ほかのパートも動かさない。
// 曲全体の小節を動かす書き換えに任せ、できた中からそのパートだけを取り出す。
function partBars(source,ti,op,first,last,at=first,from=source) {
  const song = parse(source), {grid} = song, name = song.tracks[ti].name, count = last-first, id = {};
  const width = (g,a) => Array.from({length:count},(_,i)=>g.at(a+i+1)-g.at(a+i)).join();
  const empty = (text,a,b) => {
    if (a>=b) return text;
    const edit = rangeEditor();
    return edit(edit(text,"delete",a,b,a,id).source,"space",a,b,a,id).source;
  };
  // ほかのパートのフリーズは、このパートの小節を直す妨げにならない。取り出すのはこのパートだけなので、外した写しで作る。
  const thaw = text=>{
    const made = parse(text), lines = made.lines.slice(), drop = new Set();
    for (const t of made.tracks) if (t.name!==name && t.vst && t.vst.freeze!=="-") {
      for (const r of t.regions ?? []) if (r.id===t.vst.freeze) drop.add(r.row);
      lines[t.vst.row] = lines[t.vst.row].replace(/\S+(\s*)$/,"-$1");
    }
    return lines.filter((_,i)=>!drop.has(i)).join("\n");
  };
  // cover は、音がなくても、選んだ小節全体を一つの空のクリップにする。
  const clear = op==="clear" || op==="cover";
  let whole;
  if (clear) {
    if (op==="clear" && !partHasNotes(song,ti,first,last)) return {source,first,last};
    whole = empty(thaw(source),first,last);
  }
  else {
    if (!Number.isSafeInteger(at) || at<1) throw Error("入れる位置を選び直してください");
    if (at===first && from===source) return {source,first,last};
    const origin = from===source ? song : parse(from);
    // 音のない小節で、音のある小節を消してしまわない。
    if (!partHasNotes(origin,origin.tracks.findIndex(x=>x.name===name),first,last)) throw Error("選んだ小節に、このパートの音がありません");
    if (width(origin.grid,first)!==width(grid,at)) throw Error("拍子の違う小節へは入れられません");
    const edit = rangeEditor();
    edit(thaw(from),"copy",first,last,at,id);
    whole = edit(edit(thaw(source),"delete",at,at+count,at,id).source,"paste",first,last,at,id).source;
    if (op==="move") whole = empty(whole,at>first ? first : Math.max(first,at+count),at>first ? Math.min(last,at) : last);
  }
  const made = parse(whole), t = made.tracks.find(x=>x.name===name), old = song.tracks[ti];
  const lines = song.lines.slice(), drop = new Set();
  // 曲の長さを保つために入った空のクリップは、消した小節の空のクリップと重なるので外す。
  if (clear) for (const q of t.places) {
    if (q.implicit || q.start<grid.at(first) || q.stop>grid.at(last)) continue;
    drop.add(q.row);
    if (t.places.every(o=>o===q || o.clip!==q.clip)) for (let i=q.clip.row;i<=q.clip.end;i++) drop.add(i);
  }
  const part = made.lines.slice(t.row,t.end+1).filter((_,i)=>!drop.has(t.row+i));
  lines.splice(old.row,old.end-old.row+1,...part);
  // 消した小節には空のクリップを残し、下のマス目ですぐ打ち直せるようにする。
  if (clear) {
    const names = new Set(made.tracks.flatMap(x=>x.clips.map(c=>c.name))), length = grid.at(last)-grid.at(first);
    let n = 1;
    while (names.has("part"+n)) n++;
    const end = old.row+part.length-1, clip = "part"+n;
    const bars = Math.ceil(length/song.bar);
    if (t.places[0]?.implicit) lines.splice(end,0,"  at bar 1 use "+t.places[0].clip.name);
    lines.splice(end,0,"  clip "+clip+" {","    bars "+bars,...(bars*song.bar===length ? [] : ["    span "+length]),"  }",
      "  at bar "+first+" use "+clip);
  }
  const text = lines.join("\n"), after = parse(text);
  // 取り出したパートが、曲全体を書き換えた時と違う所で鳴るなら、何も変えない。
  const sound = (s,i)=>s.plan.notes.filter(n=>n.track===i).map(n=>[n.start,n.len,n.pitch,n.vel].join()).sort().join("|");
  if (sound(after,ti)!==sound(made,made.tracks.indexOf(t)))
    throw Error("このパートは小節ごとに分けられません。クリップ全体を選んでください");
  return {source:text,first:clear ? first : at,last:clear ? last : at+count,
    // 置いた所にもともと音があったら、置き換えたことを伝える。
    over:!clear && partHasNotes(song,ti,op==="move" && at<first ? at : Math.max(at,op==="move" ? last : at),
      op==="move" && at<first ? Math.min(first,at+count) : at+count)};
}

const partMoved = (t,first,last,done,word) => trackLabel(t)+"の"+barSpan(first,last)+
  (done.over ? "で、"+barSpan(done.first,done.last)+"を置き換えました" : "を、"+barSpan(done.first,done.last)+word);
const PartBars = (() => {
  let held;
  function copy(first,last) {
    held = {source:src,name:tr.name,first,last,song:songIdentity,note:localCopy};
    CarryBars.copy(src,first,last,tr.name);
    msg(trackLabel(tr)+"の"+barSpan(first,last)+"をコピーしました");
  }
  const ready = () => !!held && held.song===songIdentity && held.note===localCopy;
  // コピーした後に曲を直していても、写すのはコピーした時の音。
  function put(at) {
    const i = model.tracks.findIndex(t=>t.name===held.name);
    if (i<0) throw Error("コピーしたパートが、今の曲にありません");
    const done = partBars(src,i,"copy",held.first,held.last,at,held.source);
    return {i,...done,message:partMoved(model.tracks[i],held.first,held.last,done,"へ入れました")};
  }
  return {copy,ready,put,forget:()=>held = null};
})();
if (typeof module !== "undefined") module.exports = {partBars};

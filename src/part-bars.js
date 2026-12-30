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
  let whole;
  if (op==="clear") whole = empty(source,first,last);
  else {
    if (!Number.isSafeInteger(at) || at<1) throw Error("入れる位置を選び直してください");
    if (at===first && from===source) return {source,first,last};
    if (width(from===source ? grid : parse(from).grid,first)!==width(grid,at)) throw Error("拍子の違う小節へは入れられません");
    const edit = rangeEditor();
    edit(from,"copy",first,last,at,id);
    whole = edit(edit(source,"delete",at,at+count,at,id).source,"paste",first,last,at,id).source;
    if (op==="move") whole = empty(whole,at>first ? first : Math.max(first,at+count),at>first ? Math.min(last,at) : last);
  }
  const made = parse(whole), t = made.tracks.find(x=>x.name===name), old = song.tracks[ti];
  const lines = song.lines.slice();
  lines.splice(old.row,old.end-old.row+1,...made.lines.slice(t.row,t.end+1));
  const text = lines.join("\n"), after = parse(text);
  // 取り出したパートが、曲全体を書き換えた時と違う所で鳴るなら、何も変えない。
  const sound = (s,i)=>s.plan.notes.filter(n=>n.track===i).map(n=>[n.start,n.len,n.pitch,n.vel].join()).sort().join("|");
  if (sound(after,ti)!==sound(made,made.tracks.indexOf(t)))
    throw Error("このパートは小節ごとに分けられません。クリップ全体を選んでください");
  return {source:text,first:op==="clear" ? first : at,last:op==="clear" ? last : at+count};
}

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
    return {i,...partBars(src,i,"copy",held.first,held.last,at,held.source),
      message:trackLabel(model.tracks[i])+"の"+barSpan(held.first,held.last)+"を、"+barSpan(at,at+held.last-held.first)+"へ入れました"};
  }
  return {copy,ready,put,forget:()=>held = null};
})();
if (typeof module !== "undefined") module.exports = {partBars};

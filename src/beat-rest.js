// 小節の途中から終わりまで、鳴っている音を止める。サビの前で一瞬止めるなど。小節の長さは変えない。
// 伸びている音は手前で切り、終わりを越えて伸びる音は、次の小節の頭からまた鳴らす。
function restBars(source,a,b,only=null,lock=null) {
  let song = parse(source);
  const kept = new Set([...(lock?.manual ?? (lock?.name ? [lock.name] : [])),...(lock?.keep ?? [])]);
  const sounding = s=>s.plan.notes.filter(n=>(only==null || n.track===only) && n.start<b && n.start+n.len>a);
  if (!sounding(song).length) throw Error("ここには止める音がありません");
  for (let i=0;i<song.tracks.length;i++) {
    if (only!=null && i!==only || !sounding(song).some(n=>n.track===i)) continue;
    const name = trackLabel(song.tracks[i]), t = song.tracks[i];
    if (t.vst && t.vst.freeze!=="-") throw Error(name+" はフリーズを解除してください");
    if (kept.has(t.name)) throw Error(name+" は音符の固定またはパートの保護を解除してください");
    for (let j=0;j<song.tracks[i].places.length;j++) {
      const q = song.tracks[i].places[j];
      if (q.stop<=a || q.start>=b) continue;
      const from = Math.max(0,Math.round((a-q.start)/q.factor)), to = Math.round((b-q.start)/q.factor);
      const end = Math.round((q.stop-q.start)/q.factor);
      const shared = song.tracks[i].places.filter(x=>x.name===q.name).length>1;
      const mine = shared || !!q.overrides, clip = mine ? localNotes(q,()=>{}) : q.clip;
      const changed = new Map(), added = [];
      for (const n of clip.notes) {
        if (n.start>=to || n.start+n.len<=from) continue;
        changed.set(n,n.start<from ? {...n,len:from-n.start} : null);
        if (n.start+n.len>to && to<end) added.push({...n,start:to,len:n.start+n.len-to});
      }
      if (changed.size) song = parse(writeNotes(song,q,q.clip,mine,changed,added,end));
    }
    if (sounding(song).some(n=>n.track===i)) throw Error(name+" はここだけ止められません。「連動を解除」か伴奏の設定を確かめてください");
  }
  return song.lines.join("\n");
}

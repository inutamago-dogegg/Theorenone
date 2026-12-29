// 別の曲でコピーした小節を、今の曲へパートとして足す。今の曲の小節やパートは動かさない。
// 拍で写すので、速さは今の曲に合う。持って来るのは、コピーした時に聴こえていたパートだけ。
const CarryBars = (() => {
  let held;
  const sound = /^\s*(instrument|mix|fx|tone|vst|vst_ports|sample|insert|processor)\s/;
  function copy(source,first,last) {
    held = {source,first,last,song:songIdentity,note:localCopy};
  }
  // 後から音符やクリップをコピーしたら、そちらを貼る。
  const ready = () => !!held && held.song !== songIdentity && held.note === localCopy;
  function add(source,copied,at) {
    const from = parse(copied.source), to = parse(source);
    const a = from.grid.at(copied.first), b = from.grid.at(copied.last), span = b-a;
    const {notes} = pedalPlayback(from.plan), used = new Set(to.tracks.map(t => t.name)), names = [], blocks = [];
    const begin = to.grid.at(at), lines = to.lines.slice(), adds = [];
    const instrument = (song,t) => song.lines[t.instrument]?.trim();
    from.tracks.forEach((track,i) => {
      const rows = notes.filter(n => n.track === i && n.start < b && n.start+n.len > a &&
        // 前の小節からはみ出した切れ端は写さない。伸ばしている音は頭から鳴らす。
        (n.start >= a || n.start+n.len-a >= Math.min(480,n.len/2))).map(n => {
        const start = Math.max(0,Math.round(n.start-a));
        return "    "+noteText({...n,spelling:null,start,len:Math.max(1,Math.round(Math.min(n.start+n.len,b)-a)-start)});
      });
      if (!rows.length) return;
      const clip = ["    bars "+Math.ceil(span/to.bar),...(span%to.bar ? ["    span "+span] : []),...rows,"  }"];
      // 続けて貼る時は、前に貼った同じ名前と音のパートの、空いている所へ入れる。
      const same = to.tracks.find(t => !names.includes(t.name) && !t.apply && (!t.vst || t.vst.freeze === "-") &&
        (t.name === track.name || t.name.startsWith(track.name+"_") && /^\d+$/.test(t.name.slice(track.name.length+1))) &&
        instrument(to,t) && instrument(to,t) === instrument(from,track) &&
        !t.places.some(q => q.start < begin+span && q.stop > begin));
      if (same) {
        let id = 1;
        while (same.clips.some(x => x.name === "part"+id)) id++;
        names.push(same.name);
        adds.push([same.end,["  clip part"+id+" {",...clip,"  at bar "+at+" use part"+id]]);
        return;
      }
      let name = track.name;
      for (let n = 2; used.has(name); n++) name = track.name+"_"+n;
      used.add(name);
      names.push(name);
      const body = from.lines.slice(track.row+1,track.end), inside = body.findIndex(s => /\{\s*$/.test(s));
      const head = (inside < 0 ? body : body.slice(0,inside)).filter(s => sound.test(s) || /^\s*\/\/ @track-meta /.test(s))
        .map(s => s.replace(/^(\s*mix\s+\S+\s+\S+)\s+\S+\s+\S+/,"$1 0 0"));
      blocks.push("track "+name+" {",...head,"  clip part1 {",...clip,"  at bar "+at+" use part1","}");
    });
    if (!names.length) throw Error("コピーした小節に、鳴っている音符がありません");
    lines.splice(Math.max(...to.tracks.map(t => t.end))+1,0,...blocks);
    for (const [row,block] of adds.sort((x,y) => y[0]-x[0])) lines.splice(row,0,...block);
    return {source:lines.join("\n"),names,first:at,last:at+Math.ceil(span/to.bar)};
  }
  const paste = () => put(held);
  // 参考の欄で選んだ小節を、同じ入れ方で今の位置へ入れる。
  const insert = (source,first,last) => put({source,first,last});
  function put(copied) {
    const at = Math.floor(model.grid.number(tick));
    let done;
    if (!repeatSelection.commit(() => done = add(src,copied,at),"carry")) return;
    const i = model.tracks.findIndex(t => t.name === done.names[0]), begin = model.grid.at(at);
    select(i,model.tracks[i].places.findIndex(q => q.start === begin),true);
    seek(begin,false);
    if (playing) start(null,true);
    const labels = done.names.map(name => trackLabel(model.tracks.find(t => t.name === name)));
    const span = (from,count) => (count > 1 ? from+"〜"+(from+count-1) : from)+"小節";
    msg(span(copied.first,copied.last-copied.first)+"を"+span(at,copied.last-copied.first)+"目へ入れました　"+(labels.length > 3 ? labels.length+"つのパート" : labels.join("・")));
  }
  return {copy,ready,add,paste,insert};
})();

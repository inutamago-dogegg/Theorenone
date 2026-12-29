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
    from.tracks.forEach((track,i) => {
      const rows = notes.filter(n => n.track === i && n.start < b && n.start+n.len > a &&
        // 前の小節からはみ出した切れ端は写さない。伸ばしている音は頭から鳴らす。
        (n.start >= a || n.start+n.len-a >= Math.min(480,n.len/2))).map(n => {
        const start = Math.max(0,Math.round(n.start-a));
        return "    "+noteText({...n,spelling:null,start,len:Math.max(1,Math.round(Math.min(n.start+n.len,b)-a)-start)});
      });
      if (!rows.length) return;
      let name = track.name;
      for (let n = 2; used.has(name); n++) name = track.name+"_"+n;
      used.add(name);
      names.push(name);
      const body = from.lines.slice(track.row+1,track.end), inside = body.findIndex(s => /\{\s*$/.test(s));
      const head = (inside < 0 ? body : body.slice(0,inside)).filter(s => sound.test(s) || /^\s*\/\/ @track-meta /.test(s))
        .map(s => s.replace(/^(\s*mix\s+\S+\s+\S+)\s+\S+\s+\S+/,"$1 0 0"));
      blocks.push("track "+name+" {",...head,"  clip part1 {","    bars "+Math.ceil(span/to.bar),
        ...(span%to.bar ? ["    span "+span] : []),...rows,"  }","  at bar "+at+" use part1","}");
    });
    if (!names.length) throw Error("コピーした小節に、鳴っている音符がありません");
    const lines = to.lines.slice();
    lines.splice(Math.max(...to.tracks.map(t => t.end))+1,0,...blocks);
    return {source:lines.join("\n"),names,first:at,last:at+Math.ceil(span/to.bar)};
  }
  function paste() {
    const at = Math.floor(model.grid.number(tick));
    let done;
    if (!repeatSelection.commit(() => done = add(src,held,at),"carry")) return;
    select(model.tracks.findIndex(t => t.name === done.names[0]),0,true);
    seek(model.grid.at(at),false);
    if (playing) start(null,true);
    const labels = done.names.map(name => trackLabel(model.tracks.find(t => t.name === name)));
    msg(at+"小節目に"+(labels.length > 3 ? labels.length+"つのパート" : labels.map(s => "「"+s+"」").join(""))+"を足しました");
  }
  return {copy,ready,add,paste};
})();

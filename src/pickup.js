// 小節の頭より前から始まる旋律。数えている間に弾いた音を、頭の前の小節へ入れる。
const Pickup = (() => {
  // 頭の音へ一拍以内でつながる音だけを、弾き始めの音とみなす。鍵盤を確かめただけの音は入れない。
  function lead(early,first,beat) {
    const out=[];
    for (const n of early.slice().sort((a,b)=>b.at-a.at)) {
      if (first-n.at>beat*1.1) break;
      out.unshift(n);
      first=n.at;
    }
    return out;
  }
  const plain=(song,t,q)=>!q.implicit && !q.overrides && !q.section && !q.feelMap && !q.reverse && !q.transpose &&
    q.invert==null && q.factor===1 && !q.clip.generated && t.places.filter(o=>o.name===q.name).length===1 &&
    !song.tracks.some(o=>o!==t && o.clips.includes(q.clip));
  // notes の位置は曲の先頭から数える。曲の先頭より前の音があれば、全部のパートの前に1小節空ける。
  function write(source,song,track,head,notes,identity) {
    let shift=0;
    if (notes.some(n=>n.start<0)) {
      source=rangeEditor()(source,"space",1,2,1,identity).source;
      song=parse(source);
      shift=song.grid.at(2);
      if (notes.some(n=>n.start+shift<0)) return null;
    }
    const moved=notes.map(n=>({...n,start:n.start+shift})), end=head+shift;
    const bar=Math.floor(song.grid.number(Math.min(...moved.map(n=>n.start)))), from=song.grid.at(bar);
    const t=song.tracks[track], lines=source.split("\n"), cr=source.includes("\r\n") ? "\r" : "";
    const there=t.places.filter(q=>q.start<end && q.stop>from), home=there[0];
    if (there.length) {
      if (there.length>1 || home.start>from || home.stop<end || !plain(song,t,home)) return null;
      lines.splice(home.clip.end,0,...moved.map(n=>"    "+noteText({...n,start:n.start-home.start})+cr));
    } else {
      const used=new Set(t.clips.map(c=>c.name)), width=end-from;
      let i=1;
      while (used.has("part"+i)) i++;
      const clip={bars:Math.ceil(width/song.bar),span:width%song.bar ? width : 0,notes:moved.map(n=>({...n,start:n.start-from}))};
      lines.splice(t.end,0,...[...isolatedText(clip,"part"+i),"  at bar "+bar+" use part"+i].map(s=>s+cr));
    }
    return {source:lines.join("\n"),shift};
  }
  // 複製した小節の頭へも、元の頭と同じ弾き始めの音を入れる。前の小節の終わりに音があれば、重ねずそのままにする。
  function repeat(before,after,first,last,identity) {
    const song=parse(before), out={source:after,count:0,bar:last-1}, beat=960;
    if (first<2) return out;
    const from=song.grid.at(first), to=song.grid.at(last), room=from-song.grid.at(first-1);
    song.tracks.forEach((t,i)=>{
      if (drumPart(song,t)) return;
      const notes=t.places.flatMap(q=>[...placedNotes(q,song.bar,()=>{})]).sort((a,b)=>a.start-b.start);
      const head=notes.find(n=>n.start>=from);
      if (!head || head.start>=from+beat/4) return;
      const early=lead(notes.filter(n=>n.start<from).map(n=>({...n,at:n.start})),head.start,beat);
      // 一小節より長くつながっていれば、弾き始めではなく前から続く旋律。
      if (!early.length || from-early[0].start>=room) return;
      const start=early[0].start-from+to;
      if (start<from || notes.some(n=>n.start<to && n.start+n.len>start+beat/4)) return;
      const done=write(out.source,parse(out.source),i,to,early.map(n=>({...n,start:n.start-from+to})),identity);
      if (!done) return;
      out.source=done.source;
      out.count+=early.length;
    });
    return out;
  }
  return {lead,write,repeat};
})();

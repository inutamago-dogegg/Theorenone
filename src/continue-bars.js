// 選んだ小節で弾いた形を、同じパートの続きへ、小節ごとの和音に合わせて置く。
const ContinueBars = (() => {
  const pc=n=>(n%12+12)%12;
  const steps=[[3,4],[6,7,8],[9,10,11]];
  // 根音の動きに合わせて動かす。3度、5度、7度は、行き先の和音にある高さへ。
  function move(pitch,from,to) {
    if (!from || !to) return pitch;
    const degree=pc(pitch-from.root), step=steps.find(s=>s.includes(degree));
    const tones=c=>c.tones.map(t=>pc(t-c.root));
    const next=step && tones(from).includes(degree) && tones(to).find(d=>step.includes(d));
    return pitch+pc(to.root-from.root+5)-5+(typeof next==="number" ? next-degree : 0);
  }
  // どこまで続けるか。ほかのパートが鳴り終わるか、このパートに次の音がある小節の手前まで。
  function plan(song,track,first,last) {
    const t=song.tracks[track], {grid}=song, a=grid.at(first), b=grid.at(last);
    const notes=t.places.flatMap(q=>[...placedNotes(q,song.bar,()=>{})]);
    const source=notes.filter(n=>n.start>=a && n.start<b);
    if (!source.length) return null;
    let end=0;
    for (const n of song.plan.notes) if (n.track!==track) end=Math.max(end,n.start+n.len);
    let stop=Math.ceil(grid.number(end));
    for (const n of notes) if (n.start>=b) stop=Math.min(stop,grid.position(n.start).bar);
    return stop>last ? {source,stop} : null;
  }
  function notesFor(song,track,first,last,{source,stop},plain) {
    const {grid}=song, out=[];
    const {chords}=bassInput(song,[first,stop-1]);
    const chord=at=>chords.find(c=>c.start<=at && c.end>at);
    const drums=drumPart(song,song.tracks[track]);
    for (let bar=last;bar<stop;bar++) {
      const model=first+(bar-last)%(last-first), from=grid.at(model), to=grid.at(bar), end=grid.at(bar+1);
      for (const n of source) {
        if (n.start<from || n.start>=grid.at(model+1)) continue;
        const start=to+n.start-from;
        if (start>=end) continue;
        const pitch=drums || plain ? n.pitch : move(n.pitch,chord(n.start),chord(start));
        // 曲の最後を越えて伸ばさない。
        out.push({...n,start,len:Math.min(n.len,grid.at(stop)-start),pitch:pitch<0 ? pitch+12 : pitch>127 ? pitch-12 : pitch});
      }
    }
    return out;
  }
  function write(source,song,track,first,last,plain=false) {
    const found=plan(song,track,first,last);
    if (!found) throw Error("選んでいるパートの、音がある小節を選んでください");
    const t=song.tracks[track], {grid}=song, b=grid.at(last), end=grid.at(found.stop);
    if (t.vst?.freeze && t.vst.freeze!=="-") throw Error("フリーズを解除してください");
    const notes=notesFor(song,track,first,last,found,plain);
    const lines=song.lines.slice(), cr=source.includes("\r\n") ? "\r" : "";
    const own=q=>!q.implicit && !q.overrides && !q.section && !q.feelMap && !q.reverse && !q.transpose && q.invert==null && q.factor===1 &&
      !q.clip.generated && !q.clip.span && q.clip.size!=null && q.clip.row>t.row && q.clip.end<t.end &&
      t.places.filter(o=>o.name===q.name).length===1 && !song.tracks.some(o=>o!==t && o.clips.includes(q.clip));
    const later=t.places.filter(q=>q.stop>b && q.start<end);
    const home=t.places.find(q=>q.start<b && q.stop>=b);
    // 弾いたクリップを延ばせるなら、一つのクリップのまま続ける。
    if (home && own(home) && !later.some(q=>q!==home)) {
      if (home.stop<end)
        lines[home.clip.size]=lines[home.clip.size].replace(/bars\s+\d+/,"bars "+Math.ceil((end-home.start)/song.bar));
      lines.splice(home.clip.end,0,...notes.map(n=>"    "+noteText({...n,start:n.start-home.start})+cr));
    } else {
      if (later.length) throw Error("この先にあるクリップが音のない場所をふさいでいます。消すか動かしてから続けてください");
      const used=new Set(t.clips.map(c=>c.name));
      let i=1;
      while (used.has("part"+i)) i++;
      const width=end-b, clip={bars:Math.ceil(width/song.bar),span:width%song.bar ? width : 0,notes:notes.map(n=>({...n,start:n.start-b}))};
      lines.splice(t.end,0,...[...isolatedText(clip,"part"+i),"  at bar "+last+" use part"+i].map(s=>s+cr));
    }
    return {source:lines.join("\n"),stop:found.stop};
  }
  // 旋律だけ先まで弾いた時に、選んだ小節で終わっているほかのパート。
  const others=(song,track,first,last)=>song.tracks.flatMap((_,i)=>i!==track && plan(song,i,first,last) ? [i] : []);
  function writeOthers(source,song,track,first,last) {
    const from=song.grid.at(last), heads=new Set();
    // 先の小節に和音があれば、それに合わせる。旋律しか無ければ、選んだ小節をそのまま繰り返す。
    const chords=song.plan.notes.some(n=>{
      if (n.start<from || drumPart(song,song.tracks[n.track])) return false;
      const key=n.track+":"+n.start;
      return heads.has(key) || !heads.add(key);
    });
    for (const i of others(song,track,first,last)) {
      source=write(source,song,i,first,last,!chords).source;
      song=parse(source);
    }
    return source;
  }
  return {move,plan,write,others,writeOthers};
})();
if (typeof module!=="undefined") module.exports=ContinueBars;

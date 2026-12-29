// 和音を替えた小節で、ベースを新しい和音の同じ役目の音へ動かす。刻み、長さ、強さはそのまま。
const ChordFollow = (() => {
  // 替える前の和音。読み取れない所は動かさない。
  function name(song,track,a,b) {
    const text=ChordModel.names(song,[{ti:track,a,b}])[0];
    if (!text || text==="—") return null;
    const pick=ChordModel.readNames(text).groups[0][0][0];
    return {root:pick.root,kind:pick.kind};
  }
  const tones=c=>({root:c.root,tones:ChordModel.pitches(c)});
  // 差し替えの前後で和音が違う所だけを、直す範囲とする。
  function change(song,track,a,b,to) {
    const from=name(song,track,a,b);
    return from && (from.root!==to.root || from.kind!==to.kind) ? {a,b,from,to:{root:to.root,kind:to.kind}} : null;
  }
  function parts(song,changes) {
    if (!changes.length) return [];
    const a=Math.min(...changes.map(c=>c.a)), b=Math.max(...changes.map(c=>c.b));
    const last=song.grid.position(b-1).bar;
    const {parts}=readSongBeats(song,[song.grid.position(a).bar,last],()=>{});
    // 名前や楽器で分からなくても、一音ずつの低いパートはベースとみなす。
    const deep=t=>{
      const list=(t.performance??[]).map(n=>n.pitch).sort((x,y)=>x-y);
      return list.length && list[list.length>>1]<52;
    };
    return song.tracks.flatMap((t,i)=>(parts[i].role==="bass" || parts[i].role==="other" && deep(t)) && !t.vst && !t.zones && !t.follow && !t.apply &&
      t.performance?.some(n=>changes.some(c=>n.start>=c.a && n.start<c.b)) ? [i] : []);
  }
  function write(source,song,changes) {
    for (const track of parts(song,changes)) for (let pi=0;pi<song.tracks[track].places.length;pi++) {
      const {start,stop}=song.tracks[track].places[pi];
      const here=changes.filter(c=>c.a<stop && c.b>start);
      if (!here.length) continue;
      const s=ChordModel.open(source,song,{ti:track,pi,a:start,b:stop});
      source=ChordModel.repitch(s,n=>{
        const c=here.find(c=>n.start>=c.a && n.start<c.b);
        return c ? ContinueBars.move(n.pitch,tones(c.from),tones(c.to)) : n.pitch;
      },source);
      song=parse(source);
    }
    return source;
  }
  return {change,parts,write};
})();
if (typeof module!=="undefined") module.exports=ChordFollow;

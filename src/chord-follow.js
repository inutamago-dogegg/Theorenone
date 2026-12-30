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
  // 参考曲などから先に入れたベースは、弾いている和音がどこにも書かれていない。小節の頭の音を根音とみなす。
  function guess(song,track,placed) {
    const low=parts(song,placed).find(i=>i!==track);
    if (low==null) return [];
    const notes=song.tracks[low].performance, found=[];
    let clash=false, heads=0;
    for (const {a,b,pick} of placed) {
      const here=notes.filter(n=>n.start>=a && n.start<b).sort((x,y)=>x.start-y.start || x.pitch-y.pitch);
      const head=here.find(n=>n.start<a+240);
      if (!head || pick.bass!=null) continue;
      heads++;
      const root=head.pitch%12, heard=d=>here.some(n=>(n.pitch-root)%12===d);
      if (root===pick.root) continue;
      clash||=!ChordModel.pitches(pick).some(x=>x%12===root);
      const minor=heard(3) && !heard(4), seventh=heard(10);
      found.push({a,b,from:{root,kind:heard(6) && !heard(7) ? minor && seventh ? "m7b5" : "dim" : minor ? seventh ? "m7" : "m" : seventh ? "7" : heard(11) ? "maj7" : ""},
        to:{root:pick.root,kind:pick.kind}});
    }
    // 第三音や第五音から入るベースは残す。和音に無い音で入るか、半分以上が根音でない時だけ、別の和音とみなす。
    return clash || found.length*2>=heads ? found : [];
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
  return {change,guess,parts,write};
})();
if (typeof module!=="undefined") module.exports=ChordFollow;

// 選んだ小節を、選んでいるパートだけ弾き直す。弾き始めたら、その小節の前の音と入れ替わる。
const Retake = (() => {
  let current;
  // どの打ち直しも、始める前の譜面から作る。一度の取り消しで元に戻る。
  function score(a,b) {
    const song=model, place=p, clip=c, local=onlyHere || p.overrides;
    const span=clip.span??clip.bars*song.bar, f=place.factor;
    const from=Math.max(0,Math.round((a-place.start)/f)), to=Math.min(span,Math.round((b-place.start)/f));
    if (from>=to) return null;
    const changed=new Map();
    for (const n of clip.notes) {
      if (n.start>=from && n.start<to) changed.set(n,null);
      else if (n.start<from && n.start+n.len>from) changed.set(n,{...n,len:from-n.start});
    }
    const next=n=>changed.has(n) ? changed.get(n) : n;
    function render(hits) {
      const lines=song.lines.slice(), added=hits.filter(n=>n.start>=from && n.start<to);
      for (const n of added) n.len=Math.max(1,Math.min(n.len,to-n.start));
      if (local) {
        const text=overrideText([...changed.keys()],next,added,place);
        if (place.implicit) lines.splice(place.row,0,"  "+text);
        else patch(lines,place.row,text);
      } else if (clip.generated) {
        patch(lines,clip.row,"clip "+clip.name+" {");
        lines.splice(clip.row+1,0,"    origin { "+clip.generated+" }","    bars "+clip.bars,
          ...[...clip.notes.map(next).filter(Boolean),...added].map(n=>"    "+noteText(n)),"  }");
      } else {
        lines.splice(clip.end,0,...added.map(n=>"    "+noteText(n)));
        for (const row of new Set([...changed.keys()].map(n=>n.row)))
          rewriteNoteRow(lines,clip,row,clip.notes.filter(n=>n.row===row).map(next).filter(Boolean));
      }
      return lines.join("\n");
    }
    return {render,begin:place.start+from*f,end:place.start+to*f};
  }
  function begin(first,last,notify) {
    if (current) return stop();
    if (playing) stop();
    const at=model.grid.at(first), until=model.grid.at(last);
    const j=tr.places.findIndex(q=>q.stop>at && q.start<until);
    if (j<0) return msg("この小節には、選んでいるパートのクリップがありません");
    if (j!==pi) select(ti,j,true);
    repeatSelection.choose(first,last);
    const take=score(at,until), box=$("listening"), identity=songIdentity, track=ti, place=pi;
    if (!take) return msg("繰り返しの元になる小節を選んでください");
    const hits=[];
    let written=src, grouped=false;
    const valid=()=>identity===songIdentity && track===ti && place===pi && written===src && !showA;
    function save() {
      const next=take.render(hits);
      if (next===written) return;
      tap.writing=true;
      try {
        if (!box.writeVoice(next,grouped,true)) return stop();
        grouped=true;
        written=next;
        repeatSelection.choose(first,last);
      } finally { tap.writing=false; }
    }
    function press(n,duration,ms,vel) {
      if (!valid()) return stop();
      const key=Symbol(), pending={};
      liveKeys.set(key,pending);
      preview((p.invert==null ? n.pitch : 2*p.invert-n.pitch)+(p.transpose??0),n.vel,{key,pending},0,chosenVoice());
      const release=()=>{
        if (!held.delete(release)) return;
        pending.tap=!pending.node;
        releaseKey(key);
        n.len=duration();
        hits.push(n);
        if (valid()) save();
      };
      held.add(release);
      return release;
    }
    const held=new Set();
    const tap=current={begin:take.begin,end:take.end,press,
      finish() {
        current=null;
        for (const release of [...held]) release();
        box.tap=null;
        box.tapMode();
        notify();
        // すぐもう一回弾けるように、選んだ小節の頭で待つ。
        if (identity===songIdentity) setTimeout(()=>{ if (!playing && !box.tap && identity===songIdentity) seek(take.begin,false); });
      },
      plan:{...model.plan,notes:model.plan.notes.filter(n=>n.track!==track || n.start<take.begin || n.start>=take.end)}};
    notify();
    start(null,false,null,false,tap).catch(e=>{
      if (current===tap) stop();
      msg(e.message);
    });
  }
  return {begin,active:()=>!!current};
})();

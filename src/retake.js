// クリップの中の音を、消す・縮める(changed)と足す(added)だけ書き換える。クリップの区切りは変えない。
function writeNotes(song,place,clip,local,changed,added,to) {
  const next=n=>changed.has(n) ? changed.get(n) : n;
  const lines=song.lines.slice();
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

// 選んだ小節に、戻す音があるか。パートの外の設定が変わった案は、小節ごと戻せるようにあると答える。
const canRevert=(()=>{
  const read=new Map();
  const outside=m=>m.lines.filter((_,i)=>!m.tracks.some(t=>t.row<=i && i<=t.end)).join("\n");
  return (song,previous,first,last)=>{
    if (!read.has(previous)) {
      if (read.size>8) read.clear();
      read.set(previous,parse(previous));
    }
    const before=read.get(previous);
    if (outside(song)!==outside(before)) return true;
    const heard=m=>{
      const a=m.grid.at(first), b=m.grid.at(last);
      return m.plan.notes.filter(n=>n.start<b && n.start+n.len>a)
        .map(n=>[m.tracks[n.track].name,n.start,n.pitch,n.len,n.vel,n.offsetMs??0,n.cents??0].join(":")).sort().join();
    };
    return heard(song)!==heard(before);
  };
})();

// 選んだ小節の音だけを、前の譜面の同じパートと同じ所の音に戻す。配置が違って重ねられない時は null。
function revertNotes(source,previous,first,last,only) {
  const before=parse(previous), sound=n=>[n.start,n.pitch,n.len,n.vel,n.offsetMs??0,n.cents??0,n.played??0].join(":");
  const settings=["start","stop","factor","transpose","velocity","invert","fill","section"];
  let song=parse(source);
  for (let i=0;i<song.tracks.length;i++) for (let j=0;j<song.tracks[i].places.length;j++) {
    const t=song.tracks[i], q=t.places[j], a=song.grid.at(first), b=song.grid.at(last);
    if (q.stop<=a || q.start>=b || (only && t.name!==only)) continue;
    const old=before.tracks.find(x=>x.name===t.name);
    const was=old?.places.find(x=>settings.every(k=>(x[k]??null)===(q[k]??null)));
    const local=x=>localNotes(x,()=>{}).notes;
    if (old && !was) return null;
    const from=Math.max(0,Math.round((a-q.start)/q.factor)), to=Math.round((Math.min(b,q.stop)-q.start)/q.factor);
    const inside=n=>n.start>=from && n.start<to;
    const now=local(q).filter(inside), then=was ? local(was).filter(inside) : [];
    const kept=new Set(then.map(sound)), have=new Set(now.map(sound));
    const drop=now.filter(n=>!kept.has(sound(n))), add=then.filter(n=>!have.has(sound(n)));
    if (!drop.length && !add.length) continue;
    if (t.follow || t.apply || q.fill || q.section || q.clip.generated) return null;
    const shared=song.tracks.flatMap(x=>x.places).filter(x=>x.clip===q.clip || x.clip.row===q.clip.row).length>1;
    const mine=shared || !!q.overrides;
    const items=mine ? drop : q.clip.notes.filter(n=>drop.some(d=>sound(d)===sound(n)));
    song=parse(writeNotes(song,q,q.clip,mine,new Map(items.map(n=>[n,null])),add.map(n=>({...n})),Infinity));
  }
  const result=song.lines.join("\n");
  if (result===source) return null;
  // 案の変更が全部戻ったら、前の譜面そのものにする。書き方だけ違う譜面を残さない。
  const rest=m=>m.lines.filter((_,i)=>!m.tracks.some(t=>t.clips.some(c=>c.row<=i && i<=c.end))).join("\n");
  const played=m=>JSON.stringify(m.plan.notes.map(n=>[n.track,sound(n)].join()).sort());
  return rest(song)===rest(before) && played(song)===played(before) ? previous : result;
}

// 選んだ小節を、選んでいるパートだけ弾き直す。弾き始めたら、その小節の前の音と入れ替わる。
const Retake = (() => {
  let current, ended=-Infinity;
  // 選んだ小節の終わりを越えて弾き続けた音を、頭へ重ねて入れない。鳴るだけにする。
  const trailing=()=>performance.now()-ended<1200 && !!(ended=performance.now());
  // どの打ち直しも、始める前の譜面から作る。一度の取り消しで元に戻る。
  function score(a,b,song=model,place=p) {
    const clip=place.clip, local=song===model && (onlyHere || p.overrides);
    const span=clip.span??clip.bars*song.bar, f=place.factor;
    const from=Math.max(0,Math.round((a-place.start)/f)), to=Math.min(span,Math.round((b-place.start)/f));
    if (from>=to) return null;
    const changed=new Map();
    for (const n of clip.notes) {
      if (n.start>=from && n.start<to) changed.set(n,null);
      else if (n.start<from && n.start+n.len>from) changed.set(n,{...n,len:from-n.start});
    }
    const render=hits=>writeNotes(song,place,clip,local,changed,hits.filter(n=>n.start>=from && n.start<to),to);
    return {render,place,begin:place.start+from*f,end:place.start+to*f};
  }
  function begin(first,last,notify) {
    if (current) return stop();
    if (playing) stop();
    const at=model.grid.at(first), until=model.grid.at(last);
    const only=repeatSelection.range()?.part, former=src, home=pi;
    const j=tr.places.findIndex(q=>q.stop>at && q.start<until);
    let cover=null;
    // 空いた小節なら、弾く場所を作っておく。何も弾かなければ片付ける。
    if (j<0) clipEdit.make(ti,at,until-at);
    else if (tr.places[j].start<=at && tr.places[j].stop>=until) { if (j!==pi) select(ti,j,true); }
    else {
      // いくつものクリップに分かれた小節や、途中から空いた小節も、選んだ所を最後まで通して弾けるようにする。
      // 前の音は、弾き始めるまで残す。
      try { cover=parse(partBars(src,ti,"cover",first,last).source); }
      catch (e) { return msg(e.message); }
      if (j!==pi) select(ti,j,true);
    }
    if (j<0 && src===former) return;
    const made=j<0 ? src : null;
    repeatSelection.choose(first,last,only);
    const spot=cover?.tracks[ti].places.findIndex(q=>q.start===at && q.stop>=until);
    const take=cover ? score(at,until,cover,cover.tracks[ti].places[spot]) : score(at,until), box=$("listening"), identity=songIdentity, track=ti;
    let place=pi;
    if (!take) return msg("繰り返しの元になる小節を選んでください");
    const hits=[];
    let written=src, grouped=made!=null;
    const valid=()=>identity===songIdentity && track===ti && place===pi && written===src && !showA;
    function save() {
      const next=take.render(hits);
      if (next===written) return;
      tap.writing=true;
      try {
        if (!box.writeVoice(next,grouped,true)) return stop();
        grouped=true;
        written=next;
        if (cover && place!==spot) {
          // 弾いた音の入ったクリップを開く。鳴っている音は止めない。
          box.tap=null;
          select(ti,place=spot,true);
          box.tap=tap;
        }
        repeatSelection.choose(first,last,only);
      } finally { tap.writing=false; }
    }
    function press(n,duration,ms,vel) {
      if (!valid()) return stop();
      const key=Symbol(), pending={};
      liveKeys.set(key,pending);
      preview((take.place.invert==null ? n.pitch : 2*take.place.invert-n.pitch)+(take.place.transpose??0),n.vel,{key,pending},0,chosenVoice());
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
    // 前の小節に音があれば、そこから聴いて続きを弾けるようにする。そこで弾いた音は鳴るだけで、入れない。
    const tm=timeline(model.plan), before=first>1 && model.grid.at(first-1), sounds=(from,to)=>from<take.begin && to>before;
    const lead=before!==false && (model.plan.notes.some(n=>sounds(n.start,n.start+n.len)) ||
      model.plan.regions.some(r=>sounds(r.start,tm.tick(tm.seconds(r.start)+r.length*(r.stretch??100)/100/44100)))) ? before : null;
    function warm(pitch,vel) {
      const key=Symbol(), pending={};
      liveKeys.set(key,pending);
      preview(pitch,vel,{key,pending},0,chosenVoice());
      return ()=>{ pending.tap=!pending.node; releaseKey(key); };
    }
    const tap=current={place:take.place,begin:take.begin,lead,end:take.end,press,warm,
      finish() {
        current=null;
        for (const release of [...held]) release();
        box.tap=null;
        box.tapMode();
        if (made!=null && src===made && past.at(-1)===former && identity===songIdentity) {
          update(past.pop(),false,true);
          select(track,home,true);
          repeatSelection.choose(first,last,only,false);
        }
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
  return {begin,active:()=>!!current,trailing,over(){ ended=performance.now(); }};
})();

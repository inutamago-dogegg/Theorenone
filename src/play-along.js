// 参考曲を鳴らしている間に弾いた音は、曲へは入れずに持っておく。ボタンで、弾いた時のずれごと曲に置く。
const PlayAlong = (() => {
  let passes=[], run;
  const heard=eventMs=>$("waveform")?.heardReference?.(eventMs) ?? null;
  const active=()=>!!heard(performance.now());
  function clear() {
    if (!passes.length) return;
    passes=[];
    paint();
  }
  function press(pitch,vel,eventMs) {
    const at=heard(eventMs);
    if (!at) return;
    if (run!==at.run) { run=at.run; passes=[]; }
    let {seconds,pass}=at;
    // 次の一周の頭は少し早く弾きがち。終わりぎわに弾いた音は、次の周の頭として受け取る。
    const early=(at.b-seconds)/at.rate;
    if (at.loop && early<.08) { seconds=at.a-(at.b-seconds); pass++; }
    const note={pitch,vel,at:seconds-at.a,len:.1,pass,bpm:at.bpm,head:(at.head ?? at.a)-at.a,bar:at.bar ?? 0,meter:at.meter,rate:at.rate,down:eventMs};
    let last=passes.at(-1);
    if (last?.pass!==pass) passes.push(last={pass,notes:[]});
    last.notes.push(note);
    if (passes.length>8) passes.shift();
    paint();
    return up=>{ note.len=Math.max(.02,(up-note.down)/1000*note.rate); };
  }
  // 弾き始めたばかりの周より、一つ前の弾き切った周を選ぶ。
  function best() {
    const now=heard(performance.now()), last=passes.at(-1), before=passes.at(-2);
    return now?.pass===last?.pass && before && before.notes.length>last.notes.length ? before : last;
  }
  function place() {
    const pass=best();
    if (!pass) return;
    if (showA || review) return msg("聴き比べを終えてから置いてください");
    const began=[src,ti,pi], kept=CarryBars.firstTempo(src,pass.notes[0].bpm,pass.notes[0].meter);
    if (kept!==src && !update(kept,true,true)) return;
    $("listening").toPlayhead();
    const local=$("listening").inputPosition(), begin=Math.round(local/step())*step();
    const beat=n=>n.bpm ? n.bpm/60*960 : speedAt();
    function speedAt() { return timeline(model.plan).tick(1); }
    // 参考曲の拍と自分の曲の拍をそろえる。初めの小節より前から弾いていれば、その音も入るように1小節後ろへ置く。
    const {head=0,bar=0}=pass.notes[0], lead=Math.min(...pass.notes.map(n=>n.at))<head-bar/16 ? bar : 0;
    const notes=pass.notes.map(n=>{
      const at=begin+(n.at-head+lead)*beat(n)/p.factor, start=Math.max(begin,Math.round(at/step())*step());
      const played=FeelModel.record(at,start,step(),null);
      const shown=n.pitch-(p.transpose??0);
      return {pitch:p.invert==null?shown:2*p.invert-shown,vel:n.vel,start,
        len:Math.max(1,Math.round(n.len*beat(n)/p.factor)),...(played?{played}:{})};
    });
    const first=Math.min(...notes.map(n=>n.start));
    if (!pasteAcross(notes,first,gridShift(),began)) return;
    followInputNotes(first,Math.max(...notes.map(n=>n.start+n.len)),notes.map(n=>n.pitch));
    clear();
  }
  function paint() {
    const button=$("placePlayed"), rest=$("rest");
    if (!button) return;
    button.hidden=!passes.length;
    rest.hidden=!!passes.length;
    $("listening").paintInput?.();
  }
  return {active,press,place,clear,paint};
})();

// Region offsets count source frames. Fades and the transport count output frames.
const AudioClips = (() => {
  const frames = (r,n=r.length)=>Math.round(n*r.stretch/100);
  const sample = (clock,t)=>Math.floor(clock.seconds(t)*44100+1e-7);
  const end = (clock,r)=>clock.tick((sample(clock,r.start)+frames(r))/44100);
  function change(clock,r,op,at,total=r.offset+r.length) {
    if (op==="delete") return [];
    if (op==="move") return [{...r,start:Math.max(0,at)}];
    if (op==="duplicate") return [r,{...r,start:Math.round(end(clock,r))}];
    const elapsed=sample(clock,at)-sample(clock,r.start);
    const cut=Math.round(elapsed*100/r.stretch);
    const before=r.reverse?total-r.offset-r.length:r.offset;
    const after=total-before;
    function piece(a,b,start) {
      return {...r,start,offset:r.offset+(r.reverse?r.length-b:a),length:b-a,
        fade_in:Math.max(0,r.fade_in-frames(r,Math.max(0,a))),
        fade_out:Math.max(0,r.fade_out-frames(r,Math.max(0,r.length-b)))};
    }
    if (op==="right") return [piece(0,Math.max(1,Math.min(after,cut)),r.start)];
    if (op==="left") {
      const a=Math.max(-before,Math.min(r.length-1,cut));
      const start=a===cut?at:Math.round(clock.tick(Math.max(0,sample(clock,r.start)+frames(r,a))/44100));
      return [piece(a,r.length,start)];
    }
    if (op!=="split" || cut<=0 || cut>=r.length)
      throw Error("音声の内側に再生位置を移動してください");
    if (elapsed<r.fade_in || frames(r)-elapsed<r.fade_out)
      throw Error("フェードの外側で分割してください");
    if (frames(r,cut)!==elapsed || frames(r,r.length-cut)!==frames(r)-elapsed)
      throw Error("この速さでは標本の境目が合いません。再生位置を少し動かしてください");
    return [piece(0,cut,r.start),piece(cut,r.length,at)];
  }
  function peaks(buffer) {
    const l=buffer.getChannelData(0), r=buffer.getChannelData(buffer.numberOfChannels-1);
    const values=new Float32Array(Math.ceil(l.length/256));
    for (let i=0;i<l.length;i++) {
      const j=i>>8;
      values[j]=Math.max(values[j],Math.abs(l[i]),Math.abs(r[i]));
    }
    return {values,length:l.length};
  }
  return {change,peaks,end,frames};
})();

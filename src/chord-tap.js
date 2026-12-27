const ChordTap = (() => {
  let current;
  const simultaneousMs=30;
  const analyses=new WeakMap();
  function state(session) {
    if (!session) return current?.status ?? "";
    if (!analyses.has(session)) {
      const {song,range:{ti,pi,a,b}}=session;
      const place=song.tracks[ti].places[pi];
      const original=place.clip.notes.map(n=>({...n,start:place.start+n.start}));
      const held=ChordRhythm.analyze(original,song.grid,place.start).apply("hold");
      const ends=new Map();
      let available=false;
      for (const t of held.filter(n=>n.start<b && n.start+n.len>a).sort((x,y)=>x.start-y.start)) {
        for (const [pitch,end] of ends) if (end<=t.start) ends.delete(pitch);
        ends.set(t.pitch,Math.max(ends.get(t.pitch)??0,t.start+t.len));
        if (ends.size>1) { available=true; break; }
      }
      analyses.set(session,{original,held,available});
    }
    return analyses.get(session).available;
  }
  function end() {
    if (current) stop();
  }

  // Always cut the original score. A second hit must still find the whole chord.
  function score(session) {
    const {song,source,range:{ti,pi,a:begin}}=session;
    const place=song.tracks[ti].places[pi], {start,stop:end}=place;
    const whole=ChordModel.open(source,song,{ti,pi,a:start,b:end});
    const {original,held}=analyses.get(session);
    const bars=new Map();
    function hit(n) {
      const at=start+n.start;
      if (at<begin || at>=end) return;
      const tones=new Map();
      let until=end;
      for (const t of held) {
        if (t.start>at) until=Math.min(until,t.start);
        else if (t.start+t.len>at) {
          tones.set(t.pitch,t);
          until=Math.min(until,t.start+t.len);
        }
      }
      if (tones.size<2) return;
      const bar=song.grid.position(at).bar;
      const slot=bars.get(bar)??{a:Math.max(begin,song.grid.at(bar)),b:Math.min(end,song.grid.at(bar+1)),hits:new Map()};
      bars.set(bar,slot);
      const item={at,tones:[...tones.values()],vel:n.vel,played:n.played,len:1,until:Math.min(until,slot.b)};
      slot.hits.set(at,item);
      return item;
    }
    function render() {
      const cuts=[...bars.values()].sort((x,y)=>x.a-y.a);
      const indices=[], notes=[];
      original.forEach((n,i)=>{
        let left=n.start;
        const right=left+n.len;
        for (const {a,b} of cuts) {
          if (right<=a) break;
          if (left>=b) continue;
          if (left===n.start) indices.push(i);
          if (left<a) notes.push({...n,start:left,len:a-left});
          left=b;
        }
        if (left!==n.start && left<right) notes.push({...n,start:left,len:right-left});
      });
      for (const {hits} of cuts) {
        const list=[...hits.values()].sort((x,y)=>x.at-y.at);
        list.forEach(({at,tones,vel,played,len,until},i)=>{
          const stop=Math.min(until,list[i+1]?.at??end,at+len);
          for (const {pitch,cents} of tones)
            notes.push({pitch,cents,vel,played,start:at,len:stop-at,offsetMs:0});
        });
      }
      return ChordModel.write(whole,{indices,notes},source).source;
    }
    return {hit,render,begin,end};
  }

  function begin(session,notify) {
    if (current || session.song!==model || session.source!==src || showA || !state(session)) return;
    const take=score(session), box=$("listening"), identity=songIdentity;
    const track=ti, place=pi;
    let last=src, grouped=false, sounding, frame, writing=false;
    const valid=()=>identity===songIdentity && track===ti && place===pi && last===src && !showA;
    function save() {
      if (!valid()) return;
      writing=true;
      try {
        const next=take.render();
        if (next===last) return;
        if (!box.writeVoice(next,grouped,true)) return end();
        grouped=true;
        last=next;
      } catch (e) {
        msg(e.message);
        end();
      } finally { writing=false; }
    }
    function release(short=false) {
      if (!sounding) return;
      const {item,duration,key,pending}=sounding;
      sounding=null;
      pending.tap=short && !pending.node;
      releaseKey(key);
      item.len=duration();
    }
    function press(n,duration,ms) {
      if (!valid()) return end();
      if (sounding && Math.abs(ms-sounding.ms)<simultaneousMs) return;
      const item=take.hit(n);
      if (!item) return;
      release();
      const key=Symbol(), pending={};
      const voice=sounding={item,duration,key,pending,ms};
      liveKeys.set(key,pending);
      const seconds=speed.seconds(item.until)-speed.seconds(item.at);
      const length=Math.max(720,Math.ceil(1920*seconds));
      preview(item.tones.map(t=>t.pitch),item.vel,{key,pending,tones:item.tones,length});
      save();
      return ()=>{
        if (voice!==sounding) return;
        release(true);
        save();
      };
    }
    function finish() {
      current=null;
      cancelAnimationFrame(frame);
      if (sounding) {
        release();
        if (!writing) save();
      }
      box.tap=null;
      box.tapMode();
      notify(true,valid());
    }
    const tap=current={begin:take.begin,end:take.end,press,finish,status:"1小節数えています",
      get writing(){return writing;},
      plan:{...model.plan,notes:model.plan.notes.filter(n=>n.track!==track)}};
    function watch() {
      if (current!==tap) return;
      if (!valid() || !playing) return end();
      if (anchor!=null && ctx.currentTime>=anchor && !tap.ready) {
        tap.ready=true;
        tap.status="どの鍵でも、叩いた所に和音が入ります";
        notify(false);
      }
      if (sounding && playbackBus?.position(ctx.currentTime)>=sounding.item.until) {
        release();
        save();
      }
      frame=requestAnimationFrame(watch);
    }
    start(null,false,null,false,tap).catch(e=>{
      if (current!==tap) return;
      if (box.tap===tap) end();
      else finish();
      msg(e.message);
    });
    notify(false);
    frame=requestAnimationFrame(watch);
  }
  return {begin,end,state};
})();

// Editing metadata never goes into the serialized audio plan.
const FeelModel = (() => {
  const defaults = {tight:100,bounce:0,division:8,scatter:0,roll:42};
  const legacyKeys = {
    quantize:["quantize"], swing:["swing"], groove:["groove","blend"],
    jitter:["timing","strength","duration","seed"]
  };
  const limits = [24,8];
  const indexes = new WeakMap();
  function index(notes) {
    const ranges = new WeakMap(), offsets = new WeakMap();
    const data = {ranges,offsets,add(p,first,audible,tail) {
      ranges.set(p,{first,last:notes.length,audible,tail,active:active(p)});
      for (let i=first;i<notes.length;i++) if (notes[i].offsetMs) offsets.set(notes[i],p);
    }};
    indexes.set(notes,data);
    return data;
  }
  const active = p => !!(p.bounce || p.scatter || p.feelMap ||
    (p.tight < 100 && p.clip.notes.some(n=>n.played)));
  function scatter(p,i,k) {
    let x = ((p.roll ?? 42) ^ Math.imul(i+1,0x9e3779b1) ^ Math.imul(k+1,0x85ebca6b)) >>> 0;
    x = Math.imul(x ^ (x >>> 16),0x7feb352d);
    x = Math.imul(x ^ (x >>> 15),0x846ca68b);
    const signed = ((x ^ (x >>> 16)) >>> 0) / 2147483648 - 1;
    return Math.round(signed * limits[k] * (p.scatter ?? 0) / 100);
  }
  function shift(p,n,g,i) {
    const d = 3840/(p.division ?? 8);
    return (n.played ?? 0)*(100-(p.tight ?? 100))/100 +
      (g%(2*d)===d ? d*(p.bounce ?? 0)/200 : 0) +
      (p.feelMap ? p.feelMap[Math.round(g/240)%p.feelMap.length] : 0) +
      scatter(p,i,0);
  }
  // Preserve the unclipped interval until the millisecond offset has been applied.
  const intervals=new WeakMap();
  function bound(n,p,remember=false) {
    if (remember && n.offsetMs && (n.start<0 || p.fill==="trim" || p.fill==="loop"))
      intervals.set(n,{start:n.start,len:n.len});
    if (p.fill==="loop" && n.start<p.start) {
      const length=p.stop-p.start;
      n.start+=Math.ceil((p.start-n.start)/length)*length;
    }
    const stop = p.fill==="trim" || p.fill==="loop" ? p.stop : 20000000;
    const end = Math.min(stop,n.start+n.len);
    n.start = Math.min(stop-1,Math.max(0,n.start));
    n.len = Math.max(1,end-n.start);
  }
  function fail(code,message,row) {
    throw Object.assign(Error(message),{code,row});
  }
  const valid = (k,v) => Number.isInteger(v) && v>=0 &&
    (k==="division" ? v===8 || v===16 : v<=(k==="roll" ? 4294967295 : 100));
  const nameOK = v => typeof v==="string" && /^.+\/.+$/.test(v) && !/[\r\n]/.test(v);
  const mapOK = v => Array.isArray(v) && v.length>0 && v.length<=96 &&
    Array.from(v).every(n=>Number.isInteger(n) && Math.abs(n)<=120);
  function token(p,text,check) {
    const k=text.split("=")[0];
    if (!Object.hasOwn(defaults,k) && k!=="borrow" && k!=="feelMap") return false;
    check(!Object.hasOwn(p,k),"クリップの設定が重複しています");
    const v=text.slice(k.length+1);
    if (k==="borrow") {
      try { p.borrow=decodeURIComponent(v); } catch { check(false,"借りたノリの名前を確認してください"); }
      check(nameOK(p.borrow) && !/[\/=]/.test(v),"借りたノリの名前を確認してください");
    } else if (k==="feelMap") {
      p.feelMap=v.split(",").map(Number);
      check(/^[+-]?\d+(,[+-]?\d+)*$/.test(v) && mapOK(p.feelMap),"借りたノリを確認してください");
    } else {
      check(/^\d+$/.test(v) && valid(k,+v),"ノリの値を確認してください　"+k);
      p[k]=+v;
    }
    return true;
  }
  function fields(p) {
    const out=[];
    for (const [k,v] of Object.entries(defaults))
      if (p[k]!=null && p[k]!==v) out.push(k+"="+p[k]);
    if (p.feelMap) out.push("borrow="+encodeURIComponent(p.borrow),"feelMap="+p.feelMap.join(","));
    return out;
  }
  function place(song,r) {
    const p=Number.isInteger(r?.ti) && Number.isInteger(r.pi) && song.tracks[r.ti]?.places[r.pi];
    if (!p) fail("REF","クリップを選び直してください");
    return p;
  }
  const key = r => r.ti+"/"+r.pi;
  function open(source,refs,song=parse(source)) {
    if (!refs?.length) fail("EMPTY","クリップを選んでください");
    if (song.lines.join("\n")!==source) fail("STALE","曲のテキストが変わりました。クリップを選び直してください");
    const unique=new Map();
    for (const r of refs) {
      const p=place(song,r);
      if (p.implicit || p.section || p.blockEnd!=null || p.holds)
        fail("LOCKED","このクリップは変更できません。別のクリップを選んでください",p.row);
      unique.set(key(r),r);
    }
    return {source,song,refs:[...unique.values()]};
  }
  function read(s,r) {
    const p=place(s.song,r), legacy={}, values={...defaults,take:null};
    for (const k of Object.keys(defaults)) if (p[k]!=null) values[k]=p[k];
    if (p.feelMap) values.take={borrow:p.borrow,feelMap:p.feelMap.slice()};
    for (const k of Object.values(legacyKeys).flat())
      if (p[k]!=null) legacy[k]=Array.isArray(p[k]) ? p[k].slice() : p[k];
    return {values,legacy,hasPlayed:p.clip.notes.some(n=>n.played)};
  }
  function capture(s,ti,ci) {
    const t=s.song.tracks[ti], c=t?.clips[ci];
    if (!Number.isInteger(ti) || !Number.isInteger(ci) || !c) fail("REF","クリップを選び直してください");
    if (!c.notes.length) fail("NO_NOTES","音の入ったクリップを選んでください",c.row);
    const cells=Array.from({length:Math.max(1,Math.min(96,Math.ceil((c.span??c.bars*s.song.bar)/240)))},()=>[0,0]);
    for (const n of c.notes) {
      const slot=Math.round(n.start/240), cell=cells[slot%cells.length];
      cell[0]+=n.start-slot*240+(n.played??0);
      cell[1]++;
    }
    return {borrow:t.name+"/"+c.name,feelMap:cells.map(([sum,count])=>
      count ? Math.max(-120,Math.min(120,Math.round(sum/count))) : 0)};
  }
  function changed(p,patch) {
    const q={...p};
    const invalid=()=>fail("VALUE","ノリの値を確認してください",p.row);
    if (!patch || typeof patch!=="object" || Array.isArray(patch)) invalid();
    for (const [k,v] of Object.entries(patch)) {
      if (k==="clearLegacy") {
        if (!Array.isArray(v)) invalid();
        for (const group of v) {
          if (typeof group!=="string" || !Object.hasOwn(legacyKeys,group)) invalid();
          for (const field of legacyKeys[group]) delete q[field];
        }
      } else if (k==="take") {
        if (v===null) { delete q.borrow; delete q.feelMap; }
        else {
          if (!nameOK(v?.borrow) || !mapOK(v.feelMap)) invalid();
          try { encodeURIComponent(v.borrow); } catch { invalid(); }
          q.borrow=v.borrow;
          q.feelMap=v.feelMap;
          delete q.groove;
          delete q.blend;
        }
      } else {
        if (!Object.hasOwn(defaults,k) || !valid(k,v)) invalid();
        if (k==="tight" && !p.clip.notes.some(n=>n.played)) continue;
        if (v===defaults[k]) delete q[k];
        else q[k]=v;
        if (k==="bounce" && v) delete q.swing;
        if (k==="scatter" && v) {
          delete q.timing;
          delete q.strength;
          if (!q.duration) delete q.seed;
        }
      }
    }
    return q;
  }
  function write(s,patch) {
    const lines=s.song.lines.slice();
    for (const r of s.refs) {
      const p=place(s.song,r), q=changed(p,patch);
      let line=lines[p.row];
      for (const k of [...Object.keys(defaults),"borrow","feelMap",...Object.values(legacyKeys).flat()]) {
        if (String(p[k]??defaults[k])===String(q[k]??defaults[k])) continue;
        const value=q[k]==null ? "" : k+"="+(k==="borrow"?encodeURIComponent(q[k]):q[k]);
        const pattern=new RegExp("(\\s+)"+k+"=[^\\s/]+");
        const pos=line.search(/\/\/|\/\*/);
        const head=pos<0 ? line : line.slice(0,pos);
        const match=pattern.exec(head);
        if (match) line=line.slice(0,match.index)+(value?match[1]+value:"")+line.slice(match.index+match[0].length);
        else if (value) {
          const at=head.trimEnd().length;
          line=line.slice(0,at)+" "+value+line.slice(at);
        }
      }
      lines[p.row]=line;
    }
    return lines.join("\n");
  }
  function render(song,r,p,data,picked) {
    const t=song.tracks[r.ti], notes=[];
    const boxes=p.clip.notes.map(({start,len})=>({start,len,muted:true}));
    const tm=data.tm??=timeline(song.plan);
    let i, end=p.stop;
    const check=(ok,msg)=>{ if (!ok) fail("VALUE",msg,p.row); };
    const feel=active(p);
    for (const n of placedNotes(p,song.bar,check,j=>{i=j;})) {
      if (picked && !picked.has(i)) { i=undefined; continue; }
      end=Math.max(end,n.start+n.len);
      const sound={...n,track:r.ti,voice:t.voice,gain:t.gain/100,pan:t.pan/100,
        frozen:!!t.vst && t.vst.freeze!=="-"};
      delete sound.played;
      data.program?.(sound);
      if (song.tuning!==440 || n.cents)
        sound.detune=1200*Math.log2(song.tuning/440)+(n.cents??0);
      if (n.offsetMs) {
        data.adjustOffset(sound,tm,intervals.get(n));
        if (feel) bound(sound,p);
      }
      if (i!=null) boxes[i]={start:(sound.start-p.start)/p.factor,len:sound.len/p.factor};
      i=undefined;
      notes.push(sound);
    }
    return {notes,boxes,end};
  }
  function boxes(song,r) {
    return render(song,r,place(song,r),indexes.get(song.plan.notes)).boxes;
  }
  function selection(song,r,q,picked) {
    return render(song,r,q,indexes.get(song.plan.notes),picked).notes;
  }
  const fixedEnds=new WeakMap();
  function preview(s,patch) {
    const plan=s.song.plan, data=indexes.get(plan.notes);
    const boxes=new Map(), changes=[];
    let end=data.end;
    for (const r of s.refs) {
      const p=place(s.song,r), range=data.ranges.get(p);
      const part=render(s.song,r,changed(p,patch),data);
      boxes.set(key(r),part.boxes);
      end=Math.max(end,part.end);
      if (range.audible) changes.push({...range,notes:part.notes});
    }
    changes.sort((a,b)=>a.first-b.first || a.last-b.last);
    // Cache tails outside the selection, including muted tracks and pre-offset ends.
    if (!fixedEnds.has(s)) {
      const selected=new Set(s.refs.map(r=>place(s.song,r)));
      let fixed=data.end;
      for (const t of s.song.tracks) for (const p of t.places)
        if (!selected.has(p)) fixed=Math.max(fixed,data.ranges.get(p).tail);
      fixedEnds.set(s,fixed);
    }
    end=Math.max(end,fixedEnds.get(s));
    const notes=plan.notes.slice();
    for (const {first,last,notes:replacement} of changes.reverse()) {
      if (replacement.length!==last-first) {
        notes.splice(first,last-first);
        for (let i=0;i<replacement.length;i+=8192)
          notes.splice(first+i,0,...replacement.slice(i,i+8192));
      } else for (let i=0;i<replacement.length;i++) notes[first+i]=replacement[i];
      for (const n of replacement) end=Math.max(end,n.start+n.len);
    }
    if (end>20000000) fail("VALUE","演奏できる長さを超えました。区間を短くしてください");
    return {plan:{...plan,notes,end},boxes};
  }
  function eventTime(event) {
    const now=performance.now(), stamp=event?.timeStamp;
    return Number.isFinite(stamp) && stamp>0 && stamp<=now ? stamp : now;
  }
  function contextTime(ctx,eventMs) {
    let pair;
    try { pair=ctx.getOutputTimestamp?.(); } catch {}
    const positive=x=>Number.isFinite(x) && x>0 ? x : 0;
    const now=performance.now();
    if (positive(pair?.contextTime) && positive(pair.performanceTime) && pair.performanceTime<=now)
      return pair.contextTime+(eventMs-pair.performanceTime)/1000;
    return ctx.currentTime+(eventMs-now)/1000-positive(ctx.baseLatency)-positive(ctx.outputLatency);
  }
  // Keep note starts on the score grid when materializing a slice.
  function slice(p) {
    const fieldsToKeep=fields(p);
    if (!fieldsToKeep.length && !p.clip.notes.some(n=>n.played)) return null;
    const score={...p};
    for (const k of [...Object.keys(defaults),"borrow","feelMap",...Object.values(legacyKeys).flat()]) {
      if (score[k]!=null && !Object.hasOwn(defaults,k) && k!=="borrow" && k!=="feelMap")
        fieldsToKeep.push(k+"="+score[k]);
      delete score[k];
    }
    const suffix=fieldsToKeep.length ? " "+fieldsToKeep.join(" ") : "";
    function whole(a,b,bar,outputBar,name,cross=false) {
      if (p.section || a!==p.start || b!==p.stop) return null;
      const span=p.clip.span ?? p.clip.bars*bar;
      const clip={...p.clip,span,bars:Math.ceil(span/outputBar)};
      if (clip.bars>1024) return null;
      if (cross) clip.automation=[];
      const transforms=["scale","transpose","velocity","reverse","invert"]
        .filter(k=>p[k]!=null).map(k=>" "+k+"="+p[k]).join("");
      return {lines:isolatedText(clip,name),suffix:suffix+transforms};
    }
    return {score,suffix,whole};
  }
  function residual(at,grid,period) {
    let delta=at-grid;
    if (period>0 && Number.isFinite(period)) delta-=Math.round(delta/period)*period;
    return delta;
  }
  function record(at,grid,step,period) {
    if (![at,grid,step].every(Number.isFinite) || step<=0) return 0;
    const delta=residual(at,grid,period);
    const half=Math.min(20000000,Math.floor(step/2));
    return Math.max(-half,Math.min(half,Math.round(delta))) || 0;
  }
  function link(n,sound) {
    const interval=intervals.get(n);
    if (interval) intervals.set(sound,interval);
  }
  return {open,read,capture,write,preview,boxes,selection,record,index,active,shift,scatter,bound,token,fields,eventTime,contextTime,residual,slice,link,intervals};
})();

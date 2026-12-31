const ChordModel = (() => {
  const kinds = ["","m","7","maj7","m7","sus4","sus2","dim","aug","6","add9","m7b5"];
  const sharp = "C C# D D# E F F# G G# A A# B".split(" ");
  const flat = "C Db D Eb E F Gb G Ab A Bb B".split(" ");
  // 変化記号のない調では、よく見る方の書き方にそろえる(A♯ではなくB♭)。
  const plain = "C C# D Eb E F F# G Ab A Bb B".split(" ");
  const natural = [0,2,4,5,7,9,11];
  const mod = x => (x+12)%12;
  const sum = xs => xs.reduce((a,b)=>a+b,0);
  const mask = xs => xs.reduce((bits,x)=>bits | (1<<mod(x)),0);
  const asc = (a,b)=>a-b;
  const all = kinds.flatMap(kind=>sharp.map((name,root)=>{
    const pcs=chord(name+kind,"C","close").map(mod);
    return {kind,root,pcs,bits:mask(pcs)};
  }));
  const errors = {
    RANGE:"一つのクリップの中か、空いた場所を選んでください",
    LOCKED:"このクリップは変更できません。別のクリップを選んでください",
    VALUE:"ルート音とコードの種類を選び直してください",
    VOICE:"その積み方では一番高い音を残せません。別のコードを選んでください",
    STALE:"曲が変わりました。場所を選び直してください"
  };
  function fail(code,message=errors[code]) {
    throw Object.assign(Error(message),{code});
  }
  const check = ok=>{ if (!ok) fail("VALUE"); };
  const valid = x=>Number.isInteger(x) && x>=0 && x<12;
  function entry(root,kind) {
    check(valid(root) && kinds.includes(kind));
    return all[kinds.indexOf(kind)*12+root];
  }
  function readNames(text) {
    // 文字の位置を保ち、直す名前だけを選べるようにする。
    const line=text.replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-65248))
      .replaceAll("、",",").replaceAll("　"," ");
    const bars=line.includes("|");
    function invalid(at,len) {
      throw Object.assign(Error("「"+text.slice(at,at+len)+"」を読めません"),{at,len});
    }
    function read(word,at) {
      const m=/^([A-G][#b]?)([^/]*)(?:\/([A-G][#b]?))?$/.exec(normalizeChord(word));
      if (!m || !kinds.includes(m[2])) invalid(at,word.length);
      const root=mod(pitchClass(m[1])), kind=m[2], bass=m[3]?mod(pitchClass(m[3])):null;
      if (bass!=null && !entry(root,kind).pcs.includes(bass)) invalid(at,word.length);
      return {root,kind,bass};
    }
    const groups=[];
    let group=[], divider=null;
    for (const {0:token,index} of line.matchAll(/\||[^\s|]+/g)) {
      if (token==="|") {
        if (divider!=null && !group.length) invalid(index,1);
        if (group.length) groups.push(group);
        group=[];
        divider=index;
        continue;
      }
      let at=index;
      const picks=token.split(",").map(word=>{
        if (!word) invalid(Math.min(at,index+token.length-1),1);
        const pick=read(word,at);
        at+=word.length+1;
        return pick;
      });
      if (bars) group.push(picks);
      else groups.push([picks]);
    }
    if (group.length) groups.push(group);
    if (!groups.length && divider!=null) invalid(divider,1);
    return {bars,groups};
  }
  function major(key) {
    return mod(pitchClass(key.replace(/m$/,""))+(key.endsWith("m")?3:0));
  }
  function spelling(key) {
    return key.includes("b") || (!key.includes("#") && [5,10,3,8,1,6].includes(major(key))) ? flat : !key.includes("#") && major(key)===0 ? plain : sharp;
  }
  const sessions=new WeakMap(), indexes=new WeakMap();
  function choice(s,root,kind) {
    const {pcs}=entry(root,kind), name=spelling(s.song.key)[root];
    const letter="CDEFGAB".indexOf(name[0]);
    const degrees=[0,kind==="sus2"?1:kind==="sus4"?3:2,4,kind==="6"?5:kind==="add9"?8:6];
    const tones=pcs.map((pc,i)=>{
      let j=(letter+degrees[i])%7, d=mod(pc-natural[j]+6)-6;
      if (Math.abs(d)>1) { // 重嬰や重変は読みにくいので、鍵盤のままの名前にする。
        j=natural.indexOf(pc);
        d=j<0 ? 1 : 0;
        if (j<0) j=natural.indexOf(pc-1);
      }
      return ["ド","レ","ミ","ファ","ソ","ラ","シ"][j]+(d<0?"♭":"♯").repeat(Math.abs(d));
    });
    const common=tones.filter((_,i)=>sessions.get(s).H[pcs[i]]>0);
    return {root,kind,name:name+kind,tones,common};
  }
  function held(pitches,key) {
    if (!pitches.length) return "";
    const bits=mask(pitches), bass=mod(pitches.reduce((x,y)=>Math.min(x,y)));
    const matches=all.filter(c=>c.bits===bits);
    const c=matches.find(x=>x.root===bass) ?? matches[0];
    if (!c) return "—";
    const labels=spelling(key);
    return labels[c.root]+c.kind+(bass===c.root?"":"/"+labels[bass]);
  }

  // Prefix maxima keep notes sustained across the left edge in the search.
  function intervals(notes) {
    notes.sort((x,y)=>x.start-y.start);
    let end=0;
    const ends=notes.map(n=>end=Math.max(end,n.start+n.len));
    return (a,b)=>{
      let lo=0, hi=ends.length;
      while (lo<hi) {
        const mid=(lo+hi)>>1;
        if (ends[mid]<=a) lo=mid+1;
        else hi=mid;
      }
      const result=[];
      for (let i=lo;i<notes.length && notes[i].start<b;i++) {
        const n=notes[i];
        if (n.start+n.len>a) result.push(n);
      }
      return result;
    };
  }
  const zero=()=>Array(12).fill(0);
  function index(song) {
    if (indexes.has(song)) return indexes.get(song);
    const drums=song.tracks.map(t=>drumPart(song,t));
    const durations=zero(), parts=song.tracks.map(()=>[]), offsets=[];
    let total=0, final;
    for (const n of song.plan.notes) {
      parts[n.track].push(n);
      if (drums[n.track] || drumVoice(n.voice)) continue;
      durations[mod(n.pitch)]+=n.len;
      if (!final || n.start>final.start || n.start===final.start && n.pitch>final.pitch) final=n;
    }
    // 5つの高さだけの旋律は、いくつものキーに同じだけ合う。長く鳴る主和音の音と、最後の音で選ぶ。
    const home=(root,third)=>2*durations[root]+durations[mod(root+third)]+durations[mod(root+7)]+
      (final && mod(final.pitch)===root ? sum(durations)/2 : 0);
    const settled=root=>song.keyRow!=null || durations.filter(Boolean).length<4 ? 0 : Math.max(home(root,4),home(mod(root+9),3));
    for (const part of parts) {
      offsets.push(total);
      total+=part.length;
    }
    const preferred=major(song.key);
    const scales=sharp.map((_,root)=>{
      const pcs=natural.map(x=>mod(root+x));
      return {root,pcs,total:sum(pcs.map(x=>durations[x])),settled:settled(root)};
    });
    scales.sort((x,y)=>y.total-x.total || y.settled-x.settled || +(y.root===preferred)- +(x.root===preferred));
    const data={parts:parts.map(intervals),offsets,scale:scales[0].pcs,
      solo:song.tracks.some(t=>t.solo),source:song.lines.join("\n")};
    indexes.set(song,data);
    return data;
  }
  // 調を決めていない曲では、転調した所の黒鍵の名前を前後のコードに合わせ、F♯とA♭を並べない。
  function agree(list) {
    const root=name=>sharp.indexOf(name.match(/^[A-G][#b]?/)?.[0].replace(/^([A-G])b$/,(_,l)=>sharp[mod(natural["CDEFGAB".indexOf(l)]-1)]) ?? "");
    const roots=list.map(root);
    return list.map((name,i)=>{
      const near=new Set(roots.slice(Math.max(0,i-4),i+5).filter(x=>x>=0));
      if ([1,3,6,8,10].filter(x=>near.has(x)).length<3) return name;
      const count=xs=>xs.filter(x=>near.has(x)).length, to=count([4,9,11])>count([0,5]) ? sharp : flat;
      return name.replace(/(^|\/)([A-G][#b])/g,(_,slash,note)=>slash+to[root(note)]);
    });
  }
  function names(song,ranges) {
    const {parts}=index(song);
    const list=ranges.map(({ti,a,b})=>{
      const notes=parts[ti](a,b);
      if (!notes.length) return "";
      const events=[];
      for (const n of notes) events.push([Math.max(a,n.start),n,true],[Math.min(b,n.start+n.len),n,false]);
      events.sort((x,y)=>x[0]-y[0]);
      let longest=0, name="—", last=a;
      const active=new Set();
      for (const [tick,n,on] of events) {
        if (tick-last>longest && active.size) {
          const label=held(Array.from(active,x=>x.pitch),song.key);
          if (label!=="—") { name=label; longest=tick-last; }
        }
        if (on) active.add(n);
        else active.delete(n);
        last=tick;
      }
      return name;
    });
    return spelling(song.key)===plain ? agree(list) : list;
  }
  function weight(c,W,T,scale) {
    return 12*sum(c.pcs.map(i=>W[i]))-(c.pcs.length-3)*T+W[c.root]
      -3*T*c.pcs.filter(i=>!scale.includes(i)).length;
  }
  const triads=all.filter(c=>["","m","dim"].includes(c.kind));
  function family(s,{root,kind}) {
    const {H}=sessions.get(s), {scale}=index(s.song);
    const base=s.choices.find(c=>c.root===root)?.kind ??
      (["m","m7"].includes(kind)?"m":kind==="dim"?"dim":"");
    const allowed=k=>{
      const {pcs}=entry(root,k);
      return pcs.every(pc=>scale.includes(pc)) || H[k.startsWith("sus")?pcs[1]:pcs.at(-1)]>0;
    };
    const seventh=["7","maj7"].find(k=>k===kind || allowed(k));
    const list=[base,seventh,...["m7","add9","6","sus4","sus2"].filter(k=>k===kind || allowed(k))];
    if (!list.includes(kind)) list.push(kind);
    return list.filter(k=>k!=null).map(k=>choice(s,root,k));
  }
  function rank(s,refs,data) {
    const {song,range:{ti,a,b}}=s, {grid}=song;
    const {parts,scale}=index(song), H=zero(), R=zero();
    const first=Math.floor(grid.number(a));
    const beats=[...grid.beatsBetween(grid.at(first),b),[b,false]];
    for (let i=0;i<parts.length;i++) if (i!==ti && !drumPart(song,song.tracks[i])) {
      for (const n of parts[i](a,b)) {
        if (drumVoice(n.voice)) continue;
        const left=Math.max(a,n.start), right=Math.min(b,n.start+n.len);
        let ticks=right-left;
        for (let j=0;j<beats.length-1 && beats[j][0]<right;j++)
          if (beats[j][1]) ticks+=Math.max(0,Math.min(right,beats[j+1][0])-Math.max(left,beats[j][0]));
        H[mod(n.pitch)]+=ticks;
      }
    }
    for (const {bar,symbol} of refs) {
      if (!Number.isInteger(bar) || bar<first) continue;
      const length=Math.min(b,grid.at(bar+1))-Math.max(a,grid.at(bar));
      if (length<=0) continue;
      let pcs;
      try { pcs=new Set(chord(symbol,song.key,"close").map(mod)); }
      catch { continue; }
      for (const pc of pcs) R[pc]+=length/4;
    }
    const W=H.map((h,i)=>4*(h+R[i])), T=sum(W);
    Object.assign(data,{H,R,W,T});
    if (!T) return [0,5,3,4,1,2].map(i=>choice(s,scale[i],[1,2,5].includes(i)?"m":""));
    // 曲の音階にも、この場所で鳴っている音にもない音を含む和音は、「ほかの和音」から選ぶ。
    const sorted=triads.filter(c=>c.pcs.every(pc=>scale.includes(pc) || W[pc]>0)).map(c=>({c,value:weight(c,W,T,scale)})).sort((x,y)=>y.value-x.value);
    const seen=new Set(), choices=[];
    for (const {c} of sorted) if (!seen.has(c.root)) {
      seen.add(c.root);
      choices.push(choice(s,c.root,c.kind));
      if (choices.length===6) break;
    }
    return choices;
  }
  function distance(v,u) {
    let d=0;
    if (u.length) for (let i=0;i<Math.max(v.length,u.length);i++)
      d+=Math.abs((v[i]??v.at(-1))-(u[i]??u.at(-1)));
    return d;
  }
  function cost(v,before,after) {
    return 10*(distance(v,before)+distance(v,after))+sum(v.map(x=>Math.abs(x-60)))+v.at(-1)-v[0];
  }
  function voice({before,after},{root,kind,bass,top,replace}) {
    const {pcs}=entry(root,kind);
    check((bass==null || valid(bass) && pcs.includes(bass)) &&
      (top==null || Number.isInteger(top) && top>=0 && top<=127) && typeof replace==="boolean");
    const preferRoot=bass==null && before.length<2;
    let best, min=Infinity, rooted=false;
    function visit(v) {
      if (v.length<pcs.length) {
        for (let x=48+pcs[v.length];x<=72;x+=12) visit([...v,x]);
        return;
      }
      v.sort(asc);
      if (bass!=null && mod(v[0])!==bass || top!=null && v.at(-1)!==top) return;
      if (preferRoot && mod(v[0])===root && !rooted) {
        rooted=true;
        min=Infinity;
      }
      if (rooted && mod(v[0])!==root) return;
      const value=cost(v,before,after);
      if (value<min || value===min && v.join()<best.join()) { best=v; min=value; }
    }
    visit([]);
    if (!best) fail("VOICE");
    return best;
  }
  function open(source,song,r,refs=[]) {
    const {ti,pi,a,b}=r, t=song.tracks[ti], p=t?.places[pi];
    if (!Number.isInteger(ti) || !t || pi!==null && (!Number.isInteger(pi) || !p) ||
        !Number.isInteger(a) || !Number.isInteger(b) || a<0 || a>=b || b>20000000)
      fail("RANGE");
    const idx=index(song);
    if (source!==idx.source) fail("STALE");
    if (t.vst && t.vst.freeze!=="-") fail("LOCKED","フリーズを解除してください");
    if (drumPart(song,t) || t.follow || t.apply || t.programRow!=null || p?.section ||
        p?.holds || p?.fill==="loop" || p && p.factor!==1 || p?.reverse || p?.invert!=null ||
        p?.transpose || p?.quantize || p?.groove && !p.feelMap || p?.swing && p.swing!==50 && !p.bounce)
      fail("LOCKED");
    const bar=Math.floor(song.grid.number(a)), last=Math.floor(song.grid.number(b-1));
    const start=p?.start ?? song.grid.at(bar), stop=p?.stop ?? song.grid.at(last+1);
    if (a<start || b>stop || t.places.some(q=>q!==p && q.start<(p?b:stop) && q.stop>(p?a:start)))
      fail("RANGE");
    const bars=Math.ceil((stop-start)/song.bar);
    if (!p && (bars>1024 || bar>10000 || stop>20000000)) fail("RANGE");
    const original=p && t.clips.find(c=>c.name===p.name);
    const local=p ? (p.overrides?p.clip:localNotes(p,check)).notes : [];
    const items=local.filter(n=>n.start+start<b && n.start+n.len+start>a);
    const at=x=>idx.parts[ti](x,x+1).map(n=>n.pitch).sort(asc);
    const before=at(a-1), after=at(b);
    const shared=p && song.tracks.some(track=>track.clips.includes(original) &&
      track.places.some(q=>q!==p && q.name===p.name));
    const notice=shared?"このクリップだけ変わります":"";
    const s={source,song,range:{...r},count:items.length,previousTop:before.at(-1)??null,notice};
    const audible=!t.mute && (!idx.solo || t.solo);
    let first=idx.offsets[ti];
    if (audible) for (const q of t.places) {
      if (q===p) break;
      if (q.fill || q.quantize || q.swing || q.groove || q.factor!==1)
        first+=Array.from(placedNotes(q,song.bar,check)).length;
      else first+=q.clip.notes.length;
    }
    const occupied=new Set(), multiple=new Set();
    for (const n of local) {
      if (occupied.has(n.row)) multiple.add(n.row);
      occupied.add(n.row);
    }
    const relative=original && Object.values(original.sequences).some(seq=>!seq.explicit);
    const data={p,t,original,local,shared,multiple,relative,items,before,after,bar,bars,start,stop,first,audible};
    sessions.set(s,data);
    s.choices=rank(s,refs,data);
    return s;
  }

  const mean=v=>sum(v)/v.length;
  // 前の和音と同じ高さの辺りに積む。
  function near(items,pitches) {
    const shift=12*Math.round((mean(items.map(n=>n.pitch))-mean(pitches))/12);
    return pitches.every(p=>p+shift>=0 && p+shift<=127) ? pitches.map(p=>p+shift) : pitches;
  }
  // 弾いた刻み、長さ、強さを残し、高さだけを新しい和音に替える。
  function revoice(items,pitches,a,b) {
    const old=[...new Set(items.map(n=>n.pitch))].sort(asc), hits=new Map();
    for (const n of items) {
      const left=Math.max(a,n.start), item={...n,start:left,len:Math.min(b,n.start+n.len)-left,offsetMs:n.offsetMs??0};
      delete item.cents;
      if (!hits.has(left)) hits.set(left,[]);
      hits.get(left).push(item);
    }
    return Array.from(hits.values()).flatMap(list=>{
      list.sort((x,y)=>x.pitch-y.pitch);
      if (list.length>2) return pitches.map((pitch,i)=>({...list[Math.min(i,list.length-1)],pitch}));
      // 一音ずつ鳴らす所は、和音の中で下から同じ番目の音へ。
      const used=new Set();
      return list.flatMap(n=>{
        const i=old.indexOf(n.pitch), pitch=pitches[i%pitches.length]+12*Math.floor(i/pitches.length);
        if (pitch>127 || used.has(pitch)) return [];
        used.add(pitch);
        return [{...n,pitch}];
      });
    });
  }
  function edit(s,pick,previous) {
    const data=sessions.get(s), {p,t,original,items,start,stop,bar,bars}=data;
    const {a,b}=s.range, swap=pick.swap && items.length>0;
    let pitches=pick.indices?[]:voice(previous ? {...data,before:previous} : data,pick);
    if (swap) pitches=near(items,pitches);
    const additions=[], removed=[], keep=new Map();
    const changed=pick.indices?pick.indices.map(i=>data.local[i]):pick.replace||swap?items:[];
    if (pick.indices) {
      for (const n of pick.notes) additions.push({...n,start:n.start-start});
    }
    for (const n of changed) {
      const left=n.start+start, right=left+n.len;
      removed.push({...n,start:left});
      keep.set(n,left<a?{...n,len:a-left}:null);
      if (right>b) {
        if (b>=stop) fail("LOCKED");
        const tail={...n,start:b-start,len:right-b,offsetMs:n.offsetMs??0};
        if (left<a) additions.push(tail);
        else keep.set(n,tail);
      }
    }
    if (swap) additions.push(...revoice(items,pitches,a-start,b-start));
    else if (!pick.indices && pick.rhythm) {
      for (const {soft=0,...n} of ChordRhythm.notes(a,b,pitches,s.song.grid,pick.rhythm))
        additions.push({...n,start:n.start-start,vel:88-soft,offsetMs:0});
    } else for (const pitch of pitches) additions.push({start:a-start,len:b-a,pitch,vel:88,offsetMs:0});
    if (!p) {
      let serial=1;
      while (s.song.tracks.some(track=>track.clips.some(c=>c.name==="chord"+serial))) serial++;
      const name="chord"+serial, span=stop-start;
      const clip={name,bars,span,notes:additions};
      return {pitches,removed,place:{name,bar,start,stop,clip,factor:1}};
    }
    const completeRow=row=>!/\/\*|\*\//.test(s.song.lines[row].replace(/\/\/.*|\/\*.*?\*\//g,""));
    if (!data.shared && !p.overrides && (original.generated?completeRow(original.row):changed.every(n=>{
      const sequence=original.sequences[n.row];
      return n.row>original.row && n.row<original.end && completeRow(n.row) &&
        !data.multiple.has(n.row) && (!sequence || sequence.explicit && !data.relative);
    }))) {
      const edits=new Map(changed.map(n=>[n.row,keep.get(n)]));
      const notes=[];
      for (const n of data.local) {
        const next=keep.has(n)?keep.get(n):n;
        if (next) notes.push(original.generated || keep.has(n)?{...next,offsetMs:next.offsetMs??0}:next);
      }
      const clip={...original,notes:notes.concat(additions)};
      return {pitches,removed,place:{...p,clip},edits,additions};
    }
    // Only take the encoded overrides. Reprinting the entire line would erase comments.
    const line=overrideText(changed,n=>keep.get(n),additions,{...p,bar:1});
    const overrides=line.split(" ").filter(x=>x.startsWith("override=")).map(x=>x.slice(9));
    const place={...p,overrides,clip:original,row:p.implicit?t.end:p.row};
    return {pitches,removed,place,additions};
  }
  function preview(s,pick) {
    const {song,range:{ti}}=s, {p,t,first,audible}=sessions.get(s);
    const {place,pitches,removed,additions=place.clip.notes}=edit(s,pick);
    if (place.overrides) place.clip=localNotes(place,check);
    const plan=song.plan, part=[];
    let end=Math.max(plan.end,place.stop), tm;
    const feel=FeelModel.active(place);
    for (const n of placedNotes(place,song.bar,check)) {
      const sound={...n,track:ti,voice:t.voice,gain:t.gain/100,pan:t.pan/100,frozen:false};
      delete sound.played;
      end=Math.max(end,n.start+n.len);
      if (song.tuning!==440 || n.cents)
        sound.detune=1200*Math.log2(song.tuning/440)+(n.cents??0);
      if (n.offsetMs && audible) {
        tm??=timeline(plan);
        const interval=FeelModel.intervals.get(n)??n;
        const shift=x=>{
          const seconds=(x<0?x*tm.seconds(1):tm.seconds(x))+n.offsetMs/1000;
          return Math.round(seconds<0 && interval!==n?seconds/tm.seconds(1):tm.tick(Math.max(0,seconds)));
        };
        sound.scoreStart=n.start;
        sound.scoreLen=n.len;
        sound.start=shift(interval.start);
        sound.len=Math.max(1,shift(interval.start+interval.len)-sound.start);
        if (feel) FeelModel.bound(sound,place);
        end=Math.max(end,sound.start+sound.len);
      }
      if (audible) part.push(sound);
    }
    const last=first+(audible && p?p.clip.notes.length:0);
    const notes=plan.notes.slice(0,first).concat(part,plan.notes.slice(last));
    check(notes.length<=100000 && end<=20000000);
    const ghost=additions.filter(n=>n.start+place.start<s.range.b).map(n=>({...n,start:n.start+place.start}));
    return {plan:{...plan,notes,end},pitches,removed,ghost};
  }
  function write(s,pick,source,sequence) {
    if (source!==s.source) fail("STALE");
    const {p,t,original:c}=sessions.get(s), {place,edits,additions,pitches}=edit(s,pick,sequence?.previous);
    // 短く切る刻みでも、直前の和音の積み方を次に渡す。
    if (sequence) sequence.previous=pitches;
    const lines=s.song.lines.slice(), cr=source.includes("\r\n")?"\r":"";
    const insert=rows=>lines.splice(t.end,0,...rows.map(row=>row+cr));
    if (!p) {
      const rows=[];
      if (t.places[0]?.implicit) rows.push("  at bar 1 use "+t.places[0].name);
      rows.push(...isolatedText(place.clip,place.name),"  at bar "+place.bar+" use "+place.name);
      insert(rows);
    } else if (edits) {
      const indent=lines[c.row].match(/^\s*/)[0];
      const pad=c.size==null?indent+"  ":lines[c.size].match(/^\s*/)[0];
      const rewrite=(row,value)=>{
        const line=lines[row], comments=line.match(/\/\/[^\r\n]*|\/\*.*?\*\//g)??[];
        lines[row]=line.match(/^[ \t]*/)[0]+[value,...comments].filter(Boolean).join(" ")+
          (line.endsWith("\r")?"\r":"");
      };
      if (c.generated) {
        rewrite(c.row,"clip "+c.name+" {");
        const rows=["origin { "+c.generated+" }","bars "+c.bars,...place.clip.notes.map(noteText)];
        lines.splice(c.row+1,0,...rows.map(row=>indent+"  "+row+cr),indent+"}"+cr);
      } else {
        if (c.span && additions.some(n=>n.start>=c.span)) rewrite(c.spanRow,"");
        lines.splice(c.end,0,...additions.map(n=>pad+noteText(n)+cr));
        for (const [row,n] of Array.from(edits).sort((a,b)=>b[0]-a[0])) {
          rewrite(row,n?noteText(n):"");
          if (!lines[row].trim()) lines.splice(row,1);
        }
      }
    } else if (p.implicit) {
      insert(["  at bar 1 use "+p.name+" "+place.overrides.map(x=>"override="+x).join(" ")]);
    } else {
      const pending=new Map(place.overrides.map(x=>x.split("=")));
      let last=0;
      const line=lines[p.row].replace(/\/\/.*|\/\*[\s\S]*?\*\/|[^\s/]+/g,(token,pos)=>{
        if (token.startsWith("/")) return token;
        last=pos+token.length;
        if (!token.startsWith("override=")) return token;
        const id=token.split("=")[1], value=pending.get(id);
        pending.delete(id);
        return "override="+id+"="+value;
      });
      const extra=Array.from(pending,([id,v])=>" override="+id+"="+v).join("");
      const tail=lines[p.row].slice(last);
      lines[p.row]=line.slice(0,line.length-tail.length)+extra+tail;
    }
    const next=lines.join("\n");
    if (!pick.indices) return next;
    // Both direct writes and local overrides append the replacement notes last.
    const first=p.clip.notes.length-pick.indices.length;
    return {source:next,indices:additions.map((_,i)=>first+i)};
  }
  function rhythmEdit(s,indices,minimum) {
    const {local,start}=sessions.get(s), {a,b}=s.range;
    const input=indices.map(i=>{
      const n=local[i], left=Math.max(a,start+n.start);
      return {...n,start:left,len:Math.min(b,start+n.start+n.len)-left};
    });
    const analysis=ChordRhythm.analyze(input,s.song.grid,minimum);
    return {notice:s.notice,current:analysis.current,apply(rhythm) {
      if (rhythm===analysis.current) return {source:s.source,indices};
      const notes=analysis.apply(rhythm);
      return write(s,{indices,notes},s.source);
    }};
  }
  function existing(s) {
    const {local,start}=sessions.get(s), {a,b}=s.range;
    const indices=local.flatMap((n,i)=>n.start+start<b && n.start+start+n.len>a?[i]:[]);
    if (new Set(indices.map(i=>local[i].pitch)).size<2) return null;
    return rhythmEdit(s,indices,a);
  }
  // 音の数、位置、長さ、強さを変えずに、高さだけを動かす。
  function repitch(s,move,source) {
    const {local,start}=sessions.get(s), indices=[], notes=[];
    local.forEach((n,i)=>{
      const pitch=move({...n,start:n.start+start});
      if (pitch===n.pitch || pitch<0 || pitch>127) return;
      indices.push(i);
      notes.push({...n,start:n.start+start,pitch});
    });
    return indices.length ? write(s,{indices,notes},source).source : source;
  }
  const pitches=({root,kind})=>entry(root,kind).pcs;
  function selection(source,song,ti,pi,indices) {
    const p=song.tracks[ti].places[pi], notes=indices.map(i=>p.clip.notes[i]);
    const a=p.start+Math.min(...notes.map(n=>n.start));
    const b=p.start+Math.max(...notes.map(n=>n.start+n.len));
    const s=open(source,song,{ti,pi,a,b});
    return rhythmEdit(s,indices,p.start);
  }
  // 後ろの小節のうち、同じ刻みだったか、伸ばしたままの和音。自分で直した刻みと旋律は選ばない。
  function alike(source,song,ti,from,was) {
    const out=[], {grid}=song;
    song.tracks[ti].places.forEach((q,pi)=>{
      for (let a=Math.max(from,q.start);a<q.stop;) {
        const b=Math.min(q.stop,grid.at(grid.position(a).bar+1)), range={ti,pi,a,b};
        a=b;
        let s;
        try { s=open(source,song,range); } catch { continue; }
        const {local,start}=sessions.get(s), here=local.filter(n=>n.start+start<b && n.start+start+n.len>range.a);
        if (!here.length || here.some(n=>here.every(m=>m===n || m.start!==n.start))) continue;
        const current=existing(s)?.current;
        if (current && (current===was || current==="hold")) out.push(range);
      }
    });
    return out;
  }
  function spread(source,ranges,id) {
    for (const range of ranges) source=existing(open(source,parse(source),range)).apply(id).source;
    return source;
  }
  return {open,choice,alike,spread,names,held,preview,write,family,selection,existing,repitch,pitches,kinds,readNames};
})();

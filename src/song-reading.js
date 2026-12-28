function readingName(value) {
  if (value && value.length<=128 && !/[\\/\x00-\x1f]|token|session|secret|sk-|api[_ -]?key|[a-z0-9_-]{32}/i.test(value)) return value;
}

// bars is inclusive and one-based. The score and the plan both use 960 PPQ.
function songReading(song,{bars,track}={}) {
  return readSongBeats(song,bars);
}
function readSongBeats(song,bars,onBeat) {
  const {grid,plan,tracks,key}=song;
  const total=Math.ceil(grid.number(plan.end))-1;
  const names=(song.arrangement.barNames??[]).filter(n=>readingName(n.name))
    .map(({first,last,name})=>[first,last-1,name]);
  const notes=tracks.map(()=>[]);
  for (const n of plan.notes) notes[n.track].push(n);
  const parts=tracks.map((t,i)=>{
    const name=readingName(t.name), instrument=t.vst || t.zones ? undefined : voices[t.voice];
    const display=readingName(t.meta?.display_name ?? (/^Track_\d+$/.test(t.name)
      ? instrument && voiceLabel(t.voice)+" "+Number(t.name.slice(6)) : name));
    const words=[name,display,t.meta?.role].join(" ").normalize("NFKC").toLowerCase();
    let low=128, high=-1, poly=false, end=0;
    notes[i].sort((x,y)=>x.start-y.start);
    for (const n of notes[i]) {
      low=Math.min(low,n.pitch); high=Math.max(high,n.pitch);
      if (n.start<end) poly=true;
      end=Math.max(end,n.start+n.len);
    }
    const role=drumPart(song,t) || /drum|ドラム|キック|スネア|kick|snare/.test(words) ? "drums" :
      /bass(?!oon)|ベース/.test(words) ? "bass" :
      /melody|lead|vocal|メロ|旋律|ボーカル|ヴォーカル/.test(words) ? "melody" :
      /chord|backing|accompaniment|和音|伴奏|コード/.test(words) ? "chords" :
      /Bass(?!oon)/.test(instrument) ? "bass" : poly || /Pad/.test(instrument) ? "chords" :
      high>=0 && high<53 ? "bass" : /Lead|Vocal/.test(instrument) || low>=55 && high>=0 ? "melody" : "other";
    return {name,display,role,instrument,range:high<0?null:[label(low),label(high)],bars:[]};
  });
  const meter=[[1,plan.beats,plan.denominator],...plan.meters.map(([tick,n,d])=>[grid.number(tick),n,d])];
  const result={bpm:song.displayBpm??plan.bpm,meter,key,total,names,parts,bars:[]};
  const first=bars?Math.max(1,bars[0]-2):1, last=bars?Math.min(Math.max(total,bars[1]),bars[1]+2):total;
  const groups=new Map(), cursors=tracks.map(()=>0);
  let harmony;
  for (let bar=1;bar<=Math.max(total,last);bar++) {
    const a=grid.at(bar), b=grid.at(bar+1), length=b-a;
    const active=[], sounding=[];
    notes.forEach((list,i)=>{
      while (list[cursors[i]]?.start+list[cursors[i]]?.len<=a) cursors[i]++;
      const count=active.length;
      for (let j=cursors[i];j<list.length && list[j].start<b;j++)
        if (list[j].start+list[j].len>a) active.push(list[j]);
      if (active.length>count) {
        parts[i].bars.push(bar);
        sounding.push(i+1);
      }
    });
    if (bar>last) continue;
    active.sort((x,y)=>x.start-y.start);
    const beatSize=3840/meter.findLast(([n])=>n<=bar)[2];
    const beat=t=>1+(t-a)/beatSize;
    const chords=[],kick=[],snare=[],gaps=[],bass=[], pitched=[];
    let free=a;
    for (const n of active) {
      const role=parts[n.track].role;
      if (role==="drums") {
        if (n.start<a) continue;
        if ([35,36].includes(n.pitch)) kick.push([beat(n.start),n.vel]);
        if ([38,40].includes(n.pitch)) snare.push([beat(n.start),n.vel]);
      } else if (role==="bass") {
        if (n.start>=a) bass.push([beat(n.start),label(n.pitch),n.len,n.vel]);
      } else {
        pitched.push(n);
        if (role==="melody") {
          if (free<n.start) gaps.push([beat(free),beat(n.start)]);
          free=Math.max(free,n.start+n.len);
        }
      }
    }
    if (free<b) gaps.push([beat(free),beat(b)]);
    for (const [tick] of grid.beatsBetween(a,b)) {
      // Played chords ring into the next beat or arrive early. Count each only
      // on the beat that owns it, so two chords never merge into one name.
      const here=pitched.filter(n=>{
        const end=n.start+n.len;
        return n.start<tick+beatSize && end>tick &&
          (n.start>=tick || end-tick>=beatSize*0.3) &&
          (n.start<tick+beatSize/2 || end<=tick+beatSize*1.25);
      });
      const backing=here.filter(n=>parts[n.track].role!=="melody");
      // A melody can complete a sparse voicing, but passing notes must not
      // relabel an established chord during a rest in the accompaniment.
      const pitchesOf=list=>list.map(n=>n.pitch).sort((x,y)=>x-y);
      let pitches=pitchesOf(backing), name=ChordModel.held(pitches,key);
      if (backing.length<3 && here.length>backing.length && (!harmony?.root || backing.length)) {
        const combined=pitchesOf(here), match=ChordModel.held(combined,key);
        if (!backing.length || match!=="—") { pitches=combined; name=match; }
      }
      if (pitches.length) {
        const tones=[...new Set(pitches.map(p=>label(p).replace(/-?\d+$/,"")))];
        const root=name==="—"?undefined:name.match(/^[A-G][b#]?/)[0];
        // C6 and Am7 share every tone. Without a bass part nothing decides between
        // them, so name the other root instead of settling it here.
        const or=tones.filter(t=>t!==root && name!=="—").filter(t=>{
          const low=pitches.find(p=>label(p).replace(/-?\d+$/,"")===t)%12;
          const other=ChordModel.held([...pitches,low],key);
          return other!=="—" && !other.includes("/");
        });
        harmony={root,...(or.length && {or}),tones,low:label(pitches[0])};
      }
      // The AI reading carries the last harmony through rests. A new part needs actual onsets and rests.
      if (onBeat && bar>=first) onBeat(tick,Math.min(b,tick+beatSize),
        pitches.length && (backing.length || harmony.tones.length>1)?harmony:null);
      chords.push({beat:beat(tick),...harmony});
    }
    if (onBeat || bar<first) continue;
    const data={length,chords,kick,snare,gaps,bass,sounding};
    const id=JSON.stringify(data);
    if (!groups.has(id)) groups.set(id,{numbers:[],...data});
    groups.get(id).numbers.push(bar);
  }
  if (onBeat) return {parts};
  result.bars=[...groups.values()];
  let size=JSON.stringify(result).length;
  if (size>24000) {
    // Share voicings before dropping any rhythms. Array position is the beat.
    const ids=new Map();
    result.harmonies=[];
    for (const group of result.bars) group.chords=group.chords.map(({beat,...chord})=>{
      const id=JSON.stringify(chord);
      if (!ids.has(id)) ids.set(id,result.harmonies.push(chord));
      return ids.get(id);
    });
    size=JSON.stringify(result).length;
  }
  if (size>24000) {
    const edges=names.flatMap(([lo,hi])=>[lo,hi]);
    const distance=n=>Math.min(bars?Math.max(0,bars[0]-n,n-bars[1]):Infinity,
      edges.reduce((d,e)=>Math.min(d,Math.abs(e-n)),Infinity));
    const ranked=result.bars.map(group=>({group,d:Math.min(...group.numbers.map(distance))}));
    for (const {group} of ranked.sort((x,y)=>y.d-x.d)) {
      if (size<=24000) break;
      const before=JSON.stringify(group).length;
      delete group.kick; delete group.snare; delete group.gaps; delete group.bass;
      size+=JSON.stringify(group).length-before;
    }
  }
  return result;
}

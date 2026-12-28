// Public bar numbers are inclusive, like songReading. Clip intervals are half-open.
function bassInput(song,bars) {
  const {grid,tracks}=song, a=grid.at(bars[0]), b=grid.at(bars[1]+1);
  const sequence=[];
  const {parts}=readSongBeats(song,bars,(start,end,h)=>{
    if (!h) return;
    const tones=h.tones.map(pitchClass);
    const root=h.root==null?tones[0]:pitchClass(h.root);
    const key=root+":"+tones.slice().sort().join(",");
    const prev=sequence.at(-1);
    if (prev?.end===start && prev.key===key) prev.end=end;
    else sequence.push({start,end,key,root,tones,others:(h.or??[]).map(pitchClass)});
  });
  const chords=[];
  for (const [i,c] of sequence.entries()) {
    if (c.end<=a || c.start>=b) continue;
    const neighbors=[sequence[i-1],sequence[i+1]].filter(Boolean);
    const score=r=>neighbors.filter(n=>[5,7].includes(Math.abs(n.root-r)%12)).length;
    const root=c.others.reduce((r,x)=>score(x)>score(r)?x:r,c.root);
    chords.push({start:Math.max(a,c.start),end:Math.min(b,c.end),root,tones:c.tones});
  }
  const kicks=[], snares=[];
  for (const n of song.plan.notes) {
    if (n.start<a || n.start>=b || parts[n.track].role!=="drums") continue;
    if ([35,36].includes(n.pitch)) kicks.push(n);
    if ([38,40].includes(n.pitch)) snares.push(n);
  }
  kicks.sort((x,y)=>x.start-y.start);
  const bass=tracks.filter((t,i)=>parts[i].role==="bass")
    .sort((x,y)=>(y.performance?.length??0)-(x.performance?.length??0))[0];
  const backing=tracks.find((t,i)=>parts[i].role==="chords" && t.performance?.some(n=>n.start<b && n.start+n.len>a))
    ?? tracks.find((t,i)=>parts[i].role==="chords");
  let reason=!chords.length?"この範囲に和音を置いてください":"";
  if (bass?.vst && bass.vst.freeze!=="-") reason="ベースのフリーズを解除してください";
  else if (bass?.vst || bass?.zones || bass?.regions?.length) reason="外部音源や録音のベースは書き換えられません";
  else if (bass?.apply || bass?.places.some(q=>q.start<b && q.stop>a &&
    (q.clip.generated || q.clip.automation?.length || q.section || q.feelMap)))
    reason="自動生成や制御点、セクション、演奏の補正があるベースのクリップは書き換えられません";
  return {grid,a,b,chords,kicks,snares,bass,backing,reason};
}

function bassPart(source,song,{bars,id,track}) {
  const input=bassInput(song,bars);
  const {a,b,grid,bass,backing,reason}=input;
  if (reason) throw Error(reason);
  if (!Object.hasOwn(BassLine.patterns,id)) throw Error("弾き方を選んでください");
  const notes=BassLine.notes(input,id);
  if (!notes.length) throw Error("この範囲にベースを置けません");
  const lines=song.lines.slice(), cr=source.includes("\r\n")?"\r":"";
  const insert=(row,rows)=>lines.splice(row,0,...rows.map(s=>s+cr));
  const clip=(start,end,list)=>({
    bars:Math.ceil((end-start)/song.bar),span:(end-start)%song.bar?end-start:0,
    notes:list.map(n=>({...n,start:n.start-start}))
  });
  const part=clip(a,b,notes);
  if (!bass) {
    let name="Bass", i=2;
    while (song.tracks.some(t=>t.name===name)) name="Bass"+i++;
    const anchor=song.tracks[track]??backing??song.tracks[0];
    const text=trackText(name,"Finger Bass")
      .replace(/  clip part1 \{[^}]*\}/,isolatedText(part,"part1").join("\n"))
      .replace("at bar 1 use","at bar "+bars[0]+" use");
    insert(anchor.end+1,text.split("\n"));
    return lines.join("\n");
  }
  const hits=bass.places.filter(q=>q.start<b && q.stop>a);
  const only=hits.length===1 && hits[0];
  // Reuse an ordinary, private clip when trying successive patterns.
  if (only && only.start===a && only.stop===b && !only.overrides && only.clip.row>bass.row && only.clip.end<bass.end &&
      (only.implicit || lines[only.row].trim()==="at bar "+bars[0]+" use "+only.name) &&
      bass.places.filter(q=>q.name===only.name).length===1 &&
      !song.tracks.some(t=>t!==bass && t.clips.includes(only.clip))) {
    lines.splice(only.clip.row,only.clip.end-only.clip.row+1,...isolatedText(part,only.name).map(s=>s+cr));
    return lines.join("\n");
  }
  const used=new Set(bass.clips.map(c=>c.name)), rows=[];
  let number=1;
  function add(start,data) {
    while (used.has("part"+number)) number++;
    const key="part"+number++, bar=grid.position(start).bar, offset=start-grid.at(bar);
    rows.push(...isolatedText(data,key),"  at bar "+bar+" use "+key+(offset?" offset="+offset:""));
  }
  for (const q of bass.places) {
    if (!hits.includes(q)) {
      if (q.implicit) rows.push("  at bar 1 use "+q.name);
      continue;
    }
    if (!q.implicit) patch(lines,q.row,"");
    if (q.start>=a && q.stop<=b) continue;
    const old=[...placedNotes(q,song.bar,()=>{})];
    if (q.start<a) add(q.start,clip(q.start,a,old.filter(n=>n.start<a)));
    if (q.stop>b) add(b,clip(b,q.stop,old.filter(n=>n.start>=b)));
  }
  add(a,part);
  insert(bass.end,rows);
  return lines.join("\n");
}

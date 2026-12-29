function melodyEnd(frames) {
  return Math.min(frames,60*44100);
}

function melodyRange(audio,r) {
  if (r.offset+r.length>audio.length) throw Error("録音の範囲が素材を超えています");
  const length=Math.min(r.length,Math.ceil(60*44100*100/r.stretch));
  const start=r.offset+(r.reverse?r.length-length:0);
  return {length,numberOfChannels:audio.numberOfChannels,getChannelData(i) {
    const samples=audio.getChannelData(i).subarray(start,start+length);
    return r.reverse?samples.slice().reverse():samples;
  }};
}

// 音符がなく、置いた録音が一つだけの曲は、その録音の速さに合わせてよい。
function onlyRecording(song, region) {
  return song.tracks.every(t => !t.performance?.length && (t.regions ?? []).every(r => r === region));
}

// 音から音へ滑る途中や、しゃくり上げの一瞬を、別の音符にしない。隣の音の一部として長さに入れる。
function joinGlides(notes) {
  const out = [];
  const touch = (a,b) => b.start-a.end < 44100*.04 && Math.abs(a.pitch-b.pitch) <= 4;
  const brief = n => n.end-n.start < 44100*.09;
  const ordered = notes.slice().sort((a,b) => a.start-b.start);
  for (let i = 0; i < ordered.length; i++) {
    const n = ordered[i], next = ordered[i+1], prev = out.at(-1);
    if (brief(n) && next && !brief(next) && touch(n,next)) ordered[i+1] = {...next,start:n.start};
    else if (brief(n) && prev && touch(prev,n)) prev.end = n.end;
    else out.push({...n});
  }
  return out;
}

// 音の出だしが8分のマスにどれだけそろうかを、1が全部ちょうどになる数で返す。
function beatFit(notes, bpm) {
  let x = 0, y = 0;
  for (const n of notes) {
    const turn = 2*Math.PI*n.start/44100*bpm/30;
    x += Math.cos(turn);
    y += Math.sin(turn);
  }
  return {fit:Math.hypot(x,y)/notes.length,phase:Math.atan2(y,x)/(2*Math.PI)*30/bpm*44100};
}

// 伴奏のない歌は音量の山が弱いので、音符の出だしの間隔から速さを決める。
function melodyTempo(notes) {
  if (notes.length < 6) return null;
  let best = 0, found = null;
  for (let bpm = 60; bpm <= 180; bpm += .25) {
    const {fit} = beatFit(notes,bpm);
    const score = fit*Math.exp(-.5*(Math.log2(bpm/105)/1.2)**2);
    if (score > best) { best = score; found = bpm; }
  }
  // 音が少ないほど偶然そろいやすいので、求めるそろい方を厳しくする。
  const {fit} = beatFit(notes,found), whole = Math.round(found);
  if (fit < Math.max(.7,Math.sqrt(4/notes.length)+.15)) return null;
  return beatFit(notes,whole).fit > fit*.98 ? whole : found;
}

// Transcription times are frames relative to the selected audio, including rests.
function melodyScore(song, target, at, size, notes, bpm, polyphonic = false, region = null) {
  if (!notes.length || polyphonic)
    throw Error("単音の高さを聴き取れませんでした。伴奏のない歌や楽器の録音を選んでください");
  const occupied = t => t.performance?.length || t.regions?.length;
  const empty = region ? onlyRecording(song,region) : !song.tracks.some(occupied);
  const fresh = !target || occupied(target) || drumPart(song, target);
  const bar = song.grid.position(at).bar, origin = song.grid.at(bar);
  const lines = song.lines.slice();
  // Require several attacks agreeing with the pulse, allowing half beats.
  const ordered = joinGlides(notes);
  if (empty) bpm = melodyTempo(ordered) ?? bpm;
  const matches = ordered.slice(1).filter((n,i) => {
    const beats = (n.start-ordered[i].start)*bpm/(44100*60);
    return beats >= 0.4 && Math.abs(beats-Math.round(beats*2)/2) <= 0.1;
  });
  const reliable = bpm >= 30 && bpm <= 300 && matches.length >= 3 &&
    matches.length >= (ordered.length-1)*0.7;
  let clock = timeline(song.plan);
  if (empty && reliable) {
    if (region) bpm = Math.round(bpm*1000*100/region.stretch)/1000;
    const row = lines.findIndex(l => /^\s*tempo\s/.test(l));
    if (row >= 0) patch(lines,row,"tempo "+bpm);
    const point = song.tempoPoints[0];
    if (point?.tick === 0)
      patch(lines,point.row,["tempo_at",0,Math.round(60000000/bpm),point.shape].filter(Boolean).join(" "));
    if (row < 0) lines.unshift("tempo "+bpm);
    clock = timeline(parse(lines.join("\n")).plan);
  }
  const seconds = clock.seconds(region ? at : origin);
  // 曲がまだ空なら、歌い出しを小節の頭に置く。録音の帯が残る時は、帯と重なる位置のまま。
  let lead = 0;
  if (!region && empty && reliable) {
    const {phase} = beatFit(ordered,bpm), cell = 44100*30/bpm;
    lead = phase+Math.round((ordered[0].start-phase)/cell)*cell;
  }
  const local = frame => clock.tick(seconds+(frame-lead)/44100)-origin;
  const mapped = ordered.map(n => {
    if (region && !(empty && reliable)) {
      const start=Math.round(local(n.start*region.stretch/100));
      return {...n,pitch:n.pitch+region.shift,start,
        len:Math.max(1,Math.round(local(n.end*region.stretch/100))-start)};
    }
    const stretch = region ? region.stretch/100 : 1;
    const raw = local(n.start*stretch), start = Math.max(0,Math.round(Math.round(raw/size)*size));
    return {...n,pitch:n.pitch+(region?.shift ?? 0),start,len:Math.max(1,Math.round(local(n.end*stretch)-raw)),
      played:FeelModel.record(raw,start,size)};
  });
  const bars = Math.ceil(Math.max(...mapped.map(n => n.start+n.len))/song.bar);
  return {...placePart(song,lines,fresh ? null : target,bar,bars,mapped,"Melody"),
    message:ordered.length+"音を入れました"+(empty && !reliable ? "。拍が不確かなため速さはそのままです" : "")};
}

// 空いたパートがあればその中へ、なければ新しいパートへ、音のまとまりを一つ置く。
function placePart(song,lines,target,bar,bars,notes,label) {
  const body = ["bars "+bars,...notes.map(noteText)].join("\n    ");
  let index = song.tracks.indexOf(target), name = "part1";
  if (!target) {
    index = song.tracks.length;
    let i = 1;
    const free = n => !song.tracks.some(t => t.name === n);
    const title = () => i === 1 ? label : label+i;
    while (!free(title())) i++;
    lines.push(trackText(title()).replace("bars 4",body).replace("at bar 1 ","at bar "+bar+" "));
  } else {
    const shift = lines.length-song.lines.length;
    const slot = target.places[0], clip = slot.clip;
    const plain = target.places.length === 1 && target.clips.length === 1 &&
      clip.row > target.row && clip.end < target.end &&
      clip.end === clip.row+2 && /^bars\s+\d+$/.test(lines[clip.row+1+shift].trim()) &&
      !slot.implicit && lines[slot.row+shift].trim() === "at bar 1 use "+slot.name;
    if (plain) {
      name = slot.name;
      patch(lines,slot.row+shift,"at bar "+bar+" use "+name);
      patch(lines,clip.row+1+shift,body);
    } else {
      name = unique(target);
      const insert = ["  clip "+name+" {","    "+body,"  }","  at bar "+bar+" use "+name];
      if (slot.implicit) insert.unshift("  at bar 1 use "+slot.name);
      lines.splice(target.end+shift,0,...insert);
    }
  }
  return {text:lines.join("\n"),index,name};
}

// 参考曲のコードを、鳴る和音として曲へ置く。音のない曲なら速さも参考曲に合わせる。
function harmonyScore(song,target,at,text,bpm) {
  const chords = progression(text,song.key,"close",song.bar), {grid} = song;
  const first = grid.position(at).bar, origin = grid.at(first), notes = [];
  let before = [];
  for (const c of chords) {
    const bar = first+Math.floor(c.start/song.bar), a = grid.at(bar)+c.start%song.bar, b = Math.min(grid.at(bar+1),a+c.len);
    if (b <= a) continue;
    before = nearVoicing(c.pitches,before);
    for (const {soft=0,...n} of ChordRhythm.notes(a,b,before,grid,"quarter"))
      notes.push({...n,start:n.start-origin,vel:96-soft});
  }
  const occupied = t => t.performance?.length || t.regions?.length;
  const lines = song.lines.slice(), empty = !song.tracks.some(occupied);
  const paced = empty && bpm >= 30 && bpm <= 300 && !song.tempoPoints.length;
  if (paced) {
    const row = lines.findIndex(l => /^\s*tempo\s/.test(l));
    if (row >= 0) patch(lines,row,"tempo "+bpm);
    else lines.unshift("tempo "+bpm);
  }
  const usable = target && !occupied(target) && !drumPart(song,target) ? target : null;
  const bars = Math.ceil(chords.at(-1).start/song.bar+.001);
  return {...placePart(song,lines,usable,first,bars,notes,"Chords"),
    message:bars+"小節のコードを入れました"+(paced && bpm !== song.plan.bpm ? "。曲の速さも"+bpm+" BPMにしました" : "")};
}

// 前の和音から指をいちばん動かさない積み方を選ぶ。分数コードの低音はそのまま残す。
function nearVoicing(pitches,before) {
  const low = pitches[0] < 48 ? [pitches[0]] : [], rest = [...new Set(pitches.slice(low.length).map(p => p%12))]
    .filter((pc,_,all) => all.length < 4 || pc !== low[0]%12);
  if (!before.length) return pitches;
  const last = before.filter(p => p >= 48), stacks = [];
  rest.sort((a,b) => a-b);
  for (let turn=0;turn<rest.length;turn++) for (const base of [48,60]) {
    const stack = [base+rest[turn]];
    for (let i=1;i<rest.length;i++) {
      const pc = rest[(turn+i)%rest.length], top = stack.at(-1);
      stack.push(top+((pc-top)%12+12)%12);
    }
    stacks.push(stack);
  }
  const near = stack => stack.reduce((sum,p,i) => sum+Math.abs(p-(last[i] ?? last.at(-1))),0);
  return [...low,...stacks.reduce((best,s) => near(s) < near(best) ? s : best)];
}

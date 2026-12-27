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
  const ordered = notes.slice().sort((a,b) => a.start-b.start);
  const matches = ordered.slice(1).filter((n,i) => {
    const beats = (n.start-ordered[i].start)*bpm/(44100*60);
    return beats >= 0.4 && Math.abs(beats-Math.round(beats*2)/2) <= 0.1;
  });
  const reliable = bpm >= 30 && bpm <= 300 && matches.length >= 3 &&
    matches.length >= (notes.length-1)*0.7;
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
  const local = frame => clock.tick(seconds+frame/44100)-origin;
  const mapped = ordered.map(n => {
    if (region && !(empty && reliable)) {
      const start=Math.round(local(n.start*region.stretch/100));
      return {...n,pitch:n.pitch+region.shift,start,
        len:Math.max(1,Math.round(local(n.end*region.stretch/100))-start)};
    }
    const stretch = region ? region.stretch/100 : 1;
    const raw = local(n.start*stretch), start = Math.round(Math.round(raw/size)*size);
    return {...n,pitch:n.pitch+(region?.shift ?? 0),start,len:Math.max(1,Math.round(local(n.end*stretch)-raw)),
      played:FeelModel.record(raw,start,size)};
  });
  const bars = Math.ceil(Math.max(...mapped.map(n => n.start+n.len))/song.bar);
  const body = ["bars "+bars,...mapped.map(noteText)].join("\n    ");
  let index = song.tracks.indexOf(target), name = "part1";
  if (fresh) {
    index = song.tracks.length;
    let i = 1;
    const free = n => !song.tracks.some(t => t.name === n);
    const title = () => i === 1 ? "Melody" : "Melody"+i;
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
  return {text:lines.join("\n"),index,name,
    message:notes.length+"音を入れました"+(empty && !reliable ? "。拍が不確かなため速さはそのままです" : "")};
}

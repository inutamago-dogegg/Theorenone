// 比較を終えた後も、届いた案を曲ごとに残す。選ばなかった案、捨てた案を後から開ける。
const keptIdeas = (() => {
  const most = 8, room = 2000000;
  const list = () => personalRecords.value("asks","list",draftKey) ?? [];
  const sound = n => [n.start,n.pitch,n.len,n.vel,n.offsetMs??0,n.cents??0].join(":");
  const settings = t => JSON.stringify([t.voice,t.vst,t.gain,t.pan,t.mute,t.solo,t.fx && {...t.fx,row:0}]);
  const outside = m => m.lines.filter((_,i) => !m.tracks.some(t => t.row <= i && i <= t.end)).join("\n");
  function save(rows) {
    while (rows.length > most || (rows.length > 1 && JSON.stringify(rows).length > room)) rows.pop();
    personalRecords.write("asks","list",rows,draftKey);
  }
  // 前と後の譜面の違いを、一続きの変更にする。
  function difference(before,after,purpose) {
    const a = before.split("\n"), b = after.split("\n");
    let from = 0, tail = 0;
    while (from < a.length && from < b.length && a[from] === b[from]) from++;
    while (tail < a.length-from && tail < b.length-from && a.at(-1-tail) === b.at(-1-tail)) tail++;
    return [{line:from+1,before:a.slice(from,a.length-tail),after:b.slice(from,b.length-tail),purpose}];
  }
  // 比較を閉じる直前に呼ぶ。手で直した形も、届いた形と並べて残す。
  function keep(adopt) {
    if (!review?.codex || !review.options?.length) return;
    const rows = list(), old = rows.find(r => r.id === review.kept);
    const edited = src !== review.expected && src !== original;
    if (old && !edited && review.options.length === review.opened) {
      if (adopt && !old.adopted) { old.adopted = true; save(rows); }
      return;
    }
    if (adopt && !edited && review.options.length === 1 && review.active.every(Boolean)) return;
    const ideas = review.options.map(({name,summary,changes}) => ({name,summary,changes}));
    if (edited) ideas.unshift({name:"直した案",summary:review.options[review.choice].name,
      changes:difference(original,src,"直した案")});
    rows.unshift({id:crypto.randomUUID(),prompt:review.prompt ?? "",base:original,ideas,
      target:review.target,adopted:!!adopt});
    save(rows);
  }
  // 案の後で小節を足したり消したりした曲には、元の曲と案にも同じ足し引きをしてから重ねる。
  // どこで何小節動いたかは、両方の曲に残っている音の位置から読む。
  function followBars(base,text) {
    let moved = false;
    const key = (t,n,start) => t+"/"+n.pitch+"/"+start;
    const there = new Set(model.plan.notes.map(n => key(model.tracks[n.track].name,n,n.start)));
    const bars = song => Math.ceil(Math.max(0,...song.plan.notes.map(n => n.start))/song.bar+.001);
    for (let round = 0; round < 4; round++) {
      const song = parse(base), all = song.plan.notes.filter(n => model.tracks.some(t => t.name === song.tracks[n.track].name));
      const every = Math.ceil(all.length/600), notes = all.filter((_,i) => i%every === 0), length = bars(song);
      const still = notes.filter(n => there.has(key(song.tracks[n.track].name,n,n.start))).length;
      let best = {found:still};
      const counts = new Set([...Array.from({length:8},(_,i) => [i+1,-i-1]).flat(),bars(model)-length]);
      counts.delete(0);
      for (const count of counts) for (let bar = 1; bar <= length; bar++) {
        const from = song.grid.at(bar), gone = count < 0 ? song.grid.at(bar-count) : from;
        let found = 0;
        for (const n of notes) if (n.start < from || n.start >= gone)
          found += there.has(key(song.tracks[n.track].name,n,n.start < from ? n.start : n.start+count*song.bar));
        if (found > best.found) best = {found,count,bar};
      }
      if (!best.count) break;
      const {count,bar} = best, whole = [{from:1,size:Infinity}];
      const apply = source => writeBars(source,bar,bar+Math.abs(count),count > 0 ?
        insertBars(whole,bar,[{from:1,size:count,empty:true}]) : removeBars(whole,bar,bar-count));
      base = apply(base); text = apply(text); moved = true;
    }
    return {base,text,moved};
  }
  // 案が変えた小節の音だけを今の曲へ入れる。ほかの小節とほかのパートは今のまま。
  function carry(row,idea) {
    if (row.base === src) return idea.changes;
    const {base:source,text,moved} = followBars(row.base,applyScoreLines(row.base,idea.changes));
    const base = parse(source), wanted = parse(text);
    const notes = (m,name) => {
      const i = m.tracks.findIndex(t => t.name === name);
      return m.plan.notes.filter(n => n.track === i);
    };
    const parts = wanted.tracks.flatMap(t => {
      const was = base.tracks.find(x => x.name === t.name), bars = new Set();
      const a = notes(base,t.name), b = notes(wanted,t.name), old = new Set(a.map(sound)), now = new Set(b.map(sound));
      for (const n of [...a.filter(n => !now.has(sound(n))),...b.filter(n => !old.has(sound(n)))])
        bars.add(Math.floor(wanted.grid.number(n.start)));
      const set = !was || settings(was) !== settings(t);
      return bars.size || set ? [{t,was,bars,set,name:t.name}] : [];
    });
    function arrived(result) {
      const song = parse(result);
      return parts.every(({t,bars,set,name}) => {
        const now = song.tracks.find(x => x.name === name);
        const heard = (m,key) => notes(m,key).filter(n => bars.has(Math.floor(wanted.grid.number(n.start)))).map(sound).sort().join();
        return now && (!set || settings(now) === settings(t)) && heard(song,name) === heard(wanted,t.name);
      });
    }
    if (!moved) try {
      const changes = rebaseIdea(row,idea).changes;
      if (arrived(applyScoreLines(src,changes))) return changes;
    } catch { /* 同じ所を直した後なら、音の単位で入れる。 */ }
    if (outside(wanted) !== outside(base) || base.tracks.some(t => !wanted.tracks.some(x => x.name === t.name)))
      throw Error("conflict");
    let result = src;
    for (const part of parts) {
      const song = parse(result), {t} = part, now = song.tracks.find(x => x.name === t.name);
      const block = wanted.lines.slice(t.row,t.end+1), lines = song.lines.slice();
      if (!part.was) {
        // 採用した案のパートとは入れ替え、作る人が同じ名前で作ったパートは残して隣に足す。
        if (now && row.adopted) lines.splice(now.row,now.end-now.row+1,...block);
        else {
          for (let n = 2; song.tracks.some(x => x.name === part.name); n++) part.name = t.name+n;
          block[0] = block[0].replace(/^(\s*track\s+)\S+/,(_,head) => head+part.name);
          lines.splice(Math.max(...song.tracks.map(x => x.end))+1,0,...block);
        }
        result = lines.join("\n");
      } else for (const bar of part.bars)
        result = revertNotes(result,text,bar,bar+1,t.name) ?? result;
    }
    if (!arrived(result)) throw Error("conflict");
    return result === src ? [] : difference(src,result,idea.summary);
  }
  function open(id) {
    const row = list().find(r => r.id === id);
    if (!row || original !== null) return false;
    let same = 0;
    const ideas = row.ideas.flatMap(idea => {
      try {
        const changes = carry(row,idea);
        // 今の曲と同じ案は、選び直す物が無い。
        if (!changes.length || applyScoreLines(src,changes) === src) { same++; return []; }
        operate({method:"validate",base:revision,changes});
        return [{...idea,changes}];
      } catch { return []; }
    });
    if (!ideas.length) {
      notice(same ? "今の曲と同じ音です" : "今の曲には重ねられませんでした");
      return false;
    }
    const [first,...alternatives] = ideas;
    operate({method:"propose",base:revision,preview:true,namedProposal:true,
      prompt:row.prompt,name:first.name,summary:first.summary,changes:first.changes,alternatives});
    if (!review) return false;
    Object.assign(review,{target:row.target,codex:true,kept:row.id,opened:ideas.length});
    persist();
    if (requestDraft.trim() === row.prompt) setAsk("");
    msg("案を開きました");
    controlPanel();
    return true;
  }
  return {list,keep,open,carry};
})();

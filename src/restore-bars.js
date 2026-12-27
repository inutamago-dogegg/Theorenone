// One private clipboard, so restoring a take never replaces the user's copy.
function restoreBars(current,previous,first,last) {
  const snapshots = [];
  const mixed = current.includes("\r\n") && /[^\r]\n/.test(current);
  const preserved = new Map();
  const take = {
    capture(song) {
      snapshots.push(restoreContent(song,this.before,first,last));
      if (mixed && snapshots.length===2) this.output=song.tracks;
    },
    match(song,stop) {
      const targets=matchParts(this.before,song);
      this.notice=restoreParts(this.before,song,targets,first,last,stop);
      if (mixed) {
        const rows=current.split("\n");
        for (const t of song.tracks) if (!targets.includes(t))
          preserved.set(t.name,rows.slice(t.row,t.end+1));
      }
      return targets.filter(Boolean);
    }
  };
  const edit = rangeEditor(take);
  const source = previous.replace(/\r\n/g,"\n");
  edit(source,"copy",first,last);
  const before = take.before = parse(source);
  if (before.grid.at(last-1)>=before.plan.end)
    throw Error("前の形には"+(last-1)+"小節目がありません。範囲を短くしてください。曲は変更していません");
  if (current.replace(/\r\n/g,"\n")===source) return {source:current,first,last};
  const result = edit(current.replace(/\r\n/g,"\n"),"restore",first,last,first);
  // Rewriting a split again can allocate new clip identifiers and blank rows.
  // Compare playback and editable labels independently of those identifiers.
  if (snapshots[0]===snapshots[1]) result.source=current;
  else if (mixed) {
    const rows=result.source.split("\n");
    for (const t of take.output) if (preserved.has(t.name))
      rows.splice(t.row,t.end-t.row+1,...preserved.get(t.name));
    result.source=rows.join("\n");
  }
  else if (current.includes("\r\n")) result.source=result.source.replace(/\r?\n/g,"\r\n");
  if (take.notice) result.notice=take.notice;
  return result;
}

function restoreParts(old,song,targets,first,last,stop) {
  const lo=old.grid.at(first), hi=old.grid.at(last);
  const label=t=>t.meta?.display_name || t.name;
  const extra=song.tracks.filter(t=>!targets.includes(t));
  const missing=[];
  // Keep matchParts' slot fallback for renames, but not when several
  // unmatched parts could occupy that slot after an insertion or removal.
  for (const [i,t] of old.tracks.entries()) {
    if (targets[i]?.name===t.name) continue;
    const candidates=extra.filter(q=>drumPart(song,q)===drumPart(old,t));
    if (candidates.length)
      stop("「"+label(t)+"」に対応するパートを決められません。パートの名前をそろえてください");
    if (!targets[i] && restoreActivity(old,t,lo,hi)) missing.push(label(t));
  }
  old.tracks=old.tracks.filter((t,i)=>targets[i]);
  if (missing.length) return missing.join("、")+" は今の曲に無いため、戻していません";
}

function restoreActivity(song,t,lo,hi) {
  if (t.performance?.some(n=>n.start<hi && n.start+n.len>lo)) return true;
  if (t.regions?.length) {
    const time=timeline(song.plan);
    if (t.regions.some(r=>r.start<hi &&
        time.seconds(r.start)+Math.round(r.length*r.stretch/100)/44100>time.seconds(lo))) return true;
  }
  const lanes=new Map();
  for (const p of [...(t.combined ?? t.automation ?? []),...(t.parameters ?? [])]) {
    const key=p.lane ?? JSON.stringify([p.id,p.param]);
    const [a,b]=lanes.get(key) ?? [Infinity,-Infinity];
    lanes.set(key,[Math.min(a,p.tick),Math.max(b,p.tick)]);
  }
  return [...lanes.values()].some(([a,b])=>a<hi && b>=lo);
}

function restoreContent(song,before,first,last) {
  const {plan,arrangement,tracks,grid} = song;
  const lo = grid.at(first), hi = grid.at(last);
  const labels = matchParts(before,song).map((t,i)=>{
    const pattern = before.patterns.find(p=>p.name===before.tracks[i].apply);
    return t.places.filter(p=>p.start<hi && lo<p.stop && !(pattern?.steps && /^beat\d+$/.test(p.name)))
      .map(p=>[p.start,p.stop,p.name.replace(/_take\d+$/,""),p.tight,p.bounce,p.division,p.scatter,p.roll,p.borrow,p.feelMap]).sort();
  });
  const notes = tracks.map(t=>(t.performance ?? []).map(n=>
    [n.start,n.pitch,n.len,n.vel,n.channel,n.cents,n.offsetMs,n.articulation,n.played??0]).sort());
  return JSON.stringify([notes,labels,plan.end,plan.tempos,plan.beats,plan.denominator,plan.meters,plan.controls,
    plan.regions,plan.channels,tracks.map(t=>[t.parameters,t.designs]),
    arrangement.barNames,arrangement.sections,arrangement.markers,
    song.progressions.map(g=>[g.name,chordBars(g)])],(key,value)=>key==="row"?undefined:value);
}

function restoreGrid(song,parts,stop) {
  const {owner:old,from,size} = parts.find(p=>p.restore);
  const lo = song.grid.at(from), hi = song.grid.at(from+size);
  for (let i=from;i<from+size;i++) {
    if (song.grid.at(i+1)-song.grid.at(i)!==old.grid.at(i+1)-old.grid.at(i))
      stop(i+"小節目の拍子が違い、後ろの音がずれます。小節の長さをそろえてください");
  }
  const names = new Map();
  for (const t of song.tracks) {
    const source = old.tracks.find(q=>q.name===t.name);
    const label = "「"+(t.meta?.display_name || t.name)+"」";
    if (!source) continue;
    if (source.follow!==t.follow || t.follow && (source.voicing!==t.voicing ||
        source.octave!==t.octave || source.apply!==t.apply || JSON.stringify(song.key)!==JSON.stringify(old.key)))
      stop(label+"の自動伴奏が違います。使うコード進行をそろえてください");
    names.set(t,new Set(t.clips.map(c=>c.name)));
  }
  const structure = s=>JSON.stringify([s.arrangement.sections,s.arrangement.markers],
    (key,value)=>key==="row"?undefined:value);
  const keepSections = structure(song)===structure(old);
  return {
    skip: t=>!names.has(t),
    keepSections,
    sameTempo: song.plan.bpm===old.plan.bpm && JSON.stringify(song.plan.tempos)===JSON.stringify(old.plan.tempos),
    sameMeter: song.plan.beats===old.plan.beats && song.plan.denominator===old.plan.denominator &&
      JSON.stringify(song.plan.meters)===JSON.stringify(old.plan.meters),
    // A sustained note can outlast even the placement that started it.
    end(p,notes,start) {
      return p.stop>start ? p.stop : notes.reduce((end,n)=>Math.max(end,n.start+n.len),p.stop);
    },
    *notes(notes,start) {
      for (const n of notes) {
        if (n.start>=start) yield n;
        else if (n.start+n.len>start) yield {...n,start,len:n.start+n.len-start};
      }
    },
    keep(p,notes) {
      if (p.implicit || p.section && !keepSections) return false;
      return p.start>=hi || p.stop<=lo && notes.every(n=>n.start+n.len<=lo);
    },
    name(t,p) {
      const used = names.get(t);
      if (!used.has(p.name)) {
        used.add(p.name);
        return p.name;
      }
      let name, serial=0;
      do name=p.name+"_take"+(++serial); while (used.has(name));
      used.add(name);
      return name;
    }
  };
}

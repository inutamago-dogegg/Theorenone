// Capture the performance, including the source curves, before cutting any lines.
function clipSnapshot(song, track, place) {
  return { ...place, snapshot: { ...track, song } };
}

function samePart(copy,song,track) {
  const {song:source,name} = copy.snapshot;
  return matchParts(source,song)[source.tracks.findIndex(t=>t.name===name)]?.name===track.name;
}

function clipPasteReason(copy,song,target) {
  const source = copy.snapshot;
  if (samePart(copy,song,target)) return "";
  if (source.follow || target.follow) return "自動伴奏のないパート同士で貼り付けてください";
  if (drumPart(source.song,source)!==drumPart(song,target))
    return "ドラム同士か、音程のあるパート同士で貼り付けてください";
  if (placedNotes(copy,source.song.bar,()=>{}).next().done)
    return source.regions?.length ? "音声素材は音符として貼り付けられません" : "コピー元に音符がありません";
  return "";
}

function clipPasteAt(copy,song,track,manual,tick,last) {
  if (manual) return Math.round(tick);
  if (last?.song===song && last.copy===copy && last.track===track) return last.stop;
  return samePart(copy,song,track) ? copy.stop : copy.start;
}

// Convert one external operation to a normal reviewable source change.
function clipProposal(source,request) {
  if (!request || Array.isArray(request)) return request;
  if (["bars_name","remove_bar_name"].includes(request.action))
    return scoreProposal(source,barNameChange(source,request),
      request.action==="bars_name" ? "小節に名前を付ける" : "小節の名前を外す");
  const {action,track,placement,tick,name} = request;
  const purposes = {split:"ここで切る",duplicate:"複製",paste:"貼り付け",delete:"クリップを削除",rename:"名前を変える"};
  const base = parse(source), i = base.tracks.findIndex(t=>t.name===track);
  if (!Object.hasOwn(purposes,action) || !Number.isInteger(placement) ||
      !base.tracks[i]?.places[placement-1]) throw Error("クリップと操作を確認してください");
  const origin = action==="rename" ? base : stepTrackScore(base,base.tracks[i]);
  const from = origin.tracks[i], q = from.places[placement-1];
  const target = action==="paste" && request.targetTrack!=null ? request.targetTrack : track;
  const dest = base.tracks.find(t=>t.name===target);
  if (!dest) throw Error("貼り付け先のパートを確認してください");
  const song = target===track ? origin : stepTrackScore(base,dest);
  const t = song.tracks.find(t=>t.name===target);
  if (t.vst && t.vst.freeze!=="-") throw Error("トラックのフリーズを解除してください");
  const copy = ["duplicate","paste"].includes(action) ? clipSnapshot(origin,from,q) : null;
  const at = action==="duplicate" ? q.stop : tick ?? (target===track ? q.stop : q.start);
  if (!Number.isInteger(at) || at<0) throw Error("位置を確認してください");
  const job = clipChange(song,t,target===track ? q : t.places[0],action,at,copy,name);
  const lines = song.lines.slice();
  job.change(lines);
  return scoreProposal(source,placementScore(job.before,lines,job.copy,null),job.notice || purposes[action]);
}
function scoreProposal(source,result,purpose) {
  const before = source.split("\n"), after = result.split("\n");
  let first = 0;
  while (first<before.length && before[first]===after[first]) first++;
  while (before.length>first && after.length>first && before.at(-1)===after.at(-1)) {
    before.pop();
    after.pop();
  }
  return [{line:first+1,before:before.slice(first),after:after.slice(first),purpose}];
}

function pasteParameter(source,id,param,start,stop,offset,initial,event) {
  const points = (source.parameters ?? []).filter(p=>p.id===id && p.param===param)
    .sort((a,b)=>a.tick-b.tick);
  const lo = start+offset;
  if (!points.some(p=>p.tick===lo))
    event(start,points.findLast(p=>p.tick<lo)?.value ?? initial);
  for (const p of points)
    if (lo<=p.tick && p.tick<stop+offset)
      event(p.tick-offset,p.value,isMoveEdge(source.song.lines[p.row],p) ? null : "");
}

function clipChange(song,track,place,action,at,copy,name,keepTranspose=false) {
  const {bar,grid} = song;
  const cross = action==="paste" && !samePart(copy,song,track);
  if (cross) {
    const why = clipPasteReason(copy,song,track);
    if (why) throw Error(why);
  }
  const notice = cross && (copy.snapshot.automation?.length || copy.snapshot.parameters?.length ||
    copy.clip.automation?.length) ? "音符を貼り付けました。オートメーションは元のクリップだけにあります" : "";
  const extra = [];
  const names = new Set(track.clips.map(c=>c.name));
  const placeholder = copy && track.places.length===1 && /\/\/ empty$/.test(song.lines[place.row]) &&
    !place.clip.notes.length && !place.clip.automation?.length;
  function fresh() {
    let i = 1;
    while (names.has("part"+i)) i++;
    names.add("part"+i);
    return "part"+i;
  }
  function position(start,key) {
    const number = Math.floor(grid.number(start)), delta = start-grid.at(number);
    return "at bar "+number+" use "+key+(delta ? " offset="+delta : "");
  }
  function piece(q,a,b,start) {
    const length = b-a, key = fresh();
    const notes = [];
    const feel=typeof FeelModel!=="undefined" ? FeelModel.slice(q) : null;
    const whole=feel?.whole(a,b,q.snapshot?.song.bar ?? bar,bar,key,cross && q===copy);
    if (whole) {
      extra.push(...whole.lines);
      return position(start,key)+whole.suffix;
    }
    const score = feel?.score ?? q;
    const transpose = keepTranspose && q.transpose && q.invert==null ? q.transpose : 0;
    for (const n of placedNotes(transpose ? {...score,transpose:0} : score,q.snapshot?.song.bar ?? bar,()=>{}))
      if (a<=n.start && n.start<b) notes.push({...n,start:n.start-a});
    const automation = cross && q===copy ? [] : ((q.snapshot ?? track).clipPoints ?? [])
      .filter(x=>a<=x.tick && x.tick<b && q.clip.automation?.some(y=>y.row===x.row))
      .map(x=>({...x,tick:x.tick-a}));
    extra.push(...isolatedText({bars:Math.ceil(length/bar),span:length%bar ? length : 0,notes,automation},key));
    return position(start,key)+(feel?.suffix ?? "")+(transpose ? " transpose="+transpose : "");
  }
  function replacePlace(lines,q,text) {
    if (q.implicit) extra.push("  "+text);
    else patch(lines,q.row,text);
  }
  let before = track, index = track.places.indexOf(place);
  if (action==="delete" || action==="cut") before = {...track,removed:place};
  if (action==="paste" || action==="duplicate") index = track.places.length;
  if (action==="split") {
    index++;
    before = {...track,keepCurves:true};
  }
  function change(lines) {
    if (action==="rename") {
      if (typeof name!=="string" || !/^[\wぁ-龥ー-]+$/.test(name) || (names.has(name) && name!==place.name))
        throw Error("別の名前を入力してください。日本語、英数字、-、_ が使えます");
      const def = track.clips.find(c=>c.name===place.name);
      lines[def.row] = lines[def.row].replace(/(clip\s+)\S+/,(_,head)=>head+name);
      for (const t of song.tracks) if (t.clips.includes(def))
        for (const q of t.places) if (!q.implicit && q.name===place.name)
          lines[q.row] = lines[q.row].replace(/(use\s+)\S+/,(_,head)=>head+name);
      return;
    }
    if (before.removed) {
      if (!place.implicit) patch(lines,place.row,"");
      // Every track needs an editable placement, even after removing its last sound.
      if (track.places.length===1) {
        const key = fresh();
        extra.push("  clip "+key+" {","    bars 1","  }","  at bar 1 use "+key+" // empty");
      }
    } else if (action==="split") {
      if (!(place.start<at && at<place.stop)) throw Error("クリップの途中を選んでください");
      const left = piece(place,place.start,at,place.start);
      const right = piece(place,at,place.stop,at);
      replacePlace(lines,place,left+"\n  "+right);
      // Keep the actual curve even when the cut crosses a fade.
      for (const point of track.automation ?? []) {
        const tag = lines[point.row].match(fadeTag);
        if (tag && +tag[2]===place.start && +tag[3]===place.stop)
          lines[point.row] = lines[point.row].replace(fadeTag,"");
      }
    } else {
      const length = copy.stop-copy.start;
      const places = placeholder ? [] : track.places;
      if (placeholder) {
        patch(lines,place.row,"");
        index = 0;
      }
      const over = places.find(q=>q.start<=at && at<q.stop);
      if (over) at = at<(over.start+over.stop)/2 ? over.start : over.stop;
      if (places.some(q=>q.start<at && at<q.stop))
        throw Error("クリップが重なっています。別の位置を選んでください");
      if (places.some(q=>at<=q.start && q.start<at+length)) {
        // A new clip enters from beyond the score, so there is no gap to close.
        const moving = {start:20000001,stop:20000001+length};
        for (const q of places) {
          const drop = clipDrop([q],moving,at,at,song);
          if (drop.error && q.section)
            replacePlace(lines,q,piece(q,q.start,q.stop,q.start+length));
          else if (drop.error) throw Error(drop.error);
          else if (drop.changes.has(q)) replacePlace(lines,q,drop.changes.get(q));
        }
      } else if (places[0]?.implicit) extra.push("  at bar 1 use "+places[0].name);
      extra.push("  "+piece(copy,copy.start,copy.stop,at));
    }
    lines.splice(track.end,0,...extra);
  }
  if (placeholder) before = {...track,places:[]};
  // A new placement moves the destination's neighbours without importing any source curves.
  return {before,change,copy:cross ? null : copy,notice,get index(){return index;}};
}

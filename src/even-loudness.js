// 歪みや圧縮を足した案は、音が大きくなった分だけ良く聞こえてしまう。
// 同じ音符で前の音作りと鳴らし比べ、違いをコンプレッサーの補正で戻す。
const loudnessAsked = /音量|ボリューム|大き|でか|小さ|うるさ|静か|目立|前に出|控えめ|引っ込|抑え|奥|遠く|近く|dB/i;
const evenIdeas = (() => {
  const soundLine = /^\s*(instrument|mix|fx|tone)\s/;
  async function level(text, name) {
    const {plan,tracks} = parse(text), i = tracks.findIndex(t => t.name === name);
    const mine = list => (list ?? []).filter(x => x.track === i);
    const notes = mine(plan.notes), regions = mine(plan.regions), zones = mine(plan.zones);
    const from = Math.min(...[...notes,...regions].map(x => x.start));
    // プラグインは起動に時間がかかるので、内蔵の音だけを測る。
    const plugin = plan.instruments?.[i];
    if (!Number.isFinite(from) || plugin && !plugin.plugin.startsWith("sf2:")) return NaN;
    const to = Math.min(plan.end, from + 16 * 3840);
    const wav = new Int16Array(await request("audio/" + from + "/" + to,
      {...plan,notes,regions,zones,outputFx:{},inserts:(plan.inserts ?? []).map(() => [])}),44);
    const sides = [0,1].map(side => {
      const out = new Float32Array(wav.length >> 1);
      for (let k=0;k<out.length;k++) out[k] = wav[2*k+side] / 32768;
      return out;
    });
    return measureLoudness(...sides,44100);
  }
  // 音作りの行だけを前のものに戻した譜面。音符は案のまま。
  function priorSound(text, track, source, old, gain) {
    const lines = text.split("\n");
    const own = (all,t) => all.slice(t.row+1,t.end).filter((s,i,part) =>
      soundLine.test(s) && !part.slice(0,i).some(x => /\{\s*$/.test(x)));
    const now = own(lines,track), before = own(source.split("\n"),old);
    const keep = gain ? now.filter(s => /^\s*mix\s/.test(s)) : before.filter(s => /^\s*mix\s/.test(s));
    const rest = before.filter(s => !/^\s*mix\s/.test(s));
    const body = lines.slice(track.row+1,track.end).filter(s => !now.includes(s));
    return [...lines.slice(0,track.row+1),...rest,...keep,...body,...lines.slice(track.end)].join("\n");
  }
  // 案の中の補正の値を書き換える。書く所が無ければ、効果の行の下に足す。
  function setMakeup(edits, text, track, makeup) {
    const lines = text.split("\n"), row = (track.tone ?? track.fx).row;
    const line = track.tone ? lines[row].replace(/-?\d+\s*$/,makeup) : "  tone 0 0 0 -18 1 10 120 " + makeup;
    let shift = 0;
    for (const edit of [...edits].reverse().sort((a,b) => a.line-b.line)) {
      const at = row - (edit.line - 1 + shift);
      if (at >= 0 && at < edit.after.length)
        return edits.map(e => e !== edit ? e :
          {...e,after:e.after.toSpliced(track.tone ? at : at+1,track.tone ? 1 : 0,line)});
      if (at < 0) break;
      shift += edit.after.length - edit.before.length;
    }
    return [...edits,track.tone ? {...edits[0],line:row+1-shift,before:[lines[row]],after:[line]} :
      {...edits[0],line:row+2-shift,before:[],after:[line]}];
  }
  async function even(job, idea) {
    const source = job.parent?.length ? applyScoreLines(job.base,job.parent) : job.base;
    const before = parse(source);
    let edits = idea.own ?? idea.changes;
    for (const old of before.tracks) {
      const text = applyScoreLines(source,edits), track = parse(text).tracks.find(t => t.name === old.name);
      const shape = t => JSON.stringify([t.fx && {...t.fx,row:0},t.tone && {...t.tone,row:0}]);
      if (!track || !(track.fx || track.tone) || shape(track) === shape(old)) continue;
      const [was,now] = await Promise.all([level(priorSound(text,track,source,old,track.gain === old.gain),old.name),level(text,old.name)]);
      const off = now - was;
      // 案が自分で音量を下げている時は、大きくなった分だけを直す。
      if (!Number.isFinite(off) || Math.abs(off) <= 1 || off < 0 && track.gain !== old.gain) continue;
      const makeup = Math.max(-12,Math.min(24,Math.round((track.tone?.makeup ?? 0) - off)));
      edits = setMakeup(edits,text,track,makeup);
    }
    if (edits === (idea.own ?? idea.changes)) return idea;
    const changes = job.parent ? fromOriginal(job,edits,idea.summary) : edits;
    compileChanges(job.base,changes,job.scope,job.lock);
    return {...idea,changes,...(job.parent && {own:edits})};
  }
  return async job => {
    if (loudnessAsked.test(job.prompt)) return job.ideas;
    // 測れない時も、届いた案はそのまま使えるようにする。
    let timer;
    const late = new Promise(done => { timer = setTimeout(done,5000); });
    try {
      return await Promise.all(job.ideas.map(idea =>
        Promise.race([even(job,idea).catch(() => idea),late.then(() => idea)])));
    } finally { clearTimeout(timer); }
  };
})();

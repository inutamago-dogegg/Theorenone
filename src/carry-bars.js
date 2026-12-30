// 別の曲でコピーした小節を、今の曲へパートとして足す。今の曲の小節やパートは動かさない。
// 拍で写すので、速さは今の曲に合う。持って来るのは、コピーした時に聴こえていたパートだけ。
const CarryBars = (() => {
  let held;
  const sound = /^\s*(instrument|mix|fx|tone|vst|vst_ports|sample|insert|processor)\s/;
  function copy(source,first,last,only) {
    held = {only,source,first,last,song:songIdentity,note:localCopy};
  }
  // 後から音符やクリップをコピーしたら、そちらを貼る。
  const ready = () => !!held && held.song !== songIdentity && held.note === localCopy;
  // 選んだ小節の中での、音量と左右の動き。ミックスの値からの差がある時だけ、クリップの線にする。
  function shape(plan,i,own,notes,a,b) {
    const none = {lines:[],cents:() => 0};
    if (!plan.controls?.length) return none;
    const ch = plan.midi_channels[i], ref = plan.midi_levels?.[ch];
    const controls = ref || !plan.midi_mix ? plan.controls : plan.controls.filter(([t,,k,p]) => t || k || p !== 7 && p !== 10);
    const list = midiImport.states(controls,ch,ref ? 100 : 127), [level,middle] = ref ?? [127,64];
    const side = v => (v-64)/(v < 64 ? 64 : 63);
    const parts = list.map((s,k) => ({start:Math.max(a,s.tick),stop:Math.min(b,list[k+1]?.tick ?? Infinity),
      level:Math.min(200,Math.round(s.level/level*100)),cents:Math.round(s.cents),
      pan:Math.round(Math.max(-1,Math.min(1,own/100+side(s.pan)-side(middle)))*100)})).filter(s => s.stop > s.start);
    const heard = parts.filter(s => notes.some(n => n.start < s.stop && n.start+n.len > s.start));
    const lines = [];
    for (const [key,still,step] of [["level",100,3],["pan",own,3]]) {
      if (heard.every(s => Math.abs(s[key]-still) < step)) continue;
      let last;
      for (const s of parts) if (last == null || Math.abs(s[key]-last) >= step || (s[key] !== last && (!s[key] || s[key] === still)))
        lines.push("    "+key+" "+Math.round(s.start-a)+" "+(last = s[key])+" 1");
    }
    // 曲げた音は、一番長く鳴っている高さで写す。
    const cents = n => {
      if (ch === 9) return 0;
      const spans = new Map();
      for (const s of parts) {
        const len = Math.min(s.stop,n.start+n.len)-Math.max(s.start,n.start);
        if (len > 0) spans.set(s.cents,(spans.get(s.cents) ?? 0)+len);
      }
      const rows = [...spans].sort((x,y) => x[0]-y[0]), half = rows.reduce((t,x) => t+x[1],0)/2;
      let sum = 0;
      return Math.max(-1200,Math.min(1200,rows.find(x => (sum += x[1]) >= half)?.[0] ?? 0));
    };
    return {lines,cents};
  }
  // まだ何も入っていない曲は、最初に入れる音の速さと拍子に合わせる。自分で変えてあれば、そのまま。
  function firstTempo(source,bpm,meter) {
    const song = parse(source), {plan,lines} = song, speed = Math.round(bpm*100)/100;
    if (plan.notes.length || plan.regions.length) return source;
    const set = (from,to) => { const row = lines.findIndex(l => l.trim() === from); if (row >= 0) lines[row] = to; };
    if (!song.tempoPoints.length && speed >= 15 && speed <= 600) set("tempo 120","tempo "+speed);
    if (!plan.meters.length && meter) set("meter 4/4","meter "+meter.join("/"));
    return lines.join("\n");
  }
  function meterAt(plan,tick) {
    const [,n,d] = plan.meters.findLast(m => m[0] <= tick) ?? [0,plan.beats,plan.denominator];
    return [n,d];
  }
  function add(source,copied,at) {
    const from = parse(copied.source), clock = timeline(from.plan);
    const a = from.grid.at(copied.first), to = parse(firstTempo(source,60/(clock.seconds(a+960)-clock.seconds(a)),meterAt(from.plan,a))), b = from.grid.at(copied.last), span = b-a;
    const {notes} = pedalPlayback(from.plan), used = new Set(to.tracks.map(t => t.name)), names = [], blocks = [];
    const begin = to.grid.at(at), lines = to.lines.slice(), adds = [];
    const instrument = (song,t) => song.lines[t.instrument]?.trim();
    from.tracks.forEach((track,i) => {
      if (copied.only && track.name !== copied.only) return;
      const chosen = notes.filter(n => n.track === i && n.start < b && n.start+n.len > a &&
        // 前の小節からはみ出した切れ端は写さない。伸ばしている音は頭から鳴らす。
        (n.start >= a || n.start+n.len-a >= Math.min(480,n.len/2)));
      const move = shape(from.plan,i,track.pan,chosen,a,b);
      const rows = chosen.map(n => {
        const start = Math.max(0,Math.round(n.start-a));
        return "    "+noteText({...n,spelling:null,cents:(n.cents ?? 0)+move.cents(n),start,len:Math.max(1,Math.round(Math.min(n.start+n.len,b)-a)-start)});
      });
      if (!rows.length) return;
      const clip = ["    bars "+Math.ceil(span/to.bar),...(span%to.bar ? ["    span "+span] : []),...move.lines,...rows,"  }"];
      // 続けて貼る時は、前に貼った同じ名前と音のパートの、空いている所へ入れる。
      // 音量や左右の線は前後の小節にも効くので、線のあるパートとは分ける。
      const same = !move.lines.length && to.tracks.find(t => !t.clipPoints?.some(p => p.lane === 0 || p.lane === 5) && !names.includes(t.name) && !t.apply && (!t.vst || t.vst.freeze === "-") &&
        (t.name === track.name || t.name.startsWith(track.name+"_") && /^\d+$/.test(t.name.slice(track.name.length+1))) &&
        instrument(to,t) && instrument(to,t) === instrument(from,track) &&
        !t.places.some(q => q.start < begin+span && q.stop > begin));
      if (same) {
        let id = 1;
        while (same.clips.some(x => x.name === "part"+id)) id++;
        names.push(same.name);
        adds.push([same.end,["  clip part"+id+" {",...clip,"  at bar "+at+" use part"+id]]);
        return;
      }
      let name = track.name;
      for (let n = 2; used.has(name); n++) name = track.name+"_"+n;
      used.add(name);
      names.push(name);
      const body = from.lines.slice(track.row+1,track.end), inside = body.findIndex(s => /\{\s*$/.test(s));
      const head = (inside < 0 ? body : body.slice(0,inside)).filter(s => sound.test(s) || /^\s*\/\/ @track-meta /.test(s))
        .map(s => s.replace(/^(\s*mix\s+\S+\s+\S+)\s+\S+\s+\S+/,"$1 0 0"));
      blocks.push("track "+name+" {",...head,"  clip part1 {",...clip,"  at bar "+at+" use part1","}");
    });
    if (!names.length) throw Error("コピーした小節に、鳴っている音符がありません");
    lines.splice(Math.max(...to.tracks.map(t => t.end))+1,0,...blocks);
    for (const [row,block] of adds.sort((x,y) => y[0]-x[0])) lines.splice(row,0,...block);
    return {source:lines.join("\n"),names,first:at,last:at+Math.ceil(span/to.bar)};
  }
  const paste = () => put(held);
  // 参考の欄で選んだ小節を、同じ入れ方で今の位置へ入れる。
  const insert = (source,first,last) => put({source,first,last});
  function put(copied) {
    const at = Math.floor(model.grid.number(tick));
    let done;
    if (!repeatSelection.commit(() => done = add(src,copied,at),"carry")) return;
    const i = model.tracks.findIndex(t => t.name === done.names[0]), begin = model.grid.at(at);
    select(i,model.tracks[i].places.findIndex(q => q.start === begin),true);
    seek(begin,false);
    if (playing) start(null,true);
    const labels = done.names.map(name => trackLabel(model.tracks.find(t => t.name === name)));
    const span = (from,count) => (count > 1 ? from+"〜"+(from+count-1) : from)+"小節";
    msg(span(copied.first,copied.last-copied.first)+"を"+span(at,done.last-at)+"目へ入れました　"+(labels.length > 3 ? labels.length+"パート" : labels.join("・")));
  }
  return {copy,ready,add,paste,insert,firstTempo,meterAt};
})();

// General MIDI, zero-based.
const midiImport = (() => {
  const programs = voices.slice(13, 141);

  function decode(bytes) {
    for (const encoding of ["utf-8", "shift_jis"]) {
      try { return new TextDecoder(encoding, {fatal:true}).decode(Uint8Array.from(bytes)).trim(); }
      catch {}
    }
    return "";
  }

  // チャンネルの音量、左右、音程が変わる所を、時刻順に並べる。
  function states(controls, ch, volume = 100) {
    let now = {tick:0, volume, expression:127, pan:64, bend:8192, range:2, fine:0, rpn:""};
    const list = [now];
    for (const [tick,,kind,param,value] of controls.filter(e => e[1] === ch).sort((a,b) => a[0]-b[0])) {
      const next = {...now, tick};
      if (kind === 1) next.bend = value;
      else if (kind !== 0) continue;
      else if (param === 7) next.volume = value;
      else if (param === 11) next.expression = value;
      else if (param === 10) next.pan = value;
      else if (param === 101) next.rpn = value+"/"+(next.rpn.split("/")[1] ?? 127);
      else if (param === 100) next.rpn = (next.rpn.split("/")[0] || 127)+"/"+value;
      else if (param === 98 || param === 99) next.rpn = "";
      else if (param === 6 && now.rpn === "0/0") next.range = value;
      else if (param === 38 && now.rpn === "0/0") next.fine = Math.min(99,value);
      else if (param === 121) Object.assign(next,{expression:127, bend:8192, rpn:""});
      else continue;
      if (now.tick === tick) list.pop();
      list.push(now = next);
    }
    for (const s of list) {
      s.level = s.volume*s.expression/127;
      s.cents = (s.bend-8192)/8192*(s.range*100+s.fine);
    }
    return list;
  }
  // そのチャンネルで一番多くの音が鳴る大きさと左右。ミックスの値にし、途中の変化はここからの差にする。
  function usual(controls, ch, notes) {
    const list = states(controls,ch), counts = [new Map(),new Map()];
    let i = 0;
    for (const n of notes.slice().sort((a,b) => a.start-b.start)) {
      while (i+1 < list.length && list[i+1].tick <= n.start) i++;
      const level = Math.round(list[i].level);
      if (level) counts[0].set(level,(counts[0].get(level) ?? 0)+1);
      counts[1].set(list[i].pan,(counts[1].get(list[i].pan) ?? 0)+1);
    }
    const most = map => [...map].reduce((a,b) => b[1] > a[1] ? b : a,[0,0])[0];
    return {level:most(counts[0]) || 100, pan:counts[1].size ? most(counts[1]) : 64};
  }

  function build(data) {
    const {beats, denominator, meters, controls} = data;
    const grid = meterGrid(beats, denominator, meters);
    let end = data.end;
    for (const notes of data.tracks)
      for (const n of notes) end = Math.max(end, n.start + n.len);
    const bars = grid.position(end - 1).bar;
    const span = grid.at(bars + 1);
    // Clip bars use the opening meter. span carries the exact arrangement boundary.
    const localBars = Math.ceil(span / (3840 * beats / denominator));
    const lines = ["tempo " + data.bpm, "meter " + beats + "/" + denominator,
      "midi_original " + data.original, "midi_controls", "midi_mix",
      ...controls.map(([t,ch,k,p,v]) => ["midi_event",t,ch+1,k,p,v].join(" ")),
      ...meters.map(([t,n,d]) => "meter_at " + t + " " + n + "/" + d),
      ...data.tempos.map(t => "tempo_at " + t.tick + " " + t.us)];
    const {parts, changed} = partNames(data);
    for (const [ch,{level,pan}] of new Map(parts.map(p => [p.ch,p.info])))
      lines.push(["midi_level",ch+1,level,pan].join(" "));
    const notices = [...data.notices];
    parts.forEach(({name,display,voice,ch,info},i) => {
      const notes = data.tracks[i];
      const meta = display ? "  // @track-meta " + JSON.stringify({display_name:display}) + "\n" : "";
      lines.push(trackText(name, voice)
        .replace("mix 80 0", "midi_channel " + (ch+1) + "\n  mix " + Math.round(info.level*100/127) + " " + Math.round((info.pan-64)*100/(info.pan < 64 ? 64 : 63)))
        .replace("bars 4", "bars " + localBars + "\n    span " + span + "\n" +
          notes.map(n => "    " + noteText(n)).join("\n"))
        .replace("  instrument ", () => meta + "  instrument "));
    });
    if (changed || data.changed) notices.push("途中で楽器が替わるパートは最初の音の楽器で鳴らします");
    return {source:lines.join("\n"), message:[parts.length + "パート、" + bars + "小節を読み込みました", ...notices].join("。")};
  }

  function partNames(data) {
    const channels = Array.from({length:16}, () => ({changes:[]}));
    for (const [tick,ch,kind,,value] of data.controls)
      if (kind === 4) channels[ch].changes.push([tick,value]);
    for (const ch of new Set(data.channels))
      Object.assign(channels[ch],usual(data.controls,ch,data.tracks.filter((_,i) => data.channels[i] === ch).flat()));
    for (const info of channels) info.changes.sort((a,b) => a[0]-b[0]);
    const used = new Set();
    let changed = false;
    const parts = data.tracks.map((notes,i) => {
      const ch = data.channels[i], info = channels[ch];
      const first = notes.reduce((t,n) => Math.min(t,n.start), Infinity);
      const program = data.firstPrograms[i] ?? info.changes.findLast(([t]) => t <= first)?.[1] ?? 0;
      if (info.changes.some(([t,v]) => t > first && v !== program)) changed = true;
      const index = gmVoice(program, ch);
      const voice = ch === 9 ? voices[index] : programs[program];
      const raw = decode(data.names[i]);
      const base = raw.replace(/[^\wぁ-龥ー-]+/gu,"_").replace(/^_+|_+$/g,"") || voice.replaceAll(" ", "_");
      const suffix = data.split[i] ? "_ch" + (ch + 1) : "";
      let name;
      for (let id = 1; ; id++) {
        const tail = suffix + (id === 1 ? "" : "_" + id);
        name = base.slice(0,64-tail.length) + tail;
        if (!used.has(name)) break;
      }
      used.add(name);
      const display = !raw ? voiceLabel(index) + name.slice(base.length) : raw !== base && raw.length <= 64
        ? raw + name.slice(base.length) : "";
      return {name,display,voice,ch,info,raw};
    });
    return {parts, changed};
  }
  return {build, decode, programs, partNames, states};
})();

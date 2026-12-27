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
    const notices = [...data.notices];
    parts.forEach(({name,display,voice,ch,info},i) => {
      const notes = data.tracks[i];
      const meta = display ? "  // @track-meta " + JSON.stringify({display_name:display}) + "\n" : "";
      lines.push(trackText(name, voice)
        .replace("mix 80 0", "midi_channel " + (ch+1) + "\n  mix " + (info.volume ?? 80) + " " + (info.pan ?? 0))
        .replace("bars 4", "bars " + localBars + "\n    span " + span + "\n" +
          notes.map(n => "    " + noteText(n)).join("\n"))
        .replace("  instrument ", () => meta + "  instrument "));
    });
    if (changed || data.changed) notices.push("途中で楽器が替わるパートは最初の音の楽器で鳴らします");
    return {source:lines.join("\n"), message:[parts.length + "つのパート、" + bars + "小節を読み込みました", ...notices].join("。")};
  }

  function partNames(data) {
    const channels = Array.from({length:16}, () => ({changes:[]}));
    for (const [tick,ch,kind,param,value] of data.controls) {
      const info = channels[ch];
      if (kind === 4) info.changes.push([tick,value]);
      if (tick === 0 && kind === 0) {
        if (param === 7) info.volume = Math.round(value * 100 / 127);
        if (param === 10) info.pan = Math.round((value - 64) * 100 / (value < 64 ? 64 : 63));
      }
    }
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
  return {build, decode, programs, partNames};
})();

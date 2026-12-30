const soundPreview = (() => {
  let active, queued, running = 0, lastSample;
  // Leave room for a new choice to overtake a cancelled, non-interruptible load.
  function enqueue(job) {
    if (running >= 2) {
      queued = job;
      return;
    }
    running++;
    job().finally(() => {
      running--;
      const next = queued;
      queued = null;
      if (next) enqueue(next);
    });
  }
  const failed = "この音を鳴らせませんでした。別の音を選んでください";

  function replaceSound(song, track, rows) {
    const lines = song.lines.slice();
    if (rows.length === 1 && !track.vst && !track.zones?.length && track.instrument != null &&
        /^instrument "[^"\r\n]+"$/.test(rows[0])) {
      patch(lines, track.instrument, rows[0]);
      return lines.join("\n");
    }
    const remove = row => { if (row != null) patch(lines, row, ""); };
    remove(track.instrument);
    remove(track.vst?.row);
    for (const zone of track.zones ?? []) remove(zone.row);
    for (const region of track.regions ?? [])
      if (region.id === track.vst?.freeze) remove(region.row);
    for (const route of track.returns ?? []) {
      if (!route.frozen) continue;
      patch(lines, route.row, "vst_return " + route.bus + " " + route.name);
      for (const region of song.tracks[route.track].regions ?? [])
        if (region.id === route.frozen) remove(region.row);
    }
    if (!Array.isArray(rows) || !rows.length || rows.some(row => /[\r\n]/.test(row)))
      throw Error("音色の設定を確認してください");
    lines.splice(track.end, 0, ...rows.map(row => "  " + row.trim()));
    return lines.join("\n");
  }
  function assignment(item) {
    const rows = ['instrument "' + voices[item.voice] + '"', ...(item.zones ?? []).map(zoneText)];
    if (item.vst) rows.push("vst " + encodeURIComponent(item.vst.plugin) + " " + item.vst.state + " -");
    return rows;
  }
  function solo(plan, index, from, to) {
    return { ...plan, original: "", regions: [], outputFx: {},
      notes: plan.notes.filter(n => n.track === index && n.start >= from && n.start < to),
      zones: plan.zones.filter(z => z.track === index),
      channels: plan.channels.filter(c => c.track === index),
      inserts: plan.inserts.map((list,i) => i === index ? list : []),
      instruments: plan.instruments.map((v,i) => i === index && v
        ? { ...v, receives: [], returns: [] } : null),
    };
  }
  function begin({track = tr, clip = p, onStatus, write, silent}) {
    if (typeof ChordPanel !== "undefined") ChordPanel.cancel();
    if (typeof FeelPanel !== "undefined") FeelPanel.end(false);
    active?.cancel();
    const song = model, text = src;
    let ticket = generation, live = playing;
    const index = typeof track === "number" ? track : song.tracks.indexOf(track);
    const target = song.tracks[index];
    const place = typeof clip === "number" ? target?.places[clip] : clip === p?.clip ? p : clip;
    const [from,stop] = place && typeof SongTools !== "undefined" ? SongTools.hearing(place) : [place?.start ?? 0,place?.stop ?? 0];
    const to = Math.min(stop, song.grid.at(song.grid.number(from) + 8));
    const sample = !song.plan.notes.some(n => n.track === index && n.start >= from && n.start < to);
    let pending, current, node, ready = false, saving = false;
    const notify = (key, status) => (session.onStatus ?? api.onStatus)?.(key, status);
    const valid = () => active === session && model === song && src === text &&
      generation === ticket && live === playing && ti === index && p === place &&
      !alternate && !listeningRange && (!audition || silent) && original === null && !showA;
    function release(item) {
      if (item) Promise.resolve().then(() => item.dispose()).catch(() => {});
    }
    function cancel() {
      if (active !== session) return;
      active = null;
      clearInterval(watch);
      pending?.abort();
      node?.stop();
      if (live) liveEffects.audition(null);
      if (!saving) release(current?.item);
      if (!saving && ready) notify(current.key, "cancelled");
    }
    function follow() {
      if (!valid() || hardware) cancel();
    }
    function toSong() {
      if (live || !valid() || !ready || saving) return null;
      return () => {
        node?.stop();
        node = null;
        live = true;
        ticket = generation;
        const {key,item} = current;
        current = null;
        select(key,item);
      };
    }
    // 曲の中で試した音は、曲を止めても選んだまま残す。聴き終えてから決められる。
    function pause() {
      if (!live || !valid() || !ready || saving) return null;
      return () => {
        node?.stop();
        node = null;
        live = false;
        ticket = generation;
        liveEffects.audition(null);
      };
    }
    function select(key, reuse) {
      const result = (status, reason = "") => ({key, status, reason});
      if (active !== session || saving) return Promise.resolve(result("stale"));
      lastSample?.stop();
      lastSample = null;
      pending?.abort();
      ready = false;
      const reason = hardware ? "直接出力中は音を替えられません。通常の再生でお試しください"
        : alternate || listeningRange || original !== null || showA
          ? "聴き比べを終えてから音を選んでください"
        : "";
      // 曲の再生と同じで、試す音を鳴らす時は参考曲をその位置で止める。
      if (!reason && !silent && audition) $("waveform")?.pauseReference?.();
      if (reason) {
        notify(key, "failed");
        return Promise.resolve(result("failed", reason));
      }
      if (!valid()) return Promise.resolve(result("stale"));
      return new Promise(resolve => {
        const token = {cancelled:false, abort() {
          token.cancelled = true;
          clearTimeout(timer);
          release(reuse);
          reuse = null;
          if (token.switching) liveEffects.audition(current?.plan, current?.input);
          resolve(result("stale"));
        }};
        pending = token;
        const stale = () => token.cancelled || !valid() || hardware;
        // Coalesce key repeats before asking the catalog to start any work.
        const timer = setTimeout(() => enqueue(async () => {
          let item = reuse;
          reuse = null;
          try {
            if (stale()) return resolve(result("stale"));
            item ??= await soundCatalog.prepare(key, token);
            if (stale()) return resolve(result("stale"));
            if ((item.vst || item.zones?.length) && ["all","source",String(index)].includes(safeMode))
              throw Error("復旧モードでは内蔵音源を選んでください");
            const plan = liveEffects.plan(parse(replaceSound(song, target, assignment(item))).plan);
            const example = sample;
            const part = live && !example ? plan : solo(plan,index,from,to);
            if (example) part.notes = [{track:index, start:0, len:480, pitch:drumVoice(item.voice) ? 38 : 60,
              vel:96, voice:item.voice, gain:1, pan:0, detune:0}];
            let input = safeAudioPlan(part);
            if (item.vst && !silent) {
              input = await renderVoices(input, null, index, item.vst);
              if (stale()) return resolve(result("stale"));
            }
            if (!silent && live && (!example || target.performance?.length)) {
              if (example) {
                const wav = await request("audio/0/720", input);
                if (stale()) return resolve(result("stale"));
                const buffer = await ctx.decodeAudioData(wav);
                if (stale()) return resolve(result("stale"));
                node?.stop();
                node = ctx.createBufferSource();
                node.buffer = buffer;
                node.connect(outputNode());
                node.start();
                input = safeAudioPlan(plan);
                if (item.vst) input = await renderVoices(input, null, index, item.vst);
                if (stale()) return resolve(result("stale"));
              }
              input = await prepareInstruments(input);
              if (stale()) return resolve(result("stale"));
              token.switching = true;
              const ok = await new Promise(done => liveEffects.audition(plan, input, done));
              token.switching = false;
              if (stale()) return resolve(result("stale"));
              if (!ok) {
                liveEffects.audition(current?.plan, current?.input);
                throw Error(failed);
              }
            } else if (!silent) {
              const wav = await request(example ? "audio/0/720" : "audio/" + from + "/" + to, input);
              if (stale()) return resolve(result("stale"));
              const buffer = await ctx.decodeAudioData(wav);
              if (stale()) return resolve(result("stale"));
              const next = ctx.createBufferSource();
              next.buffer = buffer;
              next.loop = !example;
              next.connect(outputNode());
              node?.stop();
              next.start();
              node = next;
            }
            release(current?.item);
            current = {key,item,plan,input};
            item = null;
            ready = true;
            notify(key, "playing");
            resolve(result("playing"));
          } catch (error) {
            if (stale()) return resolve(result("stale"));
            node?.stop();
            node = null;
            if (live) liveEffects.audition(null);
            release(current?.item);
            current = null;
            notify(key, "failed");
            const reason = error?.message;
            resolve(result("failed", reason && (!item || reason.includes("復旧モード")) ? reason : failed));
          } finally {
            release(item);
            if (pending === token) pending = null;
          }
        }), 80);
        notify(key, "loading");
        try { unlock(); } catch (e) {
          clearTimeout(timer);
          notify(key, "failed");
          resolve(result("failed", failed));
        }
      });
    }
    async function commit() {
      if (!valid() || !ready || saving || hardware) return false;
      saving = true;
      try {
        const rows = await current.item.commit();
        if (!valid() || hardware) return false;
        const next = replaceSound(song, target, rows);
        parse(next);
        // draw() calls follow synchronously inside update.
        active = null;
        clearInterval(watch);
        if (sample && node) {
          lastSample = node;
          node.onended = () => { if (lastSample === node) lastSample = null; };
        } else node?.stop();
        if (!(write ? write(next) : update(next, true, true))) {
          if (live) liveEffects.audition(null);
          return false;
        }
        if (current.item.vst) enableInstrument(current.item.vst);
        if (live) liveEffects.adopt(song.plan);
        current = null;
        return true;
      } finally {
        saving = false;
        if (active !== session) release(current?.item);
      }
    }
    const session = active = {select: key => select(key), cancel, commit, follow, toSong, pause, onStatus, failed() {
      if (ready) notify(current.key, "failed");
      cancel();
    }};
    // Reference playback can start without a transport stop or redraw.
    const watch = setInterval(follow, 50);
    return session;
  }
  function assignBuiltin(lines, track, voice) {
    const text = replaceSound({lines, tracks:model.tracks}, track, assignment({voice}));
    lines.splice(0, lines.length, ...text.split("\n"));
  }
  async function loopClip(input, from, to, valid, elapsed) {
    const wav = await request("audio/" + from + "/" + to, input);
    if (!valid()) return;
    const buffer = await ctx.decodeAudioData(wav);
    if (!valid()) return;
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.loop = true;
    node.connect(outputNode());
    node.start(0, elapsed() % buffer.duration);
    return node;
  }
  function cancelPreview() {
    if (typeof ChordPanel !== "undefined") ChordPanel.cancel();
    active?.cancel();
    lastSample?.stop();
    lastSample = null;
  }
  const api = {begin, assignBuiltin, loopClip, toSong: () => active?.toSong(), pause: () => active?.pause?.(), cancel: cancelPreview, follow: () => active?.follow(),
    failed: () => active?.failed()};
  return api;
})();

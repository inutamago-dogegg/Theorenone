const outputFormats = ["wav", "flac", "mp3", "ogg", "aiff", "aac", "m4a"];
let lastBounce = null;
async function checkExportTools(formats, master, rate) {
  const needed = master ? ["mp3"] : formats.filter(f => f !== "wav");
  if (!needed.length) return;
  const response = await fetch("/encode/check", {
    method: "POST", body: needed.join(",") === "mp3" && rate && /^Win/i.test(navigator.platform)
      ? "mp3@" + rate : needed.join(","),
  }).catch(() => { throw Error("書き出しの準備を確認できません。もう一度お試しください。"); });
  if (!response.ok) throw Error(await response.text());
}
function exportAudio(song, options, screen) {
  if (lastBounce?.state === "running") throw Error("書き出し中です");
  const {
    rate = 44100,
    stem: id = -1,
    formats = ["wav"],
    dry = false,
    tail = false,
    from: a = 0,
  } = options;
  if (![44100, 48000, 88200, 96000].includes(rate))
    throw Error("サンプルレートを確認してください");
  if (rate > 48000 && formats?.includes?.("mp3"))
    throw Error("MP3 は48 kHz以下を指定してください");
  const tm = timeline(song.plan);
  const full = Math.floor(tm.seconds(song.plan.end) * rate + 1e-6);
  const b = options.to ?? full;
  if (
    !Number.isInteger(a) ||
    !Number.isInteger(b) ||
    a < 0 ||
    b <= a ||
    b > full
  )
    throw Error("サンプル範囲を確認してください");
  if (
    !Number.isInteger(id) ||
    id >= song.tracks.length ||
    (id < -2 &&
      !song.tracks.some(
        (t) =>
          t.route?.bus === -2 - id || t.aux?.some((s) => s.bus === -2 - id),
      ))
  )
    throw Error("トラックまたはバスを確認してください");
  if (
    !Array.isArray(formats) ||
    !formats.length ||
    formats.length > outputFormats.length ||
    !formats.every((x) => outputFormats.includes(x))
  )
    throw Error("出力形式を確認してください");
  const job = {
    id: crypto.randomUUID(),
    state: "running",
    files: [],
    completed: 0,
  };

  const game = options.game === true;
  if (
    game &&
    (dry || id !== -1 || formats.length !== 1 || formats[0] !== "wav")
  )
    throw Error("ゲーム用ZIPには通常のWAVを選んでください");
  const stems = id === -2 || game ? song.tracks.map((_, i) => i) : [id];
  if (game) stems.unshift(-1);
  const master = game && options.master === true;
  if (master && rate > 48000)
    throw Error("確認用 MP3 は 48 kHz 以下で出力してください");
  const intro = game && options.intro === true && a > 0;
  if (
    game &&
    (master ? 44 + full * 4 : 0) +
      stems.length * (44 + 4 * (b - a) + (intro ? 44 + 4 * a : 0)) >
      400000000
  )
    throw Error("ゲーム用ZIPが400 MBを超えます。区間を短くしてください");
  const unique = [...new Set(formats)];
  const title = $("title").value || "Untitled";
  job.total = stems.length * unique.length * (intro ? 2 : 1);
  if (master) job.total += 2;
  lastBounce = job;
  // 画面から書き出すファイルには、画面に出ている名前と小節を付ける。全体なら曲名だけ。
  const whole = a === 0 && b === full, at = f => Math.floor(tm.seconds(f)*rate+1e-6);
  function span() {
    const first = Math.round(song.grid.number(tm.tick(a/rate))), last = Math.round(song.grid.number(tm.tick(b/rate)));
    if (at(song.grid.at(first)) !== a || b !== full && at(song.grid.at(last)) !== b) return "-"+a+"-"+b;
    const end = b === full ? Math.ceil(song.grid.number(song.plan.end)) : last;
    return "-"+(end-first > 1 ? first+"〜"+(end-1) : first)+"小節";
  }
  function label(i) {
    const names = song.tracks.slice(0,i+1).map(t => trackLabel(t).replace(/[\\/:*?"<>|\u0000-\u001f]/g,"_"));
    const same = names.filter(name => name === names[i]).length;
    return names[i]+(same > 1 ? "_"+same : "");
  }
  const finishProgress = screen && exportProgress(job);
  async function render() {
    if (master || unique.some(f => f !== "wav")) {
      await checkExportTools(unique, master, rate);
      if (job.cancelled) return;
    }
    const zip = {};
    let used = 0;
    const intros = [],
      seams = [];
    const adaptive = tail && (screen || game || b !== full);
    let plan = { ...song.plan };
    if (adaptive && b !== full)
      plan = await FinishTools.cut(plan, tm, b, rate);
    if (adaptive) plan = extendExport(plan, tm);
    const limit = adaptive ? Math.min(b + 10 * rate, Math.floor(tm.seconds(plan.end) * rate + 1e-6))
      : b + (tail ? 2 * rate : 0);
    if (tail && !adaptive) plan.end = Math.ceil(tm.tick(limit / rate)) + 1;
    let longest = 0, capped = false;
    // Resolve sidechain sends before stem isolation removes the source tracks.
    if (
      !dry &&
      [...plan.inserts.flat(), ...Object.values(plan.outputFx).flat()].some(
        (v) => v.io?.input && !v.bypass,
      )
    ) {
      const routes = await prepareKeys(await renderVoices(safeAudioPlan(plan)));
      plan = { ...plan, inserts: routes.inserts, outputFx: routes.outputFx };
    }
    for (const i of stems) {
      let pick = (n) =>
        i === -1 ||
        n.track === i ||
        (i < -2 &&
          (song.tracks[n.track].route?.bus === -2 - i ||
            song.tracks[n.track].aux?.some((s) => s.bus === -2 - i)));
      // Keep external sidechain keys audible to detectors only.
      const keys = new Set(
        plan.channels
          .filter(pick)
          .map((c) => c.sidechain)
          .filter((x) => x != null),
      );
      if (dry) keys.clear();
      const needed = (n) => pick(n) || keys.has(n.track);
      let channels = plan.channels.map((c) =>
        i === -1 ? c : auxChannel(c, i < -2 ? -2 - i : 0),
      );
      for (let track of keys)
        if (!pick({ track })) {
          channels = channels.filter((c) => c.track !== track);
          channels.push({
            track,
            lowpass: 22000,
            drive: 0,
            send: 0,
            delay: 0,
            mono: false,
            invert: false,
            bus_gain: 0,
            automation: [],
          });
        }
      if (job.cancelled) return;
      let stop = limit;
      // Keep the project origin for phase alignment, and a guard interval for resampling.
      const renderEnd =
        master && i === -1
          ? plan.end
          : Math.min(plan.end, Math.ceil(tm.tick(stop / rate + 0.05)) + 1);
      let wav = await request("audio/0/" + renderEnd, {
        ...plan,
        channels: dry ? [] : channels,
        outputFx:
          dry || i >= 0
            ? {}
            : i === -1
              ? plan.outputFx
              : { [-2 - i]: plan.outputFx?.[-2 - i] ?? [] },
        inserts: dry ? [] : plan.inserts,
        notes: plan.notes.filter(needed),
        zones: (plan.zones ?? []).filter(needed),
        regions: plan.regions.filter(needed),
      });

      let rendered;
      if (master && i === -1) {
        const masterWav = adaptive ? await request("audio/0/" + song.plan.end, song.plan) : wav;
        const fullWav = await outputRange(masterWav, 0, full, rate);
        zip["master.wav"] = new Uint8Array(fullWav);
        job.completed++;
        const preview = await fetch("/encode/mp3", {
          method: "POST",
          body: fullWav,
        });
        if (!preview.ok) throw Error(await preview.text());
        zip["preview.mp3"] = new Uint8Array(await preview.arrayBuffer());
        used += zip["master.wav"].length + zip["preview.mp3"].length;
        job.completed++;
        if (!adaptive)
          rendered = await outputRange(fullWav, intro ? 0 : a, stop, rate, true);
      }
      if (adaptive) {
        const start = intro ? 0 : a;
        rendered = await renderExportTail(wav, start, b, stop, rate);
        stop = start + (rendered.byteLength - 44) / 4;
        capped ||= stop === limit;
      } else if (!rendered) rendered = await outputRange(wav, intro ? 0 : a, stop, rate);
      if (options.loud === true && i === -1 && !game) rendered = matchLoudness(rendered, rate);
      else if (options.asIs !== true && i === -1 && !game && !dry) {
        const eased = easePeaks(rendered);
        rendered = eased.wav;
        job.lowered = eased.lowered;
      }
      longest = Math.max(longest, stop - a);
      if (job.cancelled) return;
      const pcm = intro
        ? await outputRange(rendered, a, stop, rate, true)
        : rendered;
      if (options.monitor === true) {
        await monitorBounce(job, pcm);
        if (job.cancelled) return;
      }
      if (game) {
        const data = new Int16Array(pcm, 44);
        seams.push(
          [0, 1].map(
            (i) => Math.abs(data[i] - data[(b - a - 1) * 2 + i]) / 32768,
          ),
        );
        if (intro) {
          const name =
            i === -1 ? "intro-mix.wav" : "intro-layer-" + (i + 1) + ".wav";
          zip[name] = new Uint8Array(
            await outputRange(rendered, 0, a, rate, true),
          );
          used += zip[name].length;
          intros.push(name);
          job.completed++;
        }
      }
      for (const format of unique) {
        if (job.cancelled) return;
        let cut = pcm;
        if (format !== "wav") {
          let response = await fetch("/encode/" + format, {
            method: "POST",
            body: pcm,
          });
          if (!response.ok) throw Error(await response.text());
          cut = await response.arrayBuffer();
        }
        const name = screen && !game ? (i === -1 ? "mix" : i < -2 ? "bus" + (-2 - i) : label(i)) + (whole ? "" : span()) + "." + format :
          (game && i >= 0 ? "layer-" + (i + 1) + "-" : "") +
          (i === -1 ? "mix" : i < -2 ? "bus" + (-2 - i) : song.tracks[i].name) +
          "-" +
          a +
          "-" +
          (game && adaptive ? b : stop) +
          "." +
          format;
        used += cut.byteLength;
        if (used > 400000000)
          throw Error(
            "合計が400 MBを超えます。区間を短くするか、形式の数を減らしてください",
          );
        zip[name] = new Uint8Array(cut);
        job.files.push(name);
        job.completed++;
      }
    }
    if (job.cancelled) return;
    if (game) {
      if (adaptive) {
        // Align layer ends without moving the musical loop boundary.
        for (const file of job.files) {
          const data = zip[file];
          if (data.length === 44 + 4 * longest) continue;
          used += 44 + 4 * longest - data.length;
          if (used > 400000000) throw Error("ゲーム用ZIPが400 MBを超えます。区間を短くしてください");
          const padded = new Uint8Array(wavBytes(longest, rate));
          padded.set(data.subarray(44), 44);
          zip[file] = padded;
        }
      }
      const midi = await request("midi", midiPlan(song));
      if (job.cancelled) return;
      zip["full-song.mid"] = new Uint8Array(midi);
      const frame = (t) => Math.floor(tm.seconds(t) * rate + 1e-6);
      zip["loop.json"] = fflate.strToU8(
        JSON.stringify(
          {
            sampleRate: rate,
            bpm: plan.bpm,
            beat: "1/4",
            meter: plan.beats + "/" + plan.denominator,
            master: master ? "master.wav" : null,
            preview: master ? "preview.mp3" : null,
            tempoOrigin: "full-song",
            endExclusive: true,
            start: 0,
            end: b - a,
            sourceStart: a,
            sourceEnd: b,
            ...(adaptive ? { tailFrames: longest - (b - a) } : {}),
            mix: job.files[0],
            seamDelta: seams[0],
            intro: intro
              ? {
                  start: 0,
                  end: a,
                  mix: intros[0],
                  layers: intros.slice(1),
                  markers: song.arrangement.markers
                    .map((m) => ({ name: m.name, frame: frame(m.tick) }))
                    .filter((m) => m.frame < a),
                }
              : null,
            layers: song.tracks.map((t, i) => ({
              track: trackLabel(t),
              midiChannel: plan.midi_channels[i] + 1,
              seamDelta: seams[i + 1],
              file: job.files[i + 1],
            })),
            markers: song.arrangement.markers
              .map((m) => ({ name: m.name, frame: frame(m.tick) - a }))
              .filter((m) => m.frame >= 0 && m.frame <= b - a),
            midi: "full-song.mid",
            midiScope: "full-song",
            ppq: 960,
            tempos: plan.tempos,
            meters: plan.meters,
          },
          null,
          2,
        ),
      );
      if (used + midi.byteLength + zip["loop.json"].length > 400000000)
        throw Error("400 MBを超えます。範囲を減らしてください");
      if (master) job.files.push("master.wav", "preview.mp3");
      job.files.push(...intros, "full-song.mid", "loop.json");
    }
    const suffix = screen === "wav" ? ".wav" : job.total === 1 ? ("-" + job.files[0]).replace(screen && id === -1 ? /^-mix/ : /^$/,"") : "-stems.zip";
    if (job.total === 1) download(zip[job.files[0]], suffix, title);
    else
      download(
        fflate.zipSync(zip, { level: 0 }),
        game ? "-game.zip" : "-stems.zip",
        title,
      );
    job.state = "done";
    if (adaptive && capped) {
      job.tailLimited = true;
      notice("書き出しました。余韻を上限の" + ((limit - b) / rate).toFixed(2) + "秒で切りました");
      return;
    }
    if (screen) return exportDone(title, suffix, longest, rate, stems.length > 1, job.lowered);
    notice(
      limit -
        a +
        " サンプル × " +
        job.completed +
        " 件をダウンロードに送りました",
    );
  }
  render()
    .catch((e) => {
      job.state = "failed";
      job.error = e.message;
      notice(e.message);
    })
    .finally(() => {
      finishProgress?.();
      if (job.cancelled) {
        job.state = "cancelled";
        notice("書き出しを中止しました");
      }
    });
  return { ...job };
}

async function outputRange(wav, start, stop, rate, converted = false) {
  const bytes = wavBytes(stop - start, rate);
  if (converted || rate === 44100) {
    new Uint8Array(bytes, 44).set(
      new Uint8Array(wav, 44 + start * 4, (stop - start) * 4),
    );
  } else {
    // Convert from the project origin so independently rendered layers share sample phase.
    const ctx = new OfflineAudioContext(2, 1, rate);
    const audio = await ctx.decodeAudioData(wav);
    const out = new Int16Array(bytes, 44);
    for (let channel = 0; channel < 2; channel++) {
      const data = audio.getChannelData(channel);
      for (let i = start; i < Math.min(stop, data.length); i++)
        out[2 * (i - start) + channel] = clamp(
          Math.round(data[i] * 32768),
          -32768,
          32767,
        );
    }
  }
  return bytes;
}

async function monitorBounce(job, pcm) {
  const context = ctx;
  if (!context) throw Error("再生機器を開いてください");
  const buffer = await context.decodeAudioData(pcm.slice(0));
  if (job.cancelled) return;
  if (context.state !== "running") throw Error("再生機器を確認してください");
  const node = context.createBufferSource();
  node.buffer = buffer;
  node.connect(outputNode());
  await new Promise((resolve, reject) => {
    let timer;
    function finish(error) {
      clearInterval(timer);
      node.onended = null;
      node.disconnect();
      if (error) reject(error);
      else resolve();
    }
    node.onended = () => finish();
    const at = context.currentTime;
    node.start(at);
    timer = setInterval(() => {
      if (context !== ctx || context.state !== "running" || job.cancelled) {
        node.stop();
        finish(job.cancelled ? null : Error("再生機器が変わりました。出力先を確認し、もう一度試聴してください"));
      } else {
        job.monitoredSeconds = Math.min(
          buffer.duration,
          context.currentTime - at,
        );
        notice(
          "書き出し試聴 " +
            job.monitoredSeconds.toFixed(1) +
            " / " +
            buffer.duration.toFixed(1) +
            " 秒",
        );
      }
    }, 150);
  });
}

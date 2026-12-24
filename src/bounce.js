const outputFormats = ["wav", "flac", "mp3", "ogg", "aiff", "aac", "m4a"];
let lastBounce = null;
function exportAudio(song, options) {
  if (lastBounce?.state === "running") throw Error("書き出し中です");
  const {
    stem: id = -1,
    formats = ["wav"],
    dry = false,
    tail = false,
    from: a = 0,
  } = options;
  const tm = timeline(song.plan);
  const full = Math.floor(tm.seconds(song.plan.end) * 44100 + 1e-6);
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
    (id < -2 && !song.tracks.some((t) => t.route?.bus === -2 - id))
  )
    throw Error("トラックまたはバスを確認してください");
  if (
    !Array.isArray(formats) ||
    !formats.length ||
    formats.length > outputFormats.length ||
    !formats.every((x) => outputFormats.includes(x))
  )
    throw Error("出力形式を確認してください");
  if (tail && b !== full)
    throw Error("余韻を含める場合は終端を曲末に合わせてください");
  const job = {
    id: crypto.randomUUID(),
    state: "running",
    files: [],
    completed: 0,
  };
  lastBounce = job;
  const stems = id === -2 ? song.tracks.map((_, i) => i) : [id];
  const unique = [...new Set(formats)];
  const title = $("title").value || "Untitled";
  job.total = stems.length * unique.length;
  async function render() {
    const zip = {};
    let used = 0;
    const plan = { ...song.plan };
    const stop = b + (tail ? 88200 : 0);
    if (tail) plan.end = Math.ceil(tm.tick(stop / 44100)) + 1;
    for (const i of stems) {
      let pick = (n) =>
        i === -1 ||
        n.track === i ||
        (i < -2 && song.tracks[n.track].route?.bus === -2 - i);
      // Keep external sidechain keys audible to detectors only.
      const keys = new Set(
        plan.channels
          .filter(pick)
          .map((c) => c.sidechain)
          .filter((x) => x != null),
      );
      const needed = (n) => pick(n) || keys.has(n.track);
      let channels = plan.channels.slice();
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
      let wav = await request("wav", {
        ...plan,
        channels: dry ? [] : channels,
        notes: plan.notes.filter(needed),
        regions: plan.regions.filter(needed),
      });

      let pcm = wavBytes(stop - a);
      new Uint8Array(pcm, 44).set(
        new Uint8Array(wav, 44 + a * 4, (stop - a) * 4),
      );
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
        const name =
          (i === -1 ? "mix" : i < -2 ? "bus" + (-2 - i) : song.tracks[i].name) +
          "-" +
          a +
          "-" +
          stop +
          "." +
          format;
        used += cut.byteLength;
        if (used > 400000000)
          throw Error(
            "一括出力が400 MBを超えます。範囲か形式を減らしてください",
          );
        zip[name] = new Uint8Array(cut);
        job.files.push(name);
        job.completed++;
      }
    }
    if (job.cancelled) return;
    if (job.total === 1) download(zip[job.files[0]], "-" + job.files[0], title);
    else download(fflate.zipSync(zip, { level: 0 }), "-stems.zip", title);
    job.state = "done";
    notice(
      stop -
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
      if (job.cancelled) {
        job.state = "cancelled";
        notice("書き出しを中止しました");
      }
    });
  return { ...job };
}

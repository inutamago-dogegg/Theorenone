function songVolumeText(song, value) {
  const lines = song.lines.slice();
  const row = lines.findIndex(line => /^\s*song_volume\s/.test(line));
  if (row >= 0) lines.splice(row, 1);
  if (value !== 100) lines.splice(row < 0 ? 0 : row, 0, "song_volume " + value);
  return lines.join("\n");
}

function songVolumeOnly(before, after) {
  return before && before.plan.song_volume !== after.plan.song_volume &&
    songVolumeText(before, 100) === songVolumeText(after, 100);
}

function songPacket(packet) {
  const size = new DataView(packet).getUint32(0, true);
  const peaks = JSON.parse(new TextDecoder().decode(new Uint8Array(packet, 4, size)));
  return { peaks, offset: size + 4 };
}

function songRenderer(path, plan) {
  return async volume => {
    const packet = await request(path + "/levels", { ...plan, song_volume: volume });
    const { peaks, offset } = songPacket(packet);
    return { volume, peaks, buffer: await ctx.decodeAudioData(packet.slice(offset)) };
  };
}

let draggingVolume = null;
function setSongLevel(value) {
  for (const node of nodes) node.level(value);
}

// Keep the transport and the scheduled end intact while Rust renders a new level.
function songSource(audio, render, ticket) {
  let destination, source, fade, stopped = false, busy = false;
  let wanted = audio.volume;
  const node = {
    buffer: audio.buffer,
    connect(bus) { destination = bus; },
    start(at, skip = 0) {
      play(at, skip);
      node.level(draggingVolume ?? model.plan.song_volume ?? 100);
    },
    stop(at) {
      stopped = true;
      source.stop(at);
    },
    async level(value) {
      wanted = value;
      if (busy || stopped || ticket !== generation) return;
      busy = true;
      try {
        while (wanted !== audio.volume) {
          const next = await render(wanted);
          if (stopped || ticket !== generation) return;
          if (wanted === audio.volume) continue;
          const start = node.meterData.when;
          const at = Math.max(start, ctx.currentTime + 0.008);
          if (at - start + 0.01 >= next.buffer.duration) return;
          fade.gain.setValueAtTime(1, at);
          fade.gain.linearRampToValueAtTime(0, at + 0.008);
          source.onended = null;
          source.stop(at + 0.008);
          audio = next;
          play(at, at - start, true);
        }
      } catch (error) {
        if (!stopped && ticket === generation) msg(error.message);
      } finally {
        busy = false;
      }
    },
  };
  function play(at, skip, replace = false) {
    node.master = audio.peaks;
    source = ctx.createBufferSource();
    source.buffer = audio.buffer;
    fade = ctx.createGain();
    if (replace) {
      fade.gain.setValueAtTime(0, at);
      fade.gain.linearRampToValueAtTime(1, at + 0.008);
    }
    source.connect(fade).connect(destination);
    source.onended = () => {
      stopped = true;
      node.onended?.();
    };
    source.start(at, skip);
  }
  return node;
}

let peakSong, heldPeak = 0;
function mountSongVolume(rack) {
  if (draggingVolume !== null) {
    draggingVolume = null;
    setSongLevel(model.plan.song_volume ?? 100);
  }
  if (peakSong !== songIdentity) {
    peakSong = songIdentity;
    heldPeak = 0;
  }
  const panel = document.createElement("div");
  panel.id = "songVolume";
  panel.className = "strip";
  panel.style.cssText = "position:sticky;right:0;margin-left:auto;flex:none;z-index:1;border-left:2px solid var(--edge);padding:8px";
  panel.innerHTML = `<b>全体</b>
    <button type="button" title="最大値をリセット" style="display:block;width:140px;white-space:normal;margin:3px 0"></button>
    <div>左 <meter aria-label="全体 左" min="-60" max="6" value="-60" style="width:115px"></meter></div>
    <div>右 <meter aria-label="全体 右" min="-60" max="6" value="-60" style="width:115px"></meter></div>
    <label>音量 <output></output><br><input aria-label="全体の音量" type="range" min="0" max="150" style="width:135px"></label>`;
  rack.append(panel);
  const slider = panel.querySelector("input"), output = panel.querySelector("output");
  const initial = model.plan.song_volume ?? 100;
  slider.disabled = showA;
  slider.value = initial;
  output.value = initial + "%";
  paintFader(slider);
  let cancelled = false;
  slider.onpointerdown = () => { cancelled = false; };
  slider.oninput = () => {
    if (cancelled) slider.value = initial;
    output.value = slider.value + "%";
    draggingVolume = +slider.value;
    setSongLevel(draggingVolume);
  };
  slider.onchange = () => {
    draggingVolume = null;
    if (!cancelled && +slider.value !== initial)
      update(songVolumeText(model, +slider.value));
    cancelled = false;
  };
  function cancelDrag() {
    cancelled = true;
    slider.value = initial;
    output.value = initial + "%";
    paintFader(slider);
    draggingVolume = null;
    setSongLevel(initial);
  }
  slider.onpointercancel = cancelDrag;
  slider.onkeydown = e => {
    if (e.key !== "Escape") { cancelled = false; return; }
    e.stopPropagation();
    cancelDrag();
  };
  panel.querySelector("button").onclick = () => {
    heldPeak = 0;
    showSongPeak(panel);
  };
  showSongPeak(panel);
}

function showSongPeak(panel) {
  const button = panel.querySelector("button");
  const loud = heldPeak >= 1;
  button.style.background = loud ? "#ae2028" : "";
  button.style.color = loud ? "white" : "";
  button.textContent = (loud ? "音が大きすぎます " : "最大 ") +
    (heldPeak ? (20 * Math.log10(heldPeak)).toFixed(1) : "−∞") + " dB";
}

function drawSongPeak(node, frame) {
  const panel = $("songVolume");
  if (!panel) return;
  const row = node?.master.findLast(([at]) => at <= frame);
  const pair = row?.[2] ?? [0, 0];
  panel.querySelectorAll("meter").forEach((meter, i) => {
    meter.value = 20 * Math.log10(Math.max(0.001, pair[i]));
  });
  // A slow paint can span multiple blocks. Retain short peaks between paints.
  let peak = Math.max(...pair);
  if (node) {
    while (node.master[node.nextPeak ?? 0]?.[0] <= frame) {
      node.nextPeak ??= 0;
      peak = Math.max(peak, ...node.master[node.nextPeak++][2]);
    }
  }
  if (peak > heldPeak) {
    heldPeak = peak;
    showSongPeak(panel);
  }
}

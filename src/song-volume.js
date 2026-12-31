// 音量は曲の中では%で持ち、画面では作曲ソフトの定番のdBで読む。100%が0 dB。
function volumeDb(value) {
  return value > 0 ? (20 * Math.log10(value / 100)).toFixed(1).replace(/^-(?=0\.0$)/, "").replace("-", "−") : "−∞";
}
function volumePercent(text) {
  const db = text.trim().replace(/[−ー]/g, "-").replace(/\s*dB$/i, "");
  if (/^-(∞|inf)/i.test(db)) return 0;
  return db && Number.isFinite(+db) ? Math.round(100 * 10 ** (+db / 20)) : NaN;
}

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

let draggingVolume = null;

let peakSong, heldPeak = 0;
function mountSongVolume(rack) {
  if (draggingVolume !== null) {
    draggingVolume = null;
    liveEffects.changed();
  }
  const panel = document.createElement("div");
  panel.id = "songVolume";
  panel.className = "strip";
  panel.style.cssText = "order:9999;position:sticky;right:0;margin-left:auto;flex:none;z-index:1;border-top:6px solid var(--accent);box-shadow:-2px 0 var(--edge)";
  const initial = model.plan.song_volume ?? 100;
  panel.innerHTML = "<b>全体</b>" + stripVolumeRows(initial, "全体の") +
    '<button type="button" title="最大値をリセット"><span></span><br><span></span></button>';
  panel.querySelector("p").textContent = "マスター出力";
  rack.append(panel);
  const slider = panel.querySelector("input"), output = panel.querySelector("output");
  slider.disabled = showA;
  slider.value = initial;
  output.value = volumeDb(initial);
  paintFader(slider);
  let cancelled = false;
  slider.onpointerdown = () => { cancelled = false; };
  slider.oninput = () => {
    if (cancelled) { slider.value = initial; return; }
    output.value = volumeDb(+slider.value);
    draggingVolume = +slider.value;
    liveEffects.changed();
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
    output.value = volumeDb(initial);
    paintFader(slider);
    draggingVolume = null;
    liveEffects.changed();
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
  const loud = heldPeak >= loudestPeak;
  const db = heldPeak ? (20 * Math.log10(heldPeak)).toFixed(1) : "−∞";
  const value = (heldPeak > 1 ? "+" : "") + db + " dB";
  const notice = loud ? "音が大きすぎます" : "最大";
  const mini = $("songMeter");
  mini.classList.toggle("overload", loud);
  mini.title = "出力レベル（左・右）／曲全体の最大値 " + value + (loud ? "（音が大きすぎます）" : "") + "。ミキサーを開く";
  mini.setAttribute("aria-label", mini.title);
  if (!panel) return;
  const button = panel.querySelector("button");
  button.classList.toggle("overload", loud);
  button.firstElementChild.textContent = notice;
  button.lastElementChild.textContent = value;
}

function drawSongPeak(data, frame) {
  const panel = $("songVolume");
  if (peakSong !== songIdentity) {
    peakSong = songIdentity;
    heldPeak = 0;
    showSongPeak(panel);
  }
  const row = data?.master.findLast(([at]) => at <= frame);
  const pair = row?.[2] ?? [0, 0];
  const outputs = panel?.getElementsByTagName("meter");
  for (let i = 0; i < outputs?.length; i++)
    setLevel(outputs[i], 20 * Math.log10(Math.max(0.001, pair[i])), false);
  // A slow paint can span multiple blocks. Retain short peaks between paints.
  let peak = Math.max(...pair);
  if (data) {
    // Ignore blocks that ended before this source actually started.
    data.nextPeak ??= Math.max(0, data.master.findLastIndex(
      ([at]) => at <= (data.start - data.when) * 44100));
    while (data.master[data.nextPeak]?.[0] <= frame) {
      peak = Math.max(peak, ...data.master[data.nextPeak++][2]);
    }
  }
  if (peak > heldPeak) {
    heldPeak = peak;
    showSongPeak(panel);
  }
}

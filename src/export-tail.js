function syncExportTail(end, preserve = false) {
  const box = $("tail");
  if (!preserve && !box.dataset.chosen) box.checked = +$("toFrame").value === end;
  box.onchange = () => { box.dataset.chosen = "1"; };
}

function extendExport(plan, tm) {
  // Resolve held pedals at the musical end before extending the render clock.
  const seconds = tm.seconds(plan.end);
  const end = Math.max(plan.end, Math.min(
    20000000, Math.floor(tm.tick(900)), Math.ceil(tm.tick(seconds + 10)),
  ));
  return { ...pedalPlayback(plan), end, exportUntil: tm.seconds(end) };
}

function trimExport(wav, frames, rate) {
  // Scan backwards in 10 ms stereo peak windows anchored at the song end.
  // Silence before a delayed repeat is not evidence that the tail is over.
  const data = new Int16Array(wav, 44);
  const limit = Math.min(data.length / 2, frames + 10 * rate);
  const width = rate / 100;
  let end = frames;
  for (let i = 2 * limit - 1; i >= frames * 2; i--) {
    if (Math.abs(data[i]) >= 33) {
      end += Math.ceil((Math.floor(i / 2) + 1 - frames) / width) * width;
      break;
    }
  }
  end = Math.min(limit, end);
  const header = new DataView(wav);
  header.setUint32(4, 36 + end * 4, true);
  header.setUint32(40, end * 4, true);
  const size = 44 + end * 4;
  return wav.byteLength === size ? wav :
    wav.transferToFixedLength?.(size) ?? wav.slice(0, size);
}

async function renderExportTail(wav, from, end, stop, rate) {
  // Keep the original buffer for the normal WAV path, including its header.
  const output = !from && rate === 44100 ? wav :
    await outputRange(wav, from, stop, rate);
  return trimExport(output, end - from, rate);
}

function exportDone(title, suffix, frames, rate, multiple, lowered = 0) {
  const length = (multiple ? "最長 " : "") + (frames / rate).toFixed(2) + " 秒" +
    (lowered ? "　" + lowered.toFixed(1) + " dB下げました" : "");
  const tell = name => notice(name ? length + "　" + name : "");
  if (!window.chrome?.webview) return tell(title + suffix);
  // Windowsの窓では保存先を選び終えてから、選んだ名前で知らせる。やめた時は何も言わない。
  notice("");
  window.savedAs = name => {
    window.savedAs = null;
    tell(name);
    if (!name) return;
    const show = document.createElement("button");
    show.id = "showExport";
    show.textContent = "保存した場所を開く";
    show.onclick = async e => {
      e.stopPropagation();
      const reply = await fetch("/songs/exported",{method:"POST",headers:{"X-Theorenone":"1"}}).catch(() => null);
      if (!reply?.ok) msg("保存した場所を開けません");
    };
    // 書き出しの画面を開いていればその中に、閉じていれば下の知らせの横に置く。
    ($("notice")?.getClientRects().length ? $("notice") : $("status")).append(" ",show);
  };
}

function exportProgress(job) {
  const button = $("render");
  const label = button.textContent;
  button.dataset.cancel = "1";
  button.textContent = "書き出し中止";
  if ($("stopOutput")) $("stopOutput").hidden = false;
  const started = performance.now();
  const timer = setInterval(() => {
    if (job.monitoredSeconds != null) return;
    const elapsed = Math.floor((performance.now() - started) / 1000);
    const text = job.cancelled ? "書き出しを中止中…" :
      "書き出し中… " + elapsed + "秒" + (job.total > 1 ? "　" + job.completed + " / " + job.total + " 件" : "");
    $("status").textContent = text;
    if ($("notice")) $("notice").textContent = text;
  }, 500);
  return () => {
    clearInterval(timer);
    if ($("stopOutput")) $("stopOutput").hidden = true;
    delete button.dataset.cancel;
    button.textContent = label;
  };
}

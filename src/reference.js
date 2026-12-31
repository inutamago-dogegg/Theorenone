let audition = null;
function analyzeClip(buffer, start, end, signal, harmony, method) {
  const worker = new Worker("/analysis.js");
  return new Promise((resolve, reject) => {
    signal?.addEventListener(
      "abort",
      () => {
        worker.terminate();
        reject(Error("解析を中止しました"));
      },
      { once: true },
    );
    worker.onmessage = (e) => {
      worker.terminate();
      resolve(e.data);
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(Error(e.message));
    };
    const left = buffer.getChannelData(0).slice(start, end);
    const right = buffer
      .getChannelData(Math.min(1, buffer.numberOfChannels - 1))
      .slice(start, end);
    worker.postMessage({ left, right, harmony, method }, [
      left.buffer,
      right.buffer,
    ]);
  });
}
function zoneText(z) {
  return [
    "sample",
    z.id,
    z.root,
    z.low,
    z.high,
    z.min,
    z.max,
    z.offset,
    z.length,
    z.attack,
    z.release,
    +z.repeat,
    z.decay ?? 0,
    z.sustain ?? 100,
    +(z.reverse ?? false),
    z.transpose ?? 0,
    z.loop_start ?? 0,
    z.loop_end ?? 0,
    z.voices ?? 0,
  ].join(" ");
}
function samplerPanel() {
  panel(
    "サンプラー　/　" + trackLabel(tr),
    `

 <button id="chooseSample" title="素材を選び「鍵盤で弾けるようにする」で追加">素材を選ぶ</button>
 <div id="mapping"></div>`,
  );
  click("chooseSample", () => {
    if ($("studio").classList.contains("board")) revealTile("ライブラリ");
    else referencePanel();
  });
  for (let z of tr.zones ?? []) {
    let box = document.createElement("fieldset");
    let fields = {};
    for (let [key, name] of Object.entries({
      root: "基準 MIDI",
      low: "最低",
      high: "最高",
      min: "最弱",
      max: "最強",
      offset: "先頭 sample",
      length: "長さ sample",
      attack: "立上り ms",
      decay: "減衰 ms",
      sustain: "保持 %",
      release: "リリース ms",
      reverse: "逆再生 0/1",
      transpose: "移調 半音",
      loop_start: "ループ開始 sample",
      loop_end: "終了（0は末尾）",
      voices: "最大発音数（0は無制限）",
      repeat: "反復 0/1",
    })) {
      let el = document.createElement("input");
      el.type = "number";
      el.value = +z[key];
      el.dataset.sampleField = key;
      el.style.width = "98px";
      let label = document.createElement("label");
      label.style.display = "inline-grid";
      label.style.margin = "4px";
      label.append(name, el);
      box.append(label);
      fields[key] = el;
    }
    for (let text of ["変更", "解除"]) {
      let b = document.createElement("button");
      b.textContent = text;
      b.onclick = () => {
        let next = { ...z };
        for (let key in fields) next[key] = Number(fields[key].value);
        if (replace(z.row, text === "解除" ? "" : zoneText(next)))
          samplerPanel();
        else notice($("status").textContent);
      };
      box.append(b);
    }
    $("mapping").append(box);
  }
}

function scoreProfile(song) {
  const { plan } = song,
    rhythm = Array(16).fill(0),
    register = Array(11).fill(0),
    parts = new Set();
  for (const n of plan.notes) {
    const bar = song.grid.number(n.start);
    rhythm[Math.floor((bar - Math.floor(bar)) * 16)]++;
    register[Math.floor(n.pitch / 12)]++;
    parts.add(n.track);
  }
  const total = Math.max(1, plan.notes.length);
  return {
    rhythm: rhythm.map((x) => x / total),
    register: register.map((x) => x / total),
    parts: parts.size,
    density: plan.notes.length / Math.max(1, song.grid.number(plan.end) - 1),
    meter: plan.beats + "/" + plan.denominator,
  };
}
function scoreDistance(a, b) {
  const diff = (x, y) => x.reduce((n, v, i) => n + Math.abs(v - y[i]), 0) / 2;
  const delta = (x, y) => Math.abs(x - y) / Math.max(1, x, y);
  return (
    (diff(a.rhythm, b.rhythm) +
      diff(a.register, b.register) +
      delta(a.parts, b.parts) +
      delta(a.density, b.density) +
      (a.meter === b.meter ? 0 : 1)) /
    5
  );
}
function measuredVoices(groups, beats) {
  const bar = beats * 960,
    parts = [[], [], []];
  for (const [i, g] of groups.entries()) {
    if (g.symbol === "N.C.") continue;
    if (!g.peaks) throw Error("コードを再推定してください");
    const strongest = Math.max(...g.peaks.map((p) => p.level));
    const measured = chord(g.symbol, "C", "close")
      .map((p) => g.peaks[p % 12])
      .filter((p) => p.level > strongest * 0.055)
      .sort((a, b) => b.pitch - a.pitch);
    for (const [j, p] of measured.entries()) {
      const voice = j === 0 ? 0 : j === measured.length - 1 ? 2 : 1;
      parts[voice].push({
        pitch: p.pitch,
        start: i * bar,
        len: Math.round(bar * g.coverage),
        vel: Math.round(90 * Math.sqrt(p.level / strongest)),
      });
    }
  }
  return parts;
}
async function referenceScore(harmony, beats, bank, picks, stillCurrent) {
  const { groups, bpm, text } = harmony;
  const parts = measuredVoices(groups, beats);
  if (!parts.some((part) => part.length))
    throw Error("コードを検出できませんでした");
  const lines = [
    "tempo " + bpm,
    "meter " + beats + "/4",
    "chords reference1 {",
    "  " + text,
    "}",
  ];
  const seconds = (tick) => (tick * 60) / (960 * bpm);
  for (const [index, part] of parts.entries()) {
    if (!part.length) continue;
    const item = picks[index];
    const name =
      ["High", "Mid", "Low"][index] +
      "_" +
      item.name.replace(/[^a-zA-Z0-9]+/g, "_");
    const notes = part.map((n) => [
      seconds(n.start),
      seconds(n.start + n.len),
      n.pitch,
      n.vel,
    ]);
    const duration = notes.at(-1)[1];
    if (!stillCurrent()) throw Error("選択が変わりました");
    const { id, peak, rms } = JSON.parse(
      new TextDecoder().decode(
        await request("sf2", {
          id: bank.id,
          bank: item.bank,
          program: item.program,
          notes,
          duration,
        }),
      ),
    );
    if (!peak || !rms) throw Error(item.name + " の音域を確認してください");
    const level = Math.round(
      100 * Math.min(16, 0.34 / peak, [0.055, 0.052, 0.075][index] / rms),
    );
    lines.push(
      "track " + name + " {",
      '  instrument "Piano"',
      "  mix 75 0 0 0",
      "  vst sf2:" + item.bank + ":" + item.program + " " + bank.id + " " + id,
      "  region " +
        id +
        " 0 0 " +
        Math.round(duration * 44100) +
        " 64 441 0 " +
        level +
        " 100 0",
      "  clip part1 {",
      "    bars " + groups.length,
      ...part.map((n) => "    " + noteText(n)),
      "  }",
      "  at bar 1 use part1",
      "}",
    );
  }
  const source = lines.join("\n");
  parse(source);
  return source;
}
function referenceGrid(song, edits = {}) {
  const bpm = Number(edits.bpm ?? song?.bpm);
  const origin = Number(edits.offset ?? song?.offset) * 44100;
  if (!(bpm >= 20 && bpm <= 500 && origin >= 0 && Number.isFinite(origin))) return null;
  return { origin, step: 44100 * 60 / bpm,
    meter: Number(edits.meter ?? song?.meter) || 4,
    accent: Number(edits.downbeat ?? song?.downbeat) || 0 };
}

// 選んだ範囲の頭が、参考曲の拍のどこに当たるか。範囲を選んでいない時は、聴き始めた所に近い小節の頭。曲の初めの無音は飛ばす。
function referenceHead(a, grid, from = 0) {
  if (!grid) return a;
  const {origin,step,meter,accent} = grid, slack = 44100*.04;
  if (a > 0) {
    const beat = origin+Math.round((a-origin)/step)*step;
    return Math.abs(a-beat) < step/4 ? beat : a;
  }
  const bar = meter*step, rest = (origin+accent*step)%bar, first = rest > bar-slack ? rest-bar : rest;
  return first+Math.max(0,Math.round((from-first)/bar))*bar;
}

function referenceBounds(x, y, length, grid, free) {
  const limit = v => Math.max(0, Math.min(length, v));
  const a = limit(Math.min(x,y)), b = limit(Math.max(x,y));
  if (free || !grid) return [a,b];
  const {origin,step} = grid;
  const index = v => Math.round((v-origin)/step);
  const beat = i => Math.round(origin+i*step);
  const i = index(a), j = index(b);
  if (i === j || limit(beat(i)) === limit(beat(j))) {
    const start = Math.max(0, beat(i));
    if (start+step <= length) return [start, Math.round(start+step)];
    const end = limit(beat(j));
    return [limit(Math.round(end-step)),end];
  }
  return [limit(beat(i)),limit(beat(j))];
}

// 広い範囲で推定したコードから、選び直した範囲に入る小節だけを取り出す。
function harmonyInside(guess, a, b) {
  if (!guess || a < guess.a || b > guess.b) return null;
  const {from,bar,symbols} = guess, slack = bar/16;
  const first = Math.max(0, Math.ceil((a-slack-from)/bar));
  let last = first;
  while (last < symbols.length && from+(last+1)*bar <= b+slack) last++;
  return last > first ? {first,last,symbols:symbols.slice(first,last),offset:Math.max(0,Math.round(from+first*bar-a))} : null;
}

const harmonySymbols = text => text.split(text.includes("|") ? "|" : /\s+/).map(s=>s.trim()).filter(Boolean);

function referenceBar(a, {origin,step,meter,accent}) {
  const first = origin + accent*step, span = step*meter;
  const next = Math.ceil((a-0.5-first)/span);
  return {bar: Math.round(span), offset: Math.round(first+next*span)-a};
}

function referenceBeatState(saved) {
  let pending;
  return {
    song: saved,
    begin(signal) { pending = signal; },
    accept(signal, {bpm,offset,meter,downbeat}) {
      if (signal !== pending || signal.aborted) return false;
      this.song = {bpm,offset,meter,downbeat};
      return true;
    },
  };
}

// ほかの画面から参考曲を使う口。
const ReferenceDesk = {
  details() {
    ViewMenu.showReference();
    $("refLane").classList.add("deskRequested");
    this.show(true);
    $("refLane").scrollTop = 0;
  },
  // 手元の音声かMIDIを開き、右の欄に出す。読めなければ、理由を持つ失敗を返す。
  open: file => $("refFile").openAudio(file),
  // 波形と譜面の部分を出し入れする。隠す時は止める。
  show(on) { $("refLane").showDesk(on); },
  // 残した参考曲とMIDI。新しい順。
  rows: () => $("refLane").references(),
};

function referencePanel(expanded = true) {
  const lane = $("refLane");
  lane.classList.toggle("expanded", expanded);
  if (!expanded) lane.classList.remove("deskRequested");
  if ($("referenceDesk")) {
    if (!expanded && $("rangeNames")?.matches(":popover-open")) $("rangeNames").hidePopover();
    $("library").textContent = expanded ? "閉じる" : "詳細";
    $("library").setAttribute("aria-expanded", expanded);
    lane.alignWave?.();
    return;
  }
  lane.innerHTML =
    `
<div id="netRefs"></div>
<div id="referenceDesk">
<div class="refSource"><label class="refOpen">＋ 参考曲<input id="refFile" type="file" accept="audio/*,.mid,.midi"></label><select id="refList" hidden></select><button id="refManage" popovertarget="refManager" aria-haspopup="dialog" title="残した参考曲を選ぶ"></button><div id="refManager" popover="auto"><input id="searchRef" autofocus aria-label="参考曲を探す" placeholder="曲名・範囲の名前・メモで探す"><div id="refShelf"></div><div class="refManagerFoot"><button id="similar">今の参考曲に似た順</button><button id="deleteRef">この参考曲の登録を解除</button></div></div><button id="library" aria-expanded="false">詳細</button></div>
<div class="refPlayer">
<div class="refReadout"><button hidden id="alternate"></button><select id="refTone" aria-label="参考曲の音域"><option value="all">全音域</option><option value="low">低い音だけ</option><option value="high">高い音だけ</option></select><button id="refMoment" title="今の2秒前から1秒後まで繰り返す">2秒前〜1秒後を繰り返す</button><output id="momentRange"></output><button id="refBack" hidden title="選択する前の範囲へ">範囲を戻す</button><button id="pinReference">クリップの長さにそろえる</button><b id="refTrack">参考曲を選択</b><output id="refClock">0:00.0 / 0:00.0</output></div>
<div class="waveWhole"><canvas id="waveWhole" width="546" height="52" title="曲全体"></canvas></div>
<div class="waveViewport"><div class="refWave"><canvas id="waveform" width="1100" height="160" title="クリックで移動・ドラッグで拍に合わせて区間選択・Altで自由に選択・Shift＋クリックで拍合わせ"></canvas><i id="refCursor"></i><i id="refSelection" hidden></i><span id="refHint">音声かMIDIをドロップ</span></div></div>
<div class="refTicks" id="refTicks"></div>
<div class="refTransport">
<button id="listen" title="再生" aria-label="再生" disabled></button><button id="stopRef" title="停止" aria-label="停止"></button><button id="refLoop" title="区間リピート" aria-label="区間リピート" aria-pressed="false"></button><button id="monoRef" title="モノラル" aria-pressed="false">モノラル</button>
<div class="refLevel"><button id="refMute" aria-label="ミュート" title="ミュート" aria-pressed="false"></button><input type="range" min="0" max="100" id="refVolume" aria-label="試聴音量"><output id="refLevel"></output></div></div>
</div>
<div id="refScore" hidden></div>
<div class="refRegion"><label>開始 <input id="refStart" type="number" min="0" step=".01" aria-label="開始秒"></label><label>終了 <input id="refEnd" type="number" step=".01" aria-label="終了秒"></label><button id="refFull">曲全体</button><button id="analyze">調べ直す</button><button id="abortAnalysis" hidden>中止</button></div>
<div class="refTabs" role="group" aria-label="参考曲ツール"><button data-ref="rhythm">拍・コード</button><button data-ref="balance">自分の曲と比べる</button><button data-ref="use">取り込み</button><button data-ref="memory"><span>メモ</span><span>残した好み</span></button></div>
<div id="rhythm" class="refPage"><div class="refLine"><label>BPM <input id="refTempo" type="number"></label><button id="tapTempo">拍に合わせて押す</button><span class="pair"><button id="halfTempo">÷2</button><button id="twiceTempo">×2</button></span><button id="bringTempo">自分の曲をこの速さにする</button></div>
<div class="refLine"><button id="refGuess">コードを調べる</button><input id="refHarmony" placeholder="コード進行" aria-label="コード進行"><button id="bringHarmony" title="再生位置から">自分の曲に入れる</button></div>
<div id="guessInfo"></div><details id="refBand"><summary>調べたコードを楽器で鳴らす</summary>
<div class="refLine"><select id="refBank" aria-label="音源"></select><output id="refBandStatus"></output></div>
<div class="bandVoices"><label>高音<select id="refHigh"></select></label><label>中音<select id="refMid"></select></label><label>低音<select id="refLow"></select></label></div>
<div class="refLine"><button id="bandPlay" title="楽器で試聴" aria-label="楽器で試聴">▶</button><button id="bandStop" title="停止" aria-label="試聴停止">■</button><button id="bandEdit" class="hot">変更案として開く</button><button id="bandSave">別の曲として保存</button></div></details><details id="refFine"><summary>拍の細かい調整</summary>
<div class="refLine"><label>拍数 <input type="number" id="refBeats" min="1" max="12" value="4"></label><label>強拍 (0始まり) <input type="number" id="refAccent" min="0" max="11" value="0"></label><label>拍の開始 (秒) <input id="beatOffset" type="number" step="0.001" min="0" value="0"></label></div>
<div class="refLine"><label>基準 MIDI <input type="number" id="refRoot"></label><select id="analysisMode"><option value="energy">音量変化</option><option value="transient">高域の変化</option></select><button id="resetEstimate">推定値に戻す</button></div><span id="estimates"></span><span id="correction"></span></details></div>
<div id="balance" class="refPage" hidden><div id="metrics" aria-live="polite"></div><div class="refLine"><button id="compareA">A　参考曲</button><button id="compareB">B　制作中</button><select id="compareMode"><option value="stereo">ステレオ</option><option value="mid">中央 M</option><option value="side">左右差 S</option><option value="low">低域 〜200 Hz</option><option value="high">高域 2 kHz〜</option></select></div><output id="matchInfo"></output></div>
<div id="use" class="refPage" hidden><div class="refLine"><button id="bringAudio" title="再生位置から">選んだパートに置く</button><button id="bringSample">鍵盤で弾けるようにする</button><button id="zones">割り当て一覧</button></div></div>
<div class="refLine refSave"><input id="impression" placeholder="この範囲のメモ" aria-label="この範囲のメモ"><button id="saveRef">メモを付けて残す</button></div>
 <details id="partTools"><summary>音を分ける・音符にする</summary>
<p>最大60秒・採譜は単音の推定</p>
<select id="partMethod"><option value="parts">周波数変化 v1</option><option value="persistent">持続音と広帯域打音 v1</option><option value="onnx">ONNX 波形分離</option></select><span id="modelOptions" hidden><input type="file" accept=".onnx" id="partModel"><label><input type="checkbox" id="gpuParts" checked>DirectML優先</label> 信頼できる44.1kHzステレオモデルのみ使用</span><button id="extractParts">区間を解析</button> <button id="cancelParts">中止</button> <output id="partStatus"></output>
<div id="partResults" hidden>
<select id="partChoice"><option>低域・ベース候補</option><option>打音候補</option><option>中央・声の候補</option><option>その他</option></select>
<button id="soloPart" title="単独試聴" aria-label="単独試聴">▶</button><button id="silencePart" title="停止" aria-label="停止">■</button><button id="savePart">選んだ成分をWAVで書き出す</button>
<canvas id="partWave" width="600" height="80" style="width:100%"></canvas><div id="partSections"></div>
<p></p>
<select id="partNote"></select><div id="partEdit"></div>
<button id="fixPart">修正</button><button id="restorePart">推定値に戻す</button><button id="partSong">曲に入れる</button><button id="partMidi">採譜 MIDI</button><p>選択中の音符に先頭から順に反映 <label><input id="reusePitch" type="checkbox">音高</label><label><input id="reuseTiming" type="checkbox">発音位置</label><label><input id="reuseHold" type="checkbox">音長</label><label><input id="reuseVelocity" type="checkbox">強さ</label><button id="reusePart">選択項目だけ反映</button></p>
</div></details>
 <div id="memory" class="refPage" hidden>
 <div class="panel"><select id="kind"><option value="本人の明言">自分で伝えた好み</option><option>仮説</option><option>反例</option><option>この曲限定</option></select><input id="pref" size="44"><label><input id="rememberScore" type="checkbox">今の曲も一緒に残す</label><button id="addPref">好みを残す</button></div>
 <p><label><input type="checkbox" id="useMemory">残した好みをこの曲で使う</label> <button id="recommend">近い設定を探す</button></p>
 <div id="recommendations"></div><div id="prefs"></div></div></div>`;
  nameFilePickers(lane);
  click("library", () => referencePanel(!lane.classList.contains("expanded")));
  lane.classList.add("idle");
  let buffer = null,
    key = null,
    fileName = "",
    serial = 0,
    analysis = null;
  const canvas = $("waveform"),
    g = canvas.getContext("2d");
  let comparison,
    compareTicket = 0;
  const desk = $("referenceDesk"),
    volume = $("refVolume");
  const icons = {
    play: "M7 4L21 12 7 20Z",
    pause: "M5 4H10V20H5ZM14 4H19V20H14Z",
    stop: "M5 5H19V19H5Z",
    repeat:
      "M5 5H16V2L22 6.5 16 11V8H6V13H3V7ZM19 19H8V22L2 17.5 8 13V16H18V11H21V17Z",
    sound:
      "M2 9H6L12 4V20L6 15H2ZM15 8Q20 12 15 16L14 14Q17 12 14 10ZM18 4Q27 12 18 20L17 18Q24 12 17 6Z",
    mute: "M2 9H6L12 4V20L6 15H2ZM15 8L18 11 21 8 22 10 20 12 22 14 21 16 18 13 15 16 14 14 16 12 14 10Z",
  };
  function icon(id, key, title) {
    const b = $(id);
    b.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="' +
      icons[key] +
      '"/></svg>';
    b.title = title;
    b.setAttribute("aria-label", title);
  }
  const more = document.createElement("button"), overflow = document.createElement("div");
  more.textContent = "…";
  more.setAttribute("aria-label","参考曲のその他の操作");
  overflow.id = "refOverflow";
  overflow.setAttribute("popover","auto");
  more.setAttribute("popovertarget",overflow.id);
  const transport = $("refLoop").parentElement, readout = $("refMoment").parentElement;
  transport.append(more, overflow);
  const speed = referenceSpeed(readout, switchSpeed => {
    if (switchSpeed && live) playFrom(position(), alternate, true);
    fitReference();
    return buffer;
  });
  const marks = referenceMarks(readout, canvas, () => key, saveRange, ref => {
    rememberRange();
    $("refEnd").dispatchEvent(new Event("change"));
    setBounds(ref.a,ref.b);
    repeating=true;
    $("refLoop").setAttribute("aria-pressed","true");
    playFrom(ref.a/44100);
    analyze(ref).catch(e=>notice(e.message));
  });
  // 狭い時に「…」へ移す順。一か所を繰り返しながら使う、音域と、範囲の選び直しを最後まで残す。
  const movable = [$("monoRef"), $("refVolume").parentElement, $("pinReference"), $("momentRange"), $("refClock"),
    $("refMarks"), $("keepRange"), $("refBack"), $("refMoment"), $("refTone"), $("alternate")];
  const slots = movable.map(el => {
    const slot = document.createComment("");
    el.before(slot);
    return slot;
  });
  function positionOverflow() {
    const button = more.getBoundingClientRect();
    const menu = overflow.getBoundingClientRect();
    const left = Math.min(button.right - menu.width, innerWidth - menu.width - 4);
    const top = Math.min(button.bottom + 4, innerHeight - menu.height - 4);
    overflow.style.left = Math.max(4, left) + "px";
    overflow.style.top = Math.max(4, top) + "px";
  }
  function fitReference() {
    if (overflow.matches(":popover-open")) return positionOverflow();
    if (!readout.clientWidth) return;
    movable.forEach((el,i) => slots[i].after(el));
    more.hidden = true;
    readout.classList.remove("tight");
    readout.classList.toggle("tight", readout.scrollWidth > readout.clientWidth);
    for (const el of movable) {
      if (el.hidden) continue;
      if (readout.scrollWidth <= readout.clientWidth && transport.parentElement.scrollWidth <= transport.parentElement.clientWidth && getComputedStyle(el).display !== "none") continue;
      overflow.prepend(el);
      // 移しても見えない物だけなら、「…」を出さない。
      if (getComputedStyle(el).display !== "none") more.hidden = false;
    }
  }
  const sizeObserver = new ResizeObserver(fitReference);
  sizeObserver.observe(transport.parentElement);
  sizeObserver.observe(readout);
  const title = $("refTrack");
  function fitTitle() {
    title.style.visibility = title.scrollWidth > title.clientWidth ? "hidden" : "";
  }
  new ResizeObserver(fitTitle).observe(title);
  new MutationObserver(fitTitle).observe(lane, {attributes:true,attributeFilter:["class"]});
  new MutationObserver(fitTitle).observe(title, {childList:true});
  // 欄が開いた時から段を取っておき、範囲を選んだ時に下が動かないようにする。
  new MutationObserver(() => lane.paintAlternate?.()).observe(lane, {attributes:true,attributeFilter:["class"]});
  new MutationObserver(fitReference).observe($("refBack"),{attributes:true,attributeFilter:["hidden"]});
  overflow.addEventListener("toggle", () => {
    if (overflow.matches(":popover-open")) window.addEventListener("resize", positionOverflow);
    else window.removeEventListener("resize", positionOverflow);
    fitReference();
  });
  overflow.addEventListener("click",e=>{
    if (e.target.closest("button")) overflow.hidePopover();
  });
  icon("stopRef", "stop", "停止");
  icon("refLoop", "repeat", "区間リピート");
  let gainNode,
    muted = false,
    repeating = false,
    monoMode = false,
    cursor = 0,
    started = 0,
    live = null,
    animation,
    loadId = 0;
  volume.value = localStorage.refVolume ?? 80;
  function level() {
    const v = muted ? 0 : +volume.value;
    paintFader(volume);
    $("refLevel").textContent = v + "%";
    icon("refMute", v ? "sound" : "mute", v ? "ミュート" : "ミュート解除");
    $("refMute").setAttribute("aria-pressed", String(!v));
    if (gainNode)
      gainNode.gain.setTargetAtTime(v / 100, ctx.currentTime, 0.012);
  }
  function monitor() {
    if (!gainNode || gainNode.context !== ctx) {
      gainNode = ctx.createGain();
      gainNode.gain.value = muted ? 0 : volume.value / 100;
      gainNode.connect(outputNode());
    }
    return gainNode;
  }
  volume.oninput = () => {
    muted = false;
    level();
    localStorage.refVolume = volume.value;
  };
  $("refMute").onclick = () => {
    if (+volume.value === 0) {
      volume.value = 80;
      volume.oninput();
    } else {
      muted = !muted;
      level();
    }
  };
  level();
  function time(s) {
    const ticks = Math.max(0, Math.round(s * 10));
    return (
      Math.floor(ticks / 600) +
      ":" +
      String(Math.floor(ticks / 10) % 60).padStart(2, "0") +
      "." +
      (ticks % 10)
    );
  }
  function position() {
    if (!live) return cursor;
    return referencePosition(live,cursor,ctx.currentTime-started);
  }
  let runs=0;
  // 耳に届いている所。繰り返しでは何周目かも返す。
  canvas.heardReference=eventMs=>{
    if (!live || alternate) return null;
    const elapsed=Math.max(0,FeelModel.contextTime(ctx,eventMs)-started), beat=grid();
    const pass=live.loop ? Math.floor((cursor-live.a+elapsed*live.rate)/(live.b-live.a)) : 0;
    return {...live,seconds:referencePosition(live,cursor,elapsed),pass,run:runs,bpm:beat ? 44100*60/beat.step : null,
      head:referenceHead(Math.round(live.a*44100),beat,pass ? 0 : cursor*44100)/44100,bar:beat ? beat.meter*beat.step/44100 : 0,meter:score.active ? score.meter(live.a) : null};
  };
  // MIDIの帯は曲全体を見せたまま、選んだ小節を囲む。音声の帯は選んだ範囲を広げて見せる。
  const shown = () => score.active ? [0,buffer.length] : range();
  const score = ReferenceScore.setup($("refScore"),{
    range,position,notice,
    live:() => !!live,
    seek:at => relocate(Math.min(at,buffer.duration-.01)),
    choose(a,b) {
      pickRange(a,b);
      paintReference();
    },
    changed:() => paintReference(),
    replay(done) {
      if (speed.rate !== 1 && done) speed.refresh();
      else if (live && speed.rate === 1) playFrom(position(),alternate,true);
      if (wanted) { const at = wanted; wanted = null; if (!live) playFrom(at.at); }
      if (done) analyze({songBeat:rhythm.song}).catch(() => {});
    }
  });
  let wanted = null;
  const overview = waveOverview($("waveWhole"),{
    buffer:() => score.active ? null : buffer,
    length:() => buffer?.length ?? 0,
    range,
    snap:(x,y,free) => referenceBounds(x,y,buffer.length,grid(),free),
    seek:at => relocate(at/44100),
    // Spaceと左右のキーは、下の波形を押した時と同じに効く。
    focus:() => canvas.focus(),
    async pick(a,b) {
      pickRange(a,b);
      try { await analyze(); } catch (err) { notice(err.message); }
    }
  });
  function clockRef() {
    if (!buffer || !canvas.isConnected) return;
    const [a,b] = score.active ? [0,buffer.duration] : [+$("refStart").value,+$("refEnd").value],
      t = position();
    score.paint();
    $("refClock").textContent = time(t) + " / " + time(buffer.duration);
    $("refCursor").style.left = 100 * clamp((t - a) / (b - a || 1), 0, 1) + "%";
    overview.now(t);
    if (live) animation = requestAnimationFrame(clockRef);
  }
  function idle() {
    lane.classList.remove("listening");
    cancelAnimationFrame(animation);
    live = null;
    cursor = Number($("refStart")?.value) || 0;
    if (canvas === $("waveform")) {
      icon("listen", "play", "再生");
      $("listening").paintInput?.();
      clockRef();
    }
  }
  idle();
  function filtered(source, mode) {
    if (mode !== "low" && mode !== "high") return source;
    const filter = source.context.createBiquadFilter();
    filter.type = mode === "low" ? "lowpass" : "highpass";
    filter.frequency.value = mode === "low" ? 200 : 2000;
    return source.connect(filter);
  }
  function playFrom(at, turn = null, switching = false) {
    if (typeof ChordPanel !== "undefined") ChordPanel.cancel();
    if (!turn && alternate) stop();
    const switchFromSong = playing;
    if (playing) stop();
    const [left, right] = range(),
      a = left / 44100,
      b = right / 44100;
    const previous = switching ? audition : null;
    if (!turn && !switching) stopSample();
    unlock();
    if (switchFromSong && anchorRange) {
      const ratio = (tick-anchorRange.start)/(anchorRange.stop-anchorRange.start);
      at = a + ratio*(b-a);
    }
    const offset = at >= a && at < b ? at : a;
    const node = ctx.createBufferSource();
    node.buffer = speed.audio ?? buffer;
    const output = filtered(node, $("refTone").value);
    if (monoMode) {
      const m = ctx.createGain();
      m.channelCount = 1;
      m.channelCountMode = "explicit";
      output.connect(m).connect(monitor());
    } else output.connect(monitor());
    const rate = speed.rate;
    node.loop = repeating && !turn;
    node.loopStart = a/rate;
    node.loopEnd = Math.min(node.buffer.duration,b/rate);
    node.onended = () => {
      if (audition === node) {
        audition = null;
        idle();
        if (turn && alternate === turn) {
          turn.reference = false;
          const [first,last] = ownBars();
          start(null, false, {start:model.grid.at(first), stop:model.grid.at(last), next:() => turn.next()});
        }
      }
    };
    const when = ctx.currentTime;
    if (node.loop) node.start(when, offset/rate);
    else node.start(when, offset/rate, (b - offset)/rate);
    if (switching) {
      cancelAnimationFrame(animation);
      previous.stop(when);
    }
    cursor = offset;
    started = when;
    audition = node;
    live = { a, b, rate, loop:node.loop };
    runs++;
    lane.classList.add("listening");
    $("listening").paintInput?.();
    if (!turn) icon("listen", "pause", "一時停止");
    clockRef();
  }
  function relocate(at) {
    if (live) playFrom(at);
    else {
      cursor = at;
      clockRef();
    }
  }
  function toggleRef(id, read, write) {
    $(id).onclick = () => {
      const at = position();
      write(!read());
      $(id).setAttribute("aria-pressed", String(read()));
      if (live) playFrom(at);
    };
  }
  toggleRef(
    "monoRef",
    () => monoMode,
    (v) => (monoMode = v),
  );
  toggleRef(
    "refLoop",
    () => repeating,
    (v) => (repeating = v),
  );
  const picker = $("refManager");
  picker.addEventListener("beforetoggle", e => {
    if (e.newState !== "open") return;
    const at = $("refManage").getBoundingClientRect();
    picker.style.left = Math.max(4,Math.min(at.left,innerWidth-364))+"px";
    picker.style.top = at.bottom+2+"px";
    picker.style.maxHeight = Math.max(160,innerHeight-at.bottom-10)+"px";
    $("searchRef").value = "";
    list();
  });
  $("searchRef").onkeydown = e => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    $("refShelf").querySelector("button")?.click();
  };
  const tabs = desk.querySelectorAll("[data-ref]");
  function page(key) {
    for (const tab of tabs) {
      const active = tab.dataset.ref === key;
      tab.setAttribute("aria-pressed", String(active));
      $(tab.dataset.ref).hidden = !active;
    }
  }
  for (const tab of tabs) tab.onclick = () => {
    if (lane.classList.contains("deskAway")) ReferenceDesk.details();
    page(tab.dataset.ref);
  };
  desk.querySelector(".refTabs").after($("memory"));
  page("rhythm");
  const previousRanges = [];
  function rememberRange() {
    previousRanges.push({bounds:range(),cursor:position(),anchorRange,repeating});
    if (previousRanges.length>32) previousRanges.shift();
    $("refBack").hidden=false;
  }
  // 範囲を選んだら、そこを繰り返す。曲全体に戻したら、選ぶ前の繰り返し方に戻す。
  let wholeLoop = false;
  function pickRange(a,b) {
    const [from,to] = range(), before = from <= 0 && to >= buffer.length, whole = a <= 0 && b >= buffer.length;
    if (before) wholeLoop = repeating;
    if (!before || !whole) rememberRange();
    const at = live && !alternate ? position() : null;
    if (at == null) stopSample();
    if (!score.active) $("refEnd").dispatchEvent(new Event("change"));
    setBounds(a,b);
    repeating = whole ? wholeLoop : true;
    $("refLoop").setAttribute("aria-pressed",repeating);
    cursor = a/44100;
    // 聴きながら選んだ時は、止めずに続ける。
    if (at != null) playFrom(at*44100 >= a && at*44100 < b ? at : a/44100);
    else clockRef();
  }
  run("refMoment",()=>{
    const [a,b]=range();
    const center=Math.round(position()*44100);
    rememberRange();
    stopSample();
    $("refEnd").dispatchEvent(new Event("change"));
    const first=Math.max(a,center-88200),last=Math.min(b,center+44100);
    setBounds(first,last);
    $("momentRange").textContent = (first/44100).toFixed(2)+"〜"+(last/44100).toFixed(2)+"秒";
    fitReference();
    repeating=true;
    $("refLoop").setAttribute("aria-pressed","true");
    $("analyze").click();
    playFrom(first/44100);
  });
  click("refBack",()=>{
    const previous=previousRanges.pop();
    if(!previous) return;
    stopSample();
    $("refEnd").dispatchEvent(new Event("change"));
    setBounds(...previous.bounds);
    $("momentRange").textContent = "";
    repeating=previous.repeating;
    $("refLoop").setAttribute("aria-pressed",repeating);
    anchorRange=previous.anchorRange;
    alignWave();
    relocate(previous.cursor);
    $("refBack").hidden=!previousRanges.length;
    $("analyze").click();
  });
  $("refFull").onclick = () => {
    if (buffer) {
      pickRange(0,buffer.length);
      $("analyze").click();
    }
  };
  canvas.ondragover = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };
  canvas.ondrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const file = e.dataTransfer.files[0];
    if (file)
      $("refFile")
        .openAudio(file)
        .catch((e) => notice(e.message));
  };
  canvas.tabIndex = 0;
  canvas.setAttribute("aria-label", "試聴位置・左右キーで1秒移動");
  canvas.onkeydown = (e) => {
    if (!buffer) return;
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) $("listen").click();
    } else if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
      e.preventDefault();
      const [a, b] = range();
      relocate(
        clamp(
          position() + (e.key === "ArrowLeft" ? -1 : 1),
          a / 44100,
          (b - 1) / 44100,
        ),
      );
    }
  };
  desk.addEventListener("keydown", (e) => {
    // マウスで押したボタンの上に残ったSpaceは、もう一度押すのではなく、鳴らして止める。
    if (e.code === "Space" && e.target.tagName === "BUTTON" && !spacePlays(e))
      e.stopPropagation();
  });
  const stopSample = () => {
    if (alternate) return stop();
    compareTicket++;
    comparison = null;
    bandJob++;
    status.textContent = "";
    if ($("matchInfo")) {
      $("matchInfo").textContent = "";
      for (const id of ["compareA", "compareB"])
        $(id).setAttribute("aria-pressed", "false");
    }
    audition?.stop();
    audition = null;
    idle();
  };
  canvas.cleanup = () => {
    speed.reset();
    marks.dispose();
    unsubscribe();
    stopSample();
    task?.abort();
    wholeTask?.abort();
    beatObserver.disconnect();
    gainNode?.disconnect();
  };
  canvas.stopReference = stopSample;
  let harmonyRange, guessed;
  canvas.readHarmony = () => {
    if (canvas !== $("waveform") || !analysis?.harmony || !buffer) return [];
    try {
      if (range().join("/") !== harmonyRange) return [];
      const text = $("refHarmony").value.trim();
      return harmonySymbols(text);
    } catch { return []; }
  };
  const alternateButton = $("alternate");
  // 交互に聴く自分の側。選んだ小節、選んだ音のある小節、開いているクリップの順。
  function ownBars() {
    const bars = repeatSelection.range(), grid = model.grid, notes = bars ? [] : selectedNotes();
    if (bars) return bars;
    const at = tick => Math.max(p.start,Math.min(p.stop,p.start + tick*p.factor));
    if (notes.length > 1 && !p.reverse) {
      const first = Math.floor(grid.number(at(Math.min(...notes.map(n=>n.start)))));
      const last = Math.ceil(grid.number(at(Math.max(...notes.map(n=>n.start+1)))));
      if (last > first) return [first,last];
    }
    return [Math.floor(grid.number(p.start)),Math.ceil(grid.number(p.stop))];
  }
  lane.paintAlternate = () => {
    let selected = false;
    if (buffer) {
      try {
        const [a,b] = range();
        selected = a > 0 || b < buffer.length;
      } catch {}
    }
    marks.select(selected);
    // 右の欄では、範囲を選んでも外しても再生と音符の位置が動かないよう、段を出したままにする。
    const steady = !!buffer && lane.classList.contains("expanded"), hide = !selected && !steady;
    alternateButton.disabled = !selected && !alternate && !score.active;
    if (hide && alternateButton.hidden && !alternate) return;
    const [first,end] = ownBars(), last = end-1;
    const bars = first === last ? first : first + "〜" + last;
    const label = alternate ? (alternate.reference ? "参考曲" : "自分の曲") + "の番" : "";
    $("turnStatus").textContent = label;
    const text = alternate ? "交互を止める（今は" + label.slice(0,-2) + "）" : "自分の曲の" + bars + "小節と交互に聴く";
    if (alternateButton.hidden === hide && alternateButton.getAttribute("aria-label") === text) return;
    alternateButton.hidden = hide;
    alternateButton.setAttribute("aria-pressed", String(!!alternate));
    // 狭い時は小節の番号を畳む。
    const numbers = document.createElement("span");
    numbers.textContent = "の" + bars + "小節";
    alternateButton.replaceChildren(...(alternate ? [text] : ["自分の曲",numbers,"と交互に聴く"]));
    alternateButton.title = text;
    alternateButton.setAttribute("aria-label",text);
    fitReference();
  };
  run("alternate", () => {
    if (alternate) return stop();
    if (score.active) score.pick();
    repeatSelection.compared?.();
    takeRail.close();
    const savedTick = tick, savedPosition = position();
    const input = $("listening").inputPosition(), place = [ti,pi].join();
    stopSample();
    stop();
    alternate = {
      cancel() {
        alternate = null;
        stopSample();
        tick = savedTick;
        wakeClock();
        relocate(savedPosition);
        // Listening in turns must not move the place where the next note goes.
        if (place === [ti,pi].join()) $("listening").moveInput(input);
        else $("listening").followInput();
      },
      next() {
        this.reference = true;
        try {
          playFrom(null, this);
          displayPlayback();
        } catch (e) {
          stop();
          notice(e.message);
        }
      }
    };
    alternate.next();
  });
  $("refTone").onchange = () => {
    if (live) {
      const at = position();
      if (alternate) { audition.stop(); audition = null; idle(); }
      playFrom(at, alternate);
    }
  };
  // Pin the two boundaries in the time ruler.
  let anchorRange = null;
  function alignWave() {
    const pinned = anchorRange && !lane.classList.contains("expanded");
    const wave = canvas.parentElement;
    wave.style.width = pinned ? (anchorRange.stop-anchorRange.start)*barWidth/model.bar+"px" : "";
    wave.style.left = pinned ? (anchorRange.start*barWidth/model.bar-$("timeline").scrollLeft)+"px" : "";
    $("pinReference").setAttribute("aria-pressed", String(!!anchorRange));
    $("pinReference").textContent = anchorRange ? "そろえるのをやめる" : "クリップの長さにそろえる";
    $("pinReference").title = anchorRange
      ? "自曲 " + model.grid.number(anchorRange.start) + " 小節からの表示に対応"
      : "参考曲の波形を選択クリップの幅に合わせて表示";
  }
  lane.alignWave = alignWave;
  lane.resetSong = () => {
    stopSample();
    anchorRange = null;
    alignWave();
  };
  $("timeline").addEventListener("scroll", alignWave);
  click("pinReference", () => {
    anchorRange = anchorRange ? null : {start:p.start, stop:p.stop};
    alignWave();
    if (anchorRange) $("timeline").scrollLeft = anchorRange.start*barWidth/model.bar;
  });
  canvas.pauseReference = () => {
    if (alternate) return stop();
    if (!audition) return;
    const at = position();
    if (live && anchorRange) {
      const ratio = (at-live.a)/(live.b-live.a);
      tick = clamp(Math.round(anchorRange.start + ratio*(anchorRange.stop-anchorRange.start)),0,model.plan.end);
      wakeClock();
    }
    stopSample();
    relocate(at);
  };
  alignWave();

  let estimates = {},
    corrections = {},
    task,
    taps = [];
  let rhythm = referenceBeatState(), wholeTask;
  const grid = () => referenceGrid(rhythm.song, corrections);
  function showBeat() {
    const song = rhythm.song;
    $("refTempo").value = corrections.bpm ?? song?.bpm ?? "";
    $("beatOffset").value = corrections.offset ?? song?.offset ?? "";
    $("refBeats").value = corrections.meter ?? song?.meter ?? 4;
    $("refAccent").value = corrections.downbeat ?? song?.downbeat ?? 0;
    const metric = $("metrics").querySelector("[data-song-bpm]");
    if (metric) metric.textContent = song?.bpm ?? "—";
  }
  $("abortAnalysis").onclick = () => { task?.abort(); wholeTask?.abort(); };

  const beatObserver = new ResizeObserver(() => {
    if (canvas === $("waveform")) paintReference();
  });
  beatObserver.observe(canvas);
  function paintReference() {
    if (!buffer) return;
    if (score.active) {
      score.overview(g,canvas.width,canvas.height);
      drawBeats(0,buffer.length);
      return markChosen();
    }
    let bounds;
    try { bounds = range(); } catch { return; }
    const [a,b] = bounds;
    if (!analysis) return drawRaw(a,b);
    const seconds = (b - a) / 44100;
    g.clearRect(0, 0, 1100, 160);
    $("refTicks").replaceChildren();
    for (let i = 0; i <= 4; i++) {
      const stamp = document.createElement("span");
      stamp.textContent = time(a / 44100 + (seconds * i) / 4);
      $("refTicks").append(stamp);
    }
    g.fillStyle = "#68d9c7";
    analysis.envelope.forEach((v, i) =>
      g.fillRect((i * 1100) / 700, 80 - v * 76, 2, Math.max(1, v * 152)),
    );
    drawBeats(a,b);
  }
  function drawBeats(a,b) {
    const beat = grid();
    if (!beat) return;
    const {origin,step,meter,accent} = beat;
    const width = canvas.getBoundingClientRect().width;
    if (width*step/(b-a) < 12) return;
    g.save();
    g.fillStyle = getComputedStyle(canvas).getPropertyValue("--ink").trim();
    for (let i=Math.ceil((a-origin)/step); origin+i*step<b; i++) {
      g.globalAlpha = (i-accent)%meter === 0 ? 0.52 : 0.22;
      g.fillRect((origin+i*step-a)*canvas.width/(b-a),0,Math.max(1,canvas.width/width),canvas.height);
    }
    g.restore();
  }
  function setTempo(v) {
    if (v >= 20 && v <= 500) {
      $("refTempo").value = Math.round(v * 100) / 100;
      $("refTempo").oninput();
    }
  }
  click("tapTempo", () => {
    const now = performance.now();
    if (now - taps.at(-1) > 3000) taps = [];
    taps.push(now);
    if (taps.length > 8) taps.shift();
    if (taps.length >= 2)
      setTempo((60000 * (taps.length - 1)) / (now - taps[0]));
  });
  click("halfTempo", () => setTempo(+$("refTempo").value / 2));
  click("twiceTempo", () => setTempo(+$("refTempo").value * 2));
  let down;
  canvas.onpointerdown = (e) => {
    if (!buffer) return;
    try { range(); } catch (e) { return notice(e.message); }
    down = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  };
  function waveDrag(e) {
    const rect = canvas.getBoundingClientRect(), [a,b] = shown();
    const frame = x => Math.round(a + clamp((x-rect.left)/rect.width,0,1)*(b-a));
    const x = frame(down), y = frame(e.clientX);
    const drag = Math.abs(e.clientX-down)>4 && Math.abs(x-y)>441;
    return {x,drag,bounds:score.active && drag ? score.snap(x,y) : referenceBounds(x,y,buffer.length,grid(),e.altKey || !drag),
      pixel:v => (v-a)*rect.width/(b-a)};
  }
  canvas.onpointermove = (e) => {
    if (down == null) return;
    const {bounds:[a,b],pixel} = waveDrag(e), sel = $("refSelection");
    sel.hidden = false;
    sel.style.left = pixel(a)+"px";
    sel.style.width = pixel(b)-pixel(a)+"px";
  };
  canvas.onpointercancel = () => {
    down = null;
    markChosen();
  };
  // 選んだ小節の囲みは、MIDIの帯では選び直すまで残す。
  function markChosen() {
    const pick = score.active && buffer && score.selection(), sel = $("refSelection");
    sel.hidden = !pick;
    if (pick) { sel.style.left = pick[0]*100+"%"; sel.style.width = (pick[1]-pick[0])*100+"%"; }
  }
  canvas.onpointerup = async (e) => {
    markChosen();
    if (down == null || !buffer) return;
    const {x,drag,bounds} = waveDrag(e);
    down = null;
    if (drag) {
      pickRange(...bounds);
      try {
        await analyze();
      } catch (err) {
        notice(err.message);
      }
    } else if (!e.shiftKey) {
      relocate(x / 44100);
    } else {
      const bpm = +$("refTempo").value;
      $("beatOffset").value = (
        (x / 44100) %
        (bpm > 0 ? 60 / bpm : Infinity)
      ).toFixed(3);
      $("beatOffset").oninput();
    }
  };
  // 書き直した時だけ元の推定を出し、直していない時は、あやふやな小節だけを知らせる。
  function showGuess(harmony = analysis?.harmony) {
    if (!harmony) return $("guessInfo").textContent = "";
    const same = $("refHarmony").value.trim() === harmony.text;
    const unsure = (harmony.groups ?? []).flatMap((x,i) => x.margin < 0.04 ? [i+1] : []).join("、");
    $("guessInfo").textContent = !same ? "推定 "+harmony.text : unsure ? unsure+"小節目は不確か" : "";
  }
  function showCorrection() {
    $("correction").textContent = Object.keys(corrections).length
      ? "手修正中　" +
        Object.keys(corrections)
          .map((k) =>
            k === "meter"
              ? "拍数"
              : k === "downbeat"
                ? "強拍"
                : k === "harmony"
                  ? "コード"
                  : k === "root"
                    ? "基準音"
                    : k === "offset"
                      ? "拍位置"
                      : "BPM",
          )
          .join("・")
      : "";
  }
  for (const [id, k] of [
    ["refHarmony", "harmony"],
    ["beatOffset", "offset"],
    ["refBeats", "meter"],
    ["refAccent", "downbeat"],
    ["refTempo", "bpm"],
    ["refRoot", "root"],
  ]) {
    $(id).oninput = () => {
      corrections[k] = $(id).value;
      if (k === "harmony" && guessed && harmonyRange === guessed.a+"/"+guessed.b)
        Object.assign(guessed, {symbols:harmonySymbols($(id).value),text:$(id).value,corrected:true});
      paintReference();
      showCorrection();
      if (k === "harmony") showGuess();
    };
  }
  $("resetEstimate").onclick = () => {
    if (!analysis) return;
    corrections = {};
    showCorrection();
    $("refHarmony").value = analysis.harmony?.text ?? "";
    showGuess();
    showBeat();
    $("refRoot").value = analysis.root ?? "";
    paintReference();
  };
  $("similar").onclick = () => {
    if (!analysis) return notice("先に区間を解析してください");
    const bpm = Number($("refTempo").value);
    const distance = (r) =>
      Math.abs(Math.log((r.rms + 1e-6) / (analysis.rms + 1e-6))) +
      Math.abs(r.width - analysis.width) * 2 +
      (bpm > 0 && r.bpm > 0 ? Math.abs(Math.log(r.bpm / bpm)) * 3 : 0);
    list(distance);
    notice("音量・左右の差・判明したテンポが近い順です");
  };
  function nameChosen() {
    $("refManage").textContent = (fileName || "残した参考曲")+" ▾";
  }
  function list(distance) {
    marks.draw();
    fitReference();
    let query = $("searchRef").value.toLowerCase();
    const selected = $("refList").value;
    $("refList").replaceChildren(new Option(fileName || "保存済みの参考曲", ""));
    const shelf = $("refShelf");
    shelf.replaceChildren();
    let refs = Moments.all();
    lane.classList.toggle("hasMoments",refs.length > 0);
    if (typeof distance === "function")
      refs.sort((a, b) => distance(a) - distance(b));
    for (let ref of refs.filter((r) =>
      [r.name,r.rangeName,r.impression].join(" ").toLowerCase().includes(query),
    )) {
      const row = document.createElement("button");
      row.type = "button";
      row.title = ref.impression || ref.name;
      row.dataset.uuid = ref.uuid;
      if (ref.uuid === selected) row.setAttribute("aria-current","true");
      for (const value of [
        ref.name + (ref.rangeName ? "　" + ref.rangeName : ""),
        ref.bpm ? ref.bpm + " BPM" : "—",
        time((ref.b - ref.a) / 44100),
      ]) {
        const cell = document.createElement("span");
        cell.textContent = value;
        row.append(cell);
      }
      row.onclick = () => {
        picker.hidePopover();
        void thenHear(() => openMoment(ref.uuid));
      };
      shelf.append(row);
      $("refList").add(
        new Option(
          ref.name + "　" + (ref.rangeName ? ref.rangeName+"　" : "") + time(ref.a / 44100) + " – " + time(ref.b / 44100),
          ref.uuid,
        ),
      );
    }
    for (const ref of ReferenceScore.list().filter(r => r.name.toLowerCase().includes(query)).reverse()) {
      const row = document.createElement("button");
      row.type = "button";
      row.title = ref.name;
      row.dataset.score = ref.id;
      if (score.active && ref.id === scoreId) row.setAttribute("aria-current","true");
      for (const value of [ref.name,Math.round(ref.bpm*10)/10+" BPM",time(ref.length)]) {
        const cell = document.createElement("span");
        cell.textContent = value;
        row.append(cell);
      }
      row.onclick = () => {
        picker.hidePopover();
        void thenHear(() => openKept(ref.id));
      };
      shelf.prepend(row);
    }
    if (selected) {
      $("refList").value = selected;
      if ($("refList").selectedIndex<0) $("refList").selectedIndex=0;
    }
    nameChosen();
  }
  const openMoment = uuid => {
    lane.showDesk(true);
    if ($("searchRef").value) { $("searchRef").value = ""; list(); }
    $("refList").value = uuid;
    return $("refList").onchange();
  };
  async function openKept(id,spot) {
    lane.showDesk(true);
    try {
      if (!score.active || scoreId !== id) await openScore(await ReferenceScore.load(id));
      if (spot) score.go(spot.from,spot.to);
    } catch (e) { notice(e.message); }
  }
  lane.showDesk = on => {
    if (!on) {
      lane.classList.remove("deskRequested");
      stopSample();
    }
    lane.classList.toggle("deskAway",!on);
    if (on) lane.alignWave?.();
  };
  lane.references = () => [
    ...ReferenceScore.list().flatMap(r => [{id:r.id,title:r.name,medium:"midi",length:r.length,open:() => openKept(r.id)},
      // メモを付けた小節は、メモの言葉でも探せる。
      ...(r.spots ?? []).filter(s => s.note).map(s => ({id:r.id+"-"+s.from+"-"+s.to,title:r.name+"　"+s.note,medium:"midi",length:r.length,open:() => openKept(r.id,s)}))]),
    ...Moments.all().map(r => ({id:r.uuid,title:r.name+(r.rangeName ? "　"+r.rangeName : ""),medium:"audio",length:(r.b-r.a)/44100,open:() => openMoment(r.uuid)})),
  ];
  const unsubscribe = Moments.subscribe(ids => {
    if (canvas !== $("waveform")) return false;
    const previous=$("refList").value;
    list();
    if (previous.startsWith("legacy-") && ids[+previous.slice(7)])
      $("refList").value=ids[+previous.slice(7)];
  });
  list();
  $("searchRef").oninput = list;
  const memoryKey = () => "memory:" + $("title").value;
  $("useMemory").checked = localStorage.getItem(memoryKey()) === "1";
  $("useMemory").onchange = () => {
    searchTicket++;
    localStorage.setItem(memoryKey(), $("useMemory").checked ? "1" : "0");
    $("recommendations").replaceChildren();
  };
  let searchTicket = 0;
  click("recommend", async () => {
    const ticket = ++searchTicket;
    let results = $("recommendations");
    results.replaceChildren();
    if (!$("useMemory").checked)
      return notice("この曲では記録を使用していません");
    const target = tr;
    const rows = getList("preferences").filter(
      (x) =>
        x.kind === "本人の明言" ||
        (x.kind === "この曲限定" && x.project === $("title").value),
    );
    const negatives = getList("preferences").filter(
      (x) => x.kind === "反例" || x.kind === "否定",
    );
    const blocked = (r) => negatives.some((x) => x.text === r.text);

    const current = scoreProfile(model),
      distances = new Map();
    const key = memoryKey();
    for (const r of rows) {
      if (!r.archived || blocked(r)) continue;
      try {
        const saved = await personalRecords.getScore(r.uuid);
        if (
          ticket !== searchTicket ||
          !results.isConnected ||
          !$("useMemory").checked ||
          tr !== target ||
          memoryKey() !== key
        )
          return;
        if (saved)
          distances.set(
            r.uuid,
            scoreDistance(current, scoreProfile(parse(saved.text))),
          );
      } catch {
        continue;
      }
    }
    const metric = (r) =>
      4 * (distances.get(r.uuid) ?? 0.5) +
      Math.abs((r.bpm ?? 0) - model.plan.bpm) / 20 +
      (r.voice === tr.voice ? 0 : 2);
    for (const r of rows
      .filter((x) => x.mix && !blocked(x))
      .sort((a, b) => metric(a) - metric(b))
      .slice(0, 8)) {
      let row = document.createElement("p"),
        apply = document.createElement("button");
      row.textContent =
        r.text +
        "　出典 " +
        r.source +
        " ／ " +
        r.project +
        " ・ " +
        r.bpm +
        " BPM（差 " +
        Math.abs(r.bpm - model.plan.bpm) +
        "） ・ " +
        (r.voice === tr.voice ? "同じ内蔵音色" : "異なる内蔵音色") +
        "　";
      if (distances.has(r.uuid))
        row.append(
          "全曲の類似度 " +
            Math.round(100 * (1 - distances.get(r.uuid))) +
            "%（拍子・発音位置・音域・パート数・音数） ",
        );
      apply.textContent = "ミックスだけ比較";
      apply.onclick = () => {
        try {
          if (tr !== target || original !== null || !$("useMemory").checked)
            throw Error("比較先を選び直してください");
          let fresh = getList("preferences").find((x) => x.uuid === r.uuid);
          if (!fresh || fresh.text !== r.text || fresh.kind !== r.kind)
            throw Error("記録が変更されました。再検索してください");
          let changes = mixProposal(
            tr,
            r.mix,
            "記録 " + r.source + " ／ " + r.text,
          );
          if (!changes.length) return notice("同じミックス設定です");
          referencePanel(false);
          operate({
            method: "propose",
            base: revision,
            changes,
            preview: true,
          });
        } catch (e) {
          notice(e.message);
        }
      };
      row.append(apply);
      results.append(row);
    }
    if (!results.childElementCount)
      results.textContent =
        "使用可能な明言と設定の組み合わせがありません。";
  });
  function prefs() {
    drawPrefs();
    lane.classList.toggle("hasPrefs",$("prefs").childElementCount>0);
  }
  function drawPrefs() {
    searchTicket++;
    $("recommendations").replaceChildren();
    $("prefs").replaceChildren();
    let rows = getList("preferences");
    for (let r of rows.filter(
      (x) => x.kind !== "この曲限定" || x.project === $("title").value,
    )) {
      let line = document.createElement("p"),
        input = document.createElement("input");
      input.value = r.text;
      input.size = 35;
      line.append((r.kind === "本人の明言" ? "自分で伝えた好み" : r.kind) + " ・ " + r.source + "　", input);
      if (r.archived) {
        const listen = document.createElement("button");
        listen.textContent = "記録時の曲を試聴";
        listen.onclick = async () => {
          try {
            stopSample();
            stop();
            unlock();
            const id = compareTicket;
            const record = await personalRecords.getScore(r.uuid);
            if (!record) throw Error("記録時の版がありません");
            const plan = parse(record.text).plan;
            const tm = timeline(plan),
              from = record.start,
              to = Math.min(
                plan.end,
                Math.ceil(tm.tick(tm.seconds(from) + 30)),
              );
            const audio = await ctx.decodeAudioData(
              await request("audio/" + from + "/" + to, plan),
            );
            if (id !== compareTicket || canvas !== $("waveform")) return;
            if (typeof ChordPanel !== "undefined") ChordPanel.cancel();
            audition = ctx.createBufferSource();
            audition.buffer = audio;
            audition.connect(monitor());
            audition.start();
            notice("記録時の曲を試聴中　" + r.project);
          } catch (e) {
            notice(e.message);
          }
        };
        line.append(listen);
      }
      for (let action of ["修正", "明言に変更", "否定", "削除"]) {
        let b = document.createElement("button");
        b.textContent = action;
        b.onclick = () => {
          r.text = input.value;
          if (action === "否定") r.kind = "否定";
          if (action === "明言に変更") r.kind = "本人の明言";
          if (
            saveList(
              "preferences",
              rows.filter((x) => action !== "削除" || x !== r),
              rows,
            ) &&
            action === "削除" &&
            r.archived && !getList("preferences").some(x => x.uuid === r.uuid)
          ) {
            stopSample();
            personalRecords.deleteScore(r.uuid).catch((e) =>
              notice(e.message),
            );
          }
          prefs();
        };
        line.append(b);
      }
      $("prefs").append(line);
    }
  }
  prefs();
  click("addPref", async () => {
    if (!$("pref").value.trim()) return;
    const archived = $("rememberScore").checked,
      record = { id: crypto.randomUUID(), text: src, start: p.start };
    const item = {
      archived,
      kind: $("kind").value,
      uuid: record.id,
      mix: readMix(tr),
      voice: tr.voice,
      bpm: model.plan.bpm,
      text: $("pref").value,
      project: $("title").value,
      at: Date.now(),
      source: fileName
        ? fileName + " " + $("refStart").value + "–" + $("refEnd").value + "s"
        : $("title").value,
    };
    try {
      if (archived) await personalRecords.putScore(record);
      if (!saveList("preferences", [item, ...getList("preferences")])) {
        if (archived) await personalRecords.deleteScore(record.id);
        return;
      }
    } catch (e) {
      notice(e.message);
      return;
    }
    if (canvas !== $("waveform")) return;
    $("pref").value = "";
    prefs();
  });
  function drawRaw(a,b) {
    if (score.active) return paintReference();
    const samples=buffer.getChannelData(0);
    g.clearRect(0,0,canvas.width,canvas.height);
    g.fillStyle="#68d9c7";
    for (let i=0;i<canvas.width;i++) {
      const start=Math.floor(a+i*(b-a)/canvas.width);
      const end=Math.ceil(a+(i+1)*(b-a)/canvas.width);
      let peak=0;
      for(let k=start;k<end;k+=Math.max(1,Math.floor((end-start)/64)))
        peak=Math.max(peak,Math.abs(samples[k]));
      g.fillRect(i,80-peak*76,1,Math.max(1,152*peak));
    }
    drawBeats(a,b);
  }
  function setBounds(a, b) {
    $("momentRange").textContent = "";
    drawRaw(a,b);
    anchorRange = null;
    alignWave();
    for (const [id, frame] of [
      ["refStart", a],
      ["refEnd", b],
    ]) {
      const field = $(id);
      field.value = Number((frame / 44100).toFixed(3));
      field.dataset.frame = frame;
      field.oninput = () => delete field.dataset.frame;
    }
    lane.paintAlternate();
    if (!score.active) overview.draw([a,b]);
    marks.draw(...(score.active ? [0,buffer.length] : [a,b]));
    fitReference();
    if (score.active) { markChosen(); score.paint(true); }
  }
  function range() {
    if (!buffer) throw Error("素材を開いてください");
    const read = (id) => {
      const el = $(id),
        n = Number(el.dataset.frame);
      return Number.isFinite(n) &&
        Number(el.value) === Number((n / 44100).toFixed(3))
        ? n
        : Math.round(44100 * Number(el.value));
    };
    let a = read("refStart"),
      b = read("refEnd");
    if (Math.abs(b - buffer.length) < 23) b = buffer.length;
    if (!Number.isFinite(a+b) || a < 0 || b > buffer.length || a >= b)
      throw Error("区間の秒数を確認してください");
    return [a, b];
  }
  function run(id, fn) {
    click(id, async () => {
      try {
        await fn();
      } catch (e) {
        notice(e.message);
      }
    });
  }
  async function analyze(saved) {
    if (score.active && !score.ready) return;
    let [a, b] = range(),
      job = ++serial;
    analysis = null;
    drawRaw(a,b);
    $("metrics").textContent = "解析中…";
    $("abortAnalysis").hidden = false;
    $("analyze").hidden = true;
    if (task !== wholeTask) task?.abort();
    task = new AbortController();
    const whole = a === 0 && b === buffer.length;
    const version = loadId;
    const controller = task;
    if (whole) {
      wholeTask?.abort();
      wholeTask = controller;
      rhythm.begin(controller.signal);
    }
    let data;
    try {
      data = await analyzeClip(
        buffer,
        a,
        b,
        task.signal,
        undefined,
        $("analysisMode").value,
      );
    } catch (e) {
      if (serial === job && canvas === $("waveform")) {
        drawRaw(a,b);
        $("metrics").textContent = "原音のみ ・ 推定を利用できません　"+e.message;
        notice($("metrics").textContent);
        return;
      }
      return;
    } finally {
      if (serial === job && canvas === $("waveform")) {
        $("abortAnalysis").hidden = true;
        $("analyze").hidden = false;
      }
    }
    if (version !== loadId || canvas !== $("waveform")) return;
    if (whole && !saved?.excerptOnly && rhythm.accept(controller.signal,data)) {
      showBeat();
      if (serial !== job) paintReference();
    }
    if (serial !== job) return;
    analysis = data;
    const method = $("analysisMode").value;
    if (whole) estimates[method] = {
      algorithm: data.algorithm,
      bpm: data.bpm,
      root: data.root,
      confidence: data.confidence,
      offset: data.offset,
    };
    $("estimates").textContent = Object.values(estimates)
      .map(
        (x) => x.algorithm + "　" + (x.bpm ?? "—") + " BPM　" + x.offset + "秒",
      )
      .join(" ／ ");
    if (saved?.estimated?.harmony) data.harmony = saved.estimated.harmony;
    if (saved) guessed = null;
    else {
      const same = guessed?.a === a && guessed.b === b;
      const inside = guessed?.grid === JSON.stringify(grid()) && harmonyInside(guessed,a,b);
      if (inside) {
        const text = same ? guessed.text : inside.symbols.join(" | ");
        data.harmony = {...guessed.harmony,text:same ? guessed.harmony.text : text,offset:inside.offset,
          groups:guessed.harmony.groups.slice(inside.first,inside.last)};
        if (guessed.corrected) corrections.harmony = text;
        else delete corrections.harmony;
      }
    }
    harmonyRange = [a,b].join("/");
    $("refHarmony").value =
      (saved?.corrections ?? corrections).harmony ?? data.harmony?.text ?? "";
    showGuess(data.harmony);
    showBeat();
    showCorrection();

    $("refRoot").value = corrections.root ?? data.root ?? "";
    $("metrics").replaceChildren();
    for (const [k, v] of [
      ["RMS", (20 * Math.log10(data.rms || 1e-6)).toFixed(1) + " dBFS"],
      ["サイド", Math.round(100 * data.width) + "%"],
      ["推定BPM", rhythm.song?.bpm ?? "—"],
      ["基準音", data.root == null ? "—" : label(data.root)],
    ]) {
      const item = document.createElement("span"),
        value = document.createElement("b");
      item.append(k, value);
      if (k === "推定BPM") value.dataset.songBpm = "";
      value.textContent = v;
      $("metrics").append(item);
    }
    $("metrics").title = "基準音の相関 " +
      data.confidence.toFixed(2);
    paintReference();
    if ($("notice")) $("notice").textContent = "";
  }
  async function load(bytes, name, ref, version = ++loadId, decoded) {
    stopSample();
    serial++;
    task?.abort();
    let audio = decoded ?? await decodeNewAudio(bytes);
    if (audio.duration > 900) throw Error("15分を超える素材には未対応です");
    if (version !== loadId || canvas !== $("waveform")) return;
    estimates = ref?.songBeat ? {...ref.estimates} : {};
    $("estimates").textContent = "";
    $("analysisMode").value = ref?.method ?? "energy";
    wholeTask?.abort();
    rhythm = referenceBeatState(ref?.songBeat);
    corrections = {...(ref?.corrections ?? (ref ? {bpm:ref.bpm,root:ref.root} : {}))};
    // 前の版は、拍の開始を区間の頭から数えていた。
    if (ref && !ref.songBeat && corrections.offset != null)
      corrections.offset = +corrections.offset + (ref.a ?? 0)/44100;
    taps = [];
    canvas.onpointercancel();
    showBeat();
    if (previousRanges.length) {
      repeating=previousRanges[0].repeating;
      $("refLoop").setAttribute("aria-pressed",repeating);
    }
    previousRanges.length=0;
    guessed = null;
    $("refBack").hidden=true;
    $("momentRange").textContent = "";
    stopSample();
    if (!key || key !== ref?.key) speed.reset();
    marks.close();
    serial++;
    task?.abort();
    analysis = null;
    buffer = audio;
    if (!ref?.score) score.close();
    desk.classList.toggle("score",!!ref?.score);
    partMemory.restore(buffer, ref?.parts);
    key = ref?.key;
    fileName = name;
    setBounds(ref?.a ?? 0, ref?.b ?? audio.length);
    if (!ref) $("refList").value = "";
    $("impression").value = ref?.impression ?? "";
    desk.classList.add("loaded");
    lane.classList.remove("idle");
    $("refTrack").textContent = (ref?.score ? "" : "原音　")+fileName;
    // 保存する前でも、開いている曲の名前が一覧に出る。
    $("refList").options[0].textContent = fileName;
    nameChosen();
    $("refTrack").title = fileName;
    $("refHint").hidden = true;
    $("listen").disabled = false;
    idle();
    if (!rhythm.song && (ref?.a || (ref?.b ?? audio.length) !== audio.length)) {
      const controller = wholeTask = new AbortController();
      rhythm.begin(controller.signal);
      analyzeClip(audio,0,audio.length,controller.signal,undefined,$("analysisMode").value)
        .then(data => {
          if (version !== loadId || canvas !== $("waveform") || !rhythm.accept(controller.signal,data)) return;
          showBeat();
          paintReference();
        }, () => {}); // Keep free selection if full analysis fails.
    }
    if (decoded) {
      drawRaw(...range());
      $("metrics").textContent = "";
      return;
    }
    await analyze(ref);
  }

  // 欄がピアノロールに重なる並びでだけ、置いた音が見えるように閉じる。右の欄なら、開いたまま続けられる。
  function makeRoom() {
    const {classList:shown} = document.body;
    if (shown.contains("refAbove") || !shown.contains("sideRail")) referencePanel(false);
  }
  function commitMelody(score, suffix, keep) {
    if (!keep) stopSample();
    if (!update(score.text)) return false;
    select(score.index,model.tracks[score.index].places.findIndex(q => q.name === score.name));
    notice(score.message+suffix);
    return true;
  }
  const partMemory = setupParts(() => buffer, range, run, stopSample, monitor, commitMelody);
  $("refFile").insertMelody = async (file,target,at,region) => {
    if (showA) return msg("編集できる曲に切り替えてください");
    const before = model, identity = songIdentity, version = ++loadId, size = step();
    const controller = new AbortController(), signal = controller.signal;
    const progress = document.createElement("dialog");
    progress.innerHTML = '<p role="status"></p><progress max="3"></progress> <button>中止</button>';
    document.body.append(progress);
    const report = (value,text) => {
      progress.querySelector("progress").value = value;
      progress.querySelector("p").textContent = text;
    };
    const cancel = () => { controller.abort(); progress.remove(); };
    progress.oncancel = progress.querySelector("button").onclick = cancel;
    const current = () => {
      if (signal.aborted) return false;
      if (before !== model || identity !== songIdentity || showA || version !== loadId || !canvas.isConnected)
        throw Error("曲か参考曲が変わりました。もう一度お試しください");
      return true;
    };
    let suffix = "";
    try {
      report(0,"録音を読み込んでいます");
      progress.showModal();
      let audio;
      if (region) {
        let bytes;
        try { bytes=await request("asset/"+region.id,{}); }
        catch { throw Error("帯の音声素材が見つかりません"); }
        audio=melodyRange(await decodeNewAudio(bytes),region);
      } else audio=await decodeNewAudio(await file.arrayBuffer());
      if (!current()) return;
      if (audio.duration > 900) throw Error("15分以内の録音を選んでください");
      const end = region ? audio.length : melodyEnd(audio.length);
      const frames = region ? AudioClips.frames(region) : audio.length;
      if (frames > melodyEnd(frames)) suffix = "（先頭60秒のみ）";
      report(1,"旋律を聴き取っています"+suffix);
      const result = await analyzeClip(audio,0,end,signal,null,"melody");
      if (!current()) return;
      if (region) {
        let bpm=null;
        if (onlyRecording(before,region)) {
          report(2,"拍を調べています"+suffix);
          bpm=(await analyzeClip(audio,0,end,signal)).bpm;
          if (!current()) return;
        }
        const score=melodyScore(before,target,at,size,result.notes,bpm,result.polyphonic,region);
        return commitMelody(score,suffix+"。録音を消すには帯を選んで "+(commandLabel("delete") || "右クリックから削除"));
      }
      report(2,"拍を調べています"+suffix);
      const beat = await analyzeClip(audio,0,end,signal);
      if (!current()) return;
      const score = melodyScore(before,target,at,size,result.notes,beat.bpm,result.polyphonic);
      parse(score.text);
      report(3,"参考曲に残しています"+suffix);
      // 録音を残せなくても、聴き取った旋律は曲へ入れる。
      let kept = false;
      try {
        const id = await storeAudio(audio);
        if (!current()) return;
        const {bpm,offset,meter,downbeat} = beat;
        await load(null,file.name,{key:id,songBeat:{bpm,offset,meter,downbeat},a:0,b:end},version,audio);
        if (!current()) return;
        analysis = beat;
        $("refRoot").value = beat.root ?? "";
        $("refHarmony").value = "";
        paintReference();
        kept = await saveRange(true);
      } catch {}
      if (current()) commitMelody(score,suffix+(kept ? "" : "。録音は参考曲に残せませんでした"));
    } catch (error) {
      if (!signal.aborted) notice(error.message+suffix);
    } finally {
      progress.remove();
    }
  };
  // 開けた時だけ、右の欄を参考に替える。自分の曲の並びと編集欄は動かさない。
  function revealReference() {
    lane.showDesk(true);
    if (!document.body.classList.contains("refAbove")) ViewMenu.showReference();
    // 開けたら、前に失敗した時の知らせを残さない。
    if ($("status").dataset.level === "Error") logStatus("「"+$("refTrack").textContent+"」を開きました");
  }
  async function openScore(ref) {
    const ready = score.open(ref);
    if (alternate) stop();
    const version = ++loadId;
    await load(null,ref.name,{score:true,songBeat:ready.beat,a:0,b:ready.buffer.length},version,ready.buffer);
    if (version !== loadId) return;
    scoreId = ref.id;
    ready.show();
    setBounds(0,buffer.length);
    revealReference();
    list();
  }
  let scoreId;
  // 開いた参考曲は、続けてSpaceで聴ける。待つ間に自分の曲を鳴らしたり、ほかを触っていれば、そのまま。
  async function thenHear(open) {
    const from = document.activeElement;
    await open();
    if (!playing && !$("listen").disabled && [from,document.body].includes(document.activeElement)) $("listen").focus({preventScroll:true});
  }
  $("refFile").openAudio = (f, action) => thenHear(() => openReference(f, action));
  async function openReference(f, action) {
    if (ReferenceScore.midi(f)) {
      const source = await ReferenceScore.read(f);
      if (!source) return;
      const name = f.name.replace(/\.[^.]+$/,"");
      parse(source);
      return openScore({name,source,id:await ReferenceScore.keep(name,source)});
    }
    if (alternate) stop();
    const version = ++loadId;
    const bytes = await f.arrayBuffer();
    if (version !== loadId || canvas !== $("waveform")) return;
    await load(bytes, f.name, undefined, version);
    if (version !== loadId) return;
    revealReference();
    if (canvas !== $("waveform")) return;
    if (action === "chords") {
      page("rhythm");
      $("refGuess").click();
    }
    if (action === "library") $("saveRef").click();
    if (["parts", "pitch", "detail"].includes(action)) {
      $("partTools").open = true;
      $("partTools").scrollIntoView();
      $("extractParts").click();
    }
  }
  $("refFile").onchange = async (e) => {
    const f = e.target.files[0];
    try {
      if (f) await $("refFile").openAudio(f);
    } catch (e) {
      const text = "「"+f.name+"」"+e.message;
      msg(text,"Error");
      callout.show(text,undefined,{label:"別のファイルを選ぶ",run:() => $("refFile").click()});
    } finally { $("refFile").value = ""; }
  };
  const selectedRef = () =>
    Moments.all().find((r) => r.uuid === $("refList").value);
  $("refList").onchange = async () => {
    try {
      let ref = selectedRef();
      if (ref) {
        const version = ++loadId;
        stopSample();
        ref = await Moments.open(ref);
        let bytes, warning;
        try { bytes = await request("asset/" + ref.key, {}); }
        catch (error) {
          if (!ref.excerpt) throw error;
          try { bytes = await Moments.audio(ref.uuid); } catch { throw error; }
          warning = Moments.rebase(ref);
          ref.excerptOnly=true;
        }
        if (version === loadId && canvas === $("waveform")) {
          await load(bytes, ref.name, ref, version);
          if (warning && version===loadId && canvas.isConnected) notice(warning);
        }
      }
    } catch (e) {
      notice(e.message);
    }
  };
  for (let id of ["refStart", "refEnd"])
    $(id).onchange = () => {
      anchorRange = null;
      alignWave();
      stopSample();
      lane.paintAlternate();
      analysis = null;
      serial++;
      if (task !== wholeTask) task?.abort();
      // The song estimates remain valid across range changes.
      $("abortAnalysis").hidden = true;
      $("analyze").hidden = false;
      $("metrics").textContent = "区間変更 · 未解析";
      g.clearRect(0, 0, 1100, 160);
      $("refTicks").replaceChildren();
    };
  $("analysisMode").onchange = () => analyze().catch((e) => notice(e.message));
  run("analyze", () => analyze());
  run("stopRef", stopSample);
  run("listen", () => {
    // 音が出来る前に押したら、出来た時に鳴らす。
    if (score.active && !score.ready) { wanted = {at:position()}; return; }
    if (alternate) stop();
    if (live) {
      const at = position();
      stopSample();
      relocate(at);
    } else playFrom(cursor);
  });
  $("compareMode").onchange = stopSample;
  for (const side of ["A", "B"])
    run("compare" + side, async () => {
      if (comparison) {
        comparison(side);
        return;
      }
      const [a, b] = range(),
        plan = model.plan,
        tm = timeline(plan),
        from = Math.floor(tick);
      const to = Math.min(
        plan.end,
        Math.ceil(tm.tick(tm.seconds(from) + Math.min(30, (b - a) / 44100))),
      );
      if (to <= from) throw Error("曲の再生位置を確認してください");
      stopSample();
      stop();
      unlock();
      const ticket = compareTicket,
        mode = $("compareMode").value;
      const rendered = await new OfflineAudioContext(
        2,
        1,
        44100,
      ).decodeAudioData(await request("audio/" + from + "/" + to, plan));
      const size = Math.min(b - a, rendered.length, 30 * 44100);
      if (size < 4410) throw Error("比較には0.1秒以上必要です");
      async function isolate(src, start) {
        const offline = new OfflineAudioContext(2, size, 44100),
          source = offline.createBufferSource();
        source.buffer = src;
        filtered(source, mode).connect(offline.destination);
        source.start(0, start / 44100);
        const audio = await offline.startRendering(),
          l = audio.getChannelData(0),
          r = audio.getChannelData(1);
        let power = 0;
        for (let i = 0; i < size; i++) {
          if (mode === "mid" || mode === "side")
            l[i] = r[i] = (l[i] + (mode === "mid" ? 1 : -1) * r[i]) / 2;
          const fade = Math.min(1, i / 220, (size - 1 - i) / 220);
          l[i] *= fade;
          r[i] *= fade;
          power += l[i] ** 2 + r[i] ** 2;
        }
        return { audio, rms: Math.sqrt(power / (2 * size)) };
      }
      const pair = await Promise.all([
        isolate(buffer, a),
        isolate(rendered, 0),
      ]);
      if (ticket !== compareTicket || canvas !== $("waveform")) return;
      const level = Math.min(...pair.map((x) => x.rms));
      if (level < 1e-6) throw Error("比較区間か選択帯域が無音です");
      const nodes = pair.map(({ audio, rms }) => {
        const node = ctx.createBufferSource(),
          gain = ctx.createGain();
        node.buffer = audio;
        node.loop = true;
        gain.gain.value = 0;
        node.connect(gain).connect(monitor());
        return { node, gain, factor: level / rms };
      });
      const when = ctx.currentTime + 0.03;
      if (typeof ChordPanel !== "undefined") ChordPanel.cancel();
      nodes.forEach((x) => x.node.start(when));
      audition = { stop: () => nodes.forEach((x) => x.node.stop()) };
      comparison = (choice) => {
        nodes.forEach(({ gain, factor }, i) =>
          gain.gain.setTargetAtTime(
            choice === "AB"[i] ? factor : 0,
            ctx.currentTime,
            0.005,
          ),
        );
        for (const side of ["A", "B"])
          $("compare" + side).setAttribute(
            "aria-pressed",
            String(side === choice),
          );
        $("matchInfo").textContent =
          choice +
          " 再生中　" +
          (size / 44100).toFixed(2) +
          "秒　RMS一致　補正 A/B " +
          nodes.map((x) => (20 * Math.log10(x.factor)).toFixed(1)).join(" / ") +
          " dB";
      };
      comparison(side);
    });
  run("saveRef", () => saveRange(false));
  async function saveRange(quick) {
    const [a, b] = range();
    if (!analysis && !quick) throw Error("「調べ直す」を押してから登録してください");
    const source=buffer, version=loadId;
    const data=analysis ?? {};
    const item = {
      key,
      name: fileName,
      a,
      b,
      impression: $("impression").value,
      bpm: $("refTempo").value,
      root: $("refRoot").value,
      parts: partMemory.snapshot(buffer, a, b),
      songBeat: rhythm.song,
      corrections: { ...corrections },
      method: $("analysisMode").value,
      estimates,
      estimated: {
        harmony: data.harmony,
        root: data.root,
        bpm: data.bpm,
        offset: data.offset,
        algorithm: data.algorithm,
        confidence: data.confidence,
      },
      profile: data.profile,
      rms: data.rms,
      width: data.width,
    };
    item.key ??= await storeAudio(source);
    if (source===buffer && version===loadId) key=item.key;
    const existing=quick && Moments.all().find(r=>r.key===item.key && r.a===a && r.b===b);
    const saved=existing || await Moments.keep(item);
    if (!quick) notice("原音の位置と区間を登録しました");
    if (source===buffer && version===loadId && canvas.isConnected) return saved;
    notice("範囲を残しました");
  }
  run("deleteRef", async () => {
    if (score.active && scoreId) {
      await ReferenceScore.remove(scoreId);
      return list();
    }
    const ref=selectedRef();
    if (ref) await Moments.remove(ref);
  });
  run("refGuess", guessHarmony);
  async function guessHarmony() {
    const [a, b] = range(),
      bpm = Number($("refTempo").value);
    if (!analysis || bpm < 30 || bpm > 300)
      throw Error("区間を解析してBPMを30〜300で指定してください");

    const beats = +$("refBeats").value,
      accent = +$("refAccent").value;
    if (
      !Number.isInteger(beats) ||
      beats < 1 ||
      beats > 12 ||
      !Number.isInteger(accent) ||
      accent < 0 ||
      accent >= beats
    )
      throw Error("拍数と強拍位置を確認してください");
    const beat = grid();
    if (!beat) throw Error("拍の開始を確認してください");
    const {offset,bar} = referenceBar(a,beat);
    if (
      !Number.isFinite(offset) ||
      offset < 0 ||
      offset >= b - a ||
      b - a - offset > 256 * bar
    )
      throw Error("拍位置を確認し、256小節以内にしてください");
    const base = analysis;
    const groups = await analyzeClip(buffer, a, b, task.signal, {
      bar,
      offset,
    });
    if (analysis !== base || canvas !== $("waveform")) return;
    if (!groups.length) throw Error("解析区間が短すぎます");
    const text = groups.map((x) => x.symbol).join(" | ");
    harmonyRange = [a,b].join("/");
    analysis.harmony = {
      text,
      groups,
      bpm,
      offset,
      bar,
      algorithm: "chroma-triads/1",
    };
    $("refHarmony").value = corrections.harmony ?? text;
    showGuess(analysis.harmony);
    const shown = $("refHarmony").value;
    guessed = {a,b,from:a+offset,bar,grid:JSON.stringify(beat),harmony:analysis.harmony,text:shown,
      symbols:harmonySymbols(shown),corrected:corrections.harmony != null};
    notice("");
  }
  const bankMenu = $("refBank"),
    partsMenu = ["refHigh", "refMid", "refLow"].map($),
    status = $("refBandStatus");
  let cachedBand,
    bandJob = 0;
  function setVoices() {
    const bank = bankMenu.selectedOptions[0]?.bank;
    if (!bank) return;
    for (const [i, menu] of partsMenu.entries()) {
      menu.replaceChildren();
      for (const [idx, item] of bank.presets.entries()) {
        const opt = new Option(
          item.name + " · " + item.bank + "/" + item.program,
          idx,
        );
        menu.add(opt);
        if (item.bank === 0 && item.program === [73, 71, 4][i])
          menu.value = idx;
      }
    }
  }
  bankMenu.onchange = setVoices;
  soundBanks()
    .then((banks) => {
      if (bankMenu !== $("refBank")) return;
      for (const bank of banks) {
        const option = new Option(bank.name || bank.id, bank.id);
        option.bank = bank;
        bankMenu.add(option);
        if (bank.name === "GeneralUser GS") bankMenu.value = bank.id;
      }
      if (!banks.length)
        status.textContent = "「音源」でSF2を読み込んでください";
      setVoices();
    })
    .catch((e) => (status.textContent = e.message));
  const stopBand = () => {
    bandJob++;
    stopSample();
    status.textContent = "";
  };
  $("bandStop").onclick = stopBand;
  for (const action of ["bandPlay", "bandSave", "bandEdit"])
    $(action).onclick = async () => {
      try {
        if (action === "bandEdit" && original !== null)
          throw Error("現在の比較を終了してから開いてください");
        if (!analysis) throw Error("参考曲と範囲を選び、「調べ直す」を押してください");
        const bank = bankMenu.selectedOptions[0]?.bank;
        if (!bank) throw Error("音源でSF2を読み込んでください");
        const base = revision;
        stopSample();
        if (action === "bandPlay") unlock();
        const ticket = ++bandJob,
          origin = analysis;
        const settings = () =>
          [
            bankMenu,
            $("refTempo"),
            $("refBeats"),
            $("refAccent"),
            $("beatOffset"),
            ...partsMenu,
          ]
            .map((el) => el.value)
            .join("/");
        const signature = settings(),
          valid = () =>
            ticket === bandJob &&
            origin === analysis &&
            canvas === $("waveform") &&
            signature === settings() &&
            lane.isConnected;
        if (
          !cachedBand ||
          cachedBand.origin !== origin ||
          cachedBand.signature !== signature
        ) {
          status.textContent = "コードを解析中…";
          await guessHarmony();
          if (!valid()) return;
          if ($("refHarmony").value !== origin.harmony.text)
            throw Error("手修正した進行は「進行を追加」で取り込めます");
          status.textContent = "楽器を準備中…";
          const source = await referenceScore(
            origin.harmony,
            +$("refBeats").value,
            bank,
            partsMenu.map((m) => bank.presets[+m.value]),
            valid,
          );
          if (!valid()) return;
          cachedBand = { origin, signature, source };
        }
        if ($("refHarmony").value !== origin.harmony.text)
          throw Error("手修正した進行は「進行を追加」で取り込めます");
        const score = cachedBand.source;
        status.textContent = origin.harmony.groups.length + " 小節";
        if (action === "bandSave") {
          download(
            score,
            ".theo",
            fileName.replace(/\.[^.]+$/, "") + "_voices",
          );
          return;
        }
        if (action === "bandEdit") {
          if (base !== revision || original !== null)
            throw Error("曲が変わりました");
          operate({
            method: "propose",
            base,
            preview: true,
            changes: [
              {
                line: 1,
                before: src.split("\n"),
                after: score.split("\n"),
                purpose: "参考曲のコードを3声に分ける",
              },
            ],
          });
          seek(0);
          finishPanelEdit();
          return;
        }
        const clip = await ctx.decodeAudioData(
          await request("wav", parse(score).plan),
        );
        if (!valid()) return;
        const node = ctx.createBufferSource();
        node.buffer = clip;
        node.connect(monitor());
        if (typeof ChordPanel !== "undefined") ChordPanel.cancel();
        audition = node;
        status.textContent = "試聴中";
        node.onended = () => {
          if (audition === node) audition = null;
          if (ticket === bandJob) status.textContent = "";
        };
        node.start();
      } catch (e) {
        status.textContent = e.message;
      }
    };
  run("bringHarmony", () => {
    const text = $("refHarmony").value.trim();
    if (!text || /[{}\n\r]/.test(text)) throw Error("コードを入力してください");
    if (showA) throw Error("編集できる曲に切り替えてください");
    const score = harmonyScore(model,tr,Math.floor(tick),text,+$("refTempo").value);
    if (!commitMelody(score,"",true)) return;
    // 置いた和音が見えて、刻みをそのまま選び直せるようにする。
    makeRoom();
    for (const n of gridNotes) noteGroup.add(noteKey(n));
    selected = [...noteGroup].at(-1);
    draw(true);
  });
  run("bringTempo", () => {
    if (!$("refTempo").value) throw Error("BPMを入力してください");
    $("tempo").value = $("refTempo").value;
    $("tempo").onchange();
    // 続けてコードも推定できるように、開いたままにする。
    if (+$("tempo").value === +$("refTempo").value) notice("この曲を "+$("refTempo").value+" BPM にしました");
  });
  run("zones", samplerPanel);
  for (let id of ["bringSample", "bringAudio"])
    run(id, async () => {
      let [a, b] = range(),
        target = tr,
        at = Math.floor(tick);
      if (id === "bringSample" && (!$("refRoot").value || b - a > 5292000))
        throw Error("基準音を指定し、120秒以内の範囲を選択してください");
      key ??= await storeAudio(buffer);
      if (target !== tr) throw Error("トラックを選び直してください");
      let text =
        id === "bringSample"
          ? zoneText({
              id: key,
              root: $("refRoot").value,
              low: 0,
              high: 127,
              min: 1,
              max: 127,
              offset: a,
              length: b - a,
              attack: 3,
              release: 35,
              repeat: false,
            })
          : regionText({
              id: key,
              start: at,
              offset: a,
              length: b - a,
              fade_in: 0,
              fade_out: 0,
              reverse: false,
            });
      const hint = await mediaHint(key, buffer, fileName);
      if (target !== tr) throw Error("トラックを選び直してください");
      if (edit((l) => l.splice(tr.end, 0, hint, "  " + text))) {
        stopSample();
        if (id === "bringSample") {
          samplerPanel();
          if ($("studio").classList.contains("board")) revealTile("サンプラー");
        } else makeRoom();
      } else notice($("status").textContent);
    });
}

function setupParts(getAudio, range, run, stopSample, monitor, commitMelody) {
  let controller,
    cache,
    pcm,
    job = 0;
  const box = $("partResults"),
    status = $("partStatus"),
    choice = $("partChoice"),
    note = $("partNote");
  const edits = new WeakMap();
  const defaultLabels = Array.from(choice.options, (x) => x.text);
  const options = $("modelOptions"),
    picker = $("partModel"),
    gpu = $("gpuParts");
  let savedModel;
  $("partMethod").onchange = () => {
    options.hidden = $("partMethod").value !== "onnx";
  };
  picker.onchange = () => {
    savedModel = null;
    reset();
  };
  gpu.onchange = reset;
  async function separate(buffer, a, end, file, signal) {
    if (!file || file.size > 256000000)
      throw Error("256MB以内のONNXモデルを選択してください");
    const id = crypto.randomUUID().replaceAll("-", ""),
      frames = end - a;
    const body = new Blob([
      new Uint32Array([file.size, frames, +gpu.checked]),
      file,
      buffer.getChannelData(0).subarray(a, end),
      buffer
        .getChannelData(Math.min(1, buffer.numberOfChannels - 1))
        .subarray(a, end),
    ]);
    signal.addEventListener(
      "abort",
      () => fetch("/separate/stop/" + id, { method: "POST" }).catch(() => {}),
      { once: true },
    );
    const res = await fetch("/separate/start/" + id, {
      method: "POST",
      body,
      signal,
    });
    if (!res.ok) throw Error(await res.text());
    const bytes = await res.arrayBuffer(),
      offset = 4 + new DataView(bytes).getUint32(0, true);
    const info = JSON.parse(new TextDecoder().decode(bytes.slice(4, offset)));
    if (savedModel && info.sha !== savedModel.sha)
      throw Error(
        "登録したモデルと異なります。新しいモデルを選び直してください",
      );
    const values = new Float32Array(bytes.slice(offset));
    if (values.length !== info.labels.length * 2 * frames)
      throw Error("ONNX出力サイズが不正です");
    return {
      modelInfo: { ...info, name: file.name },
      parts: info.labels.map((_, i) =>
        [0, 1].map((ch) => {
          const start = (i * 2 + ch) * frames;
          return values.subarray(start, start + frames);
        }),
      ),
    };
  }
  const fields = ["start", "end", "pitch", "vel"].map((key, i) => {
    const input = document.createElement("input");
    input.type = "number";
    input.step = i < 2 ? "0.001" : "1";
    input.style.width = "85px";
    $("partEdit").append(["開始秒", "終了秒", "音高", "強さ"][i], input);
    return input;
  });
  function reset() {
    controller?.abort();
    job++;
    box.hidden = true;
    status.textContent = "";
    pcm = null;
  }
  for (const id of ["refStart", "refEnd", "refFile", "refList", "partMethod"])
    $(id).addEventListener("change", reset);

  run("cancelParts", reset);
  run("silencePart", stopSample);
  function active() {
    const [a, b] = range();
    if (
      !cache ||
      !pcm ||
      cache.buffer !== getAudio() ||
      cache.a !== a ||
      cache.b !== b
    )
      throw Error("「調べ直す」を押してください");
  }
  function selectNote() {
    const item = cache.corrected[note.selectedIndex];
    if (!item) return;
    fields.forEach(
      (field, i) =>
        (field.value =
          i < 2
            ? ((i ? item.end : item.start) / 44100).toFixed(5)
            : i === 2
              ? item.pitch
              : item.vel),
    );
  }
  note.onchange = selectNote;
  function showNote(i) {
    const item = cache.corrected[i];
    note.options[i].text =
      (item === cache.notes[i] ? "" : "修正済 ") +
      (item.start / 44100).toFixed(2) +
      "s · " +
      label(item.pitch) +
      " · 強さ " +
      item.vel +
      " · 推定時のピーク比 " +
      Math.round(100 * item.confidence) +
      "%";
  }
  choice.onchange = () => {
    const [l, r] = cache.parts[choice.selectedIndex];
    pcm = new AudioBuffer({
      length: l.length,
      numberOfChannels: 2,
      sampleRate: 44100,
    });
    pcm.copyToChannel(l, 0);
    pcm.copyToChannel(r, 1);
    const canvas = $("partWave"),
      g = canvas.getContext("2d");
    g.clearRect(0, 0, 600, 80);
    g.fillStyle = getComputedStyle(choice).color;
    for (let x = 0; x < 600; x++) {
      let peak = 0;
      for (
        let i = Math.floor((x * l.length) / 600);
        i < ((x + 1) * l.length) / 600;
        i++
      )
        peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
      g.fillRect(x, 40 - peak * 40, 1, Math.max(1, peak * 80));
    }
  };
  run("extractParts", async () => {
    const method = $("partMethod").value;
    const [a, b] = range(),
      buffer = getAudio(),
      end = a + melodyEnd(b-a);
    reset();
    const ticket = job;
    status.textContent = "周波数と発音位置を解析中…";
    controller = new AbortController();
    if (
      !cache ||
      cache.method !== method ||
      (method === "onnx" &&
        (cache.file !== picker.files[0] || cache.gpu !== gpu.checked)) ||
      cache.buffer !== buffer ||
      cache.a !== a ||
      cache.b !== b
    ) {
      if (method === "onnx") {
        if (!picker.files[0]) throw Error("分離に使うONNXモデルを選んでください。モデルがない場合は内蔵の分離方法を選べます。");
        const check = await fetch("/separate/check-worker", { method: "POST" })
          .catch(() => { throw Error("分離の準備を確認できません。もう一度お試しください。"); });
        if (ticket !== job || controller.signal.aborted) return;
        if (!check.ok) throw Error(await check.text());
      }
      const result = await analyzeClip(
        buffer,
        a,
        end,
        controller.signal,
        null,
        method === "onnx" ? "parts" : method,
      );
      if (ticket !== job) return;
      if (method === "onnx") {
        status.textContent = "ONNXモデルで分離中…";
        Object.assign(
          result,
          await separate(buffer, a, end, picker.files[0], controller.signal),
        );
      }
      if (ticket !== job || !box.isConnected || buffer !== getAudio()) return;
      const changes = edits.get(buffer) ?? new Map();
      edits.set(buffer, changes);
      cache = {
        method,
        file: picker.files[0],
        gpu: gpu.checked,
        ...result,
        a,
        b,
        buffer,
        changes,
        corrected: result.notes.map(
          (n) => changes.get(a + ":" + end + ":" + n.start) ?? n,
        ),
      };
    }
    choice.replaceChildren(
      ...(cache.modelInfo?.labels ?? defaultLabels).map((x) => new Option(x)),
    );
    box.hidden = false;
    status.textContent =
      (cache.modelInfo
        ? [
            cache.modelInfo.name,
            "v" + cache.modelInfo.version,
            cache.modelInfo.provider,
            cache.modelInfo.sha.slice(0, 10),
          ].join(" ") + " · "
        : "") +
      $("partMethod").selectedOptions[0].textContent +
      " · " +
      ((end - a) / 44100).toFixed(2) +
      "秒 · " +
      cache.notes.length +
      " 音候補";
    $("partSections").textContent =
      "調の候補 " +
      cache.keys
        .map((k) => Math.round(k.time / 44100) + "s " + k.key)
        .join(" ／ ") +
      "　変化点候補 " +
      cache.sections
        .filter((s) => s.change)
        .map(
          (s) =>
            (s.time / 44100).toFixed(1) +
            "s (" +
            Math.round(s.db) +
            " dB、重心 " +
            Math.round(s.hz) +
            " Hz)",
        )
        .join("、");
    note.replaceChildren();
    cache.notes.forEach((_, i) => {
      note.add(new Option("", i));
      showNote(i);
    });
    for (const id of ["fixPart", "restorePart", "partMidi"])
      $(id).disabled = !cache.notes.length;
    selectNote();
    choice.onchange();
  });
  run("soloPart", () => {
    active();
    stopSample();
    stop();
    unlock();
    if (typeof ChordPanel !== "undefined") ChordPanel.cancel();
    audition = ctx.createBufferSource();
    audition.buffer = pcm;
    audition.connect(monitor());
    audition.start();
  });
  run("savePart", () => {
    active();
    download(encode(pcm), "-part-" + (choice.selectedIndex + 1) + ".wav");
  });
  for (const id of ["fixPart", "restorePart"])
    run(id, () => {
      active();
      const i = note.selectedIndex,
        original = cache.notes[i];
      let next = original;
      if (id === "fixPart") {
        const [a, b, pitch, vel] = fields.map((f) => f.valueAsNumber);
        const start = Math.round(a * 44100),
          end = Math.round(b * 44100);
        if (!(
          start >= 0 &&
          start < end &&
          end <= pcm.length &&
          Number.isInteger(pitch) &&
          pitch >= 0 &&
          pitch < 128 &&
          Number.isInteger(vel) &&
          vel > 0 &&
          vel <= 127
        ))
          throw Error("音の開始・終了、音高、強さを確認してください");
        next = { ...original, start, end, pitch, vel };
        cache.changes.set(
          cache.a + ":" + (cache.a + pcm.length) + ":" + original.start,
          next,
        );
      } else
        cache.changes.delete(
          cache.a + ":" + (cache.a + pcm.length) + ":" + original.start,
        );
      cache.corrected[i] = next;
      showNote(i);
      selectNote();
    });

  run("reusePart", () => {
    active();
    const items = selectedNotes().sort(
      (a, b) => a.start - b.start || a.pitch - b.pitch,
    );
    const changes = cache.corrected.slice().sort((a, b) => a.start - b.start);
    if (!items.length || changes.length < items.length)
      throw Error("推定音数以内でピアノロールの音符を選択してください");
    const keys = ["Pitch", "Timing", "Hold", "Velocity"].map(
      (k) => $("reuse" + k).checked,
    );
    if (!keys.some(Boolean)) throw Error("反映する項目を選択してください");
    const [pitch, timing, hold, velocity] = keys;
    const tm = timeline(model.plan),
      start = p.start + items[0].start,
      sec = tm.seconds(start);
    const convert = (at) =>
      Math.round(tm.tick(sec + (at - changes[0].start) / 44100)) - p.start;
    const mapped = new Map(
      items.map((item, i) => {
        const n = changes[i];
        const next = { ...item };
        if (pitch) next.pitch = n.pitch;
        if (timing) next.start = convert(n.start);
        if (hold) next.len = Math.max(1, convert(n.end) - convert(n.start));
        if (velocity) next.vel = n.vel;
        return [item, next];
      }),
    );
    const before = src;
    batchNotes(items, (n) => mapped.get(n));
    if (before !== src) {
      stopSample();
      finishPanelEdit();
      msg(items.length + " 音の選択項目を反映しました");
    }
  });
  run("partSong", () => {
    active();
    const suffix = cache.b-cache.a > 60*44100 ? "（選んだ区間の先頭60秒のみ）" : "";
    try {
      const score = melodyScore(model,tr,tick,step(),cache.corrected,+$("refTempo").value,
        cache.polyphonic && !cache.corrected.some((n,i) => n !== cache.notes[i]));
      commitMelody(score,suffix);
    } catch (error) {
      notice(error.message+suffix);
    }
  });
  run("partMidi", async () => {
    active();
    const plan = parse(blank).plan;
    const bpm = Math.round(Number($("refTempo").value));
    if (bpm >= 30 && bpm <= 300) plan.bpm = bpm;
    const tick = (s) => Math.round((s * plan.bpm * 960) / (44100 * 60));
    plan.end = tick(pcm.length);
    plan.notes = cache.corrected
      .map((n) => ({
        track: 0,
        voice: voices.indexOf("Piano"),
        gain: 1,
        pan: 0,
        pitch: n.pitch,
        vel: n.vel,
        start: tick(n.start),
        len: Math.max(1, tick(n.end) - tick(n.start)),
      }))
      .sort((a, b) => a.start - b.start);
    download(await request("midi", {...plan, track_names:["採譜"]}), "-transcription.mid");
  });
  return {
    snapshot(buffer, a, b) {
      const prefix = a + ":" + Math.min(b, a + 60 * 44100) + ":";
      return {
        version: 1,
        method: $("partMethod").value,
        model:
          cache?.method === "onnx" && cache.a === a && cache.b === b
            ? cache.modelInfo
            : undefined,
        corrections: [...(edits.get(buffer) ?? [])].filter(([k]) =>
          k.startsWith(prefix),
        ),
      };
    },
    restore(buffer, saved) {
      reset();
      cache = null;
      $("partMethod").value = ["persistent", "onnx"].includes(saved?.method)
        ? saved.method
        : "parts";
      savedModel = saved?.model;
      options.hidden = $("partMethod").value !== "onnx";
      if (savedModel)
        status.textContent =
          "再解析用モデル " +
          savedModel.name +
          " " +
          savedModel.sha.slice(0, 10);
      if (saved?.version === 1) edits.set(buffer, new Map(saved.corrections));
    },
  };
}


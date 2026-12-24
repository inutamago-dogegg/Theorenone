const getList = (k) => JSON.parse(localStorage.getItem(k) || "[]");
function saveList(k, list) {
  try {
    localStorage.setItem(k, JSON.stringify(list));
    return true;
  } catch {
    notice("保存容量を超えました。不要な登録を削除してください");
    return false;
  }
}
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
    "サンプラー　/　" + tr.name,
    `

 <button id="chooseSample" title="素材を選び「鍵盤に割当」で追加">素材を選ぶ</button>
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
function referencePanel() {
  panel(
    "ライブラリ　/　参考区間と試聴",
    `
 <details id="midiSource"><summary>参考 MIDI からトラックと範囲を選択</summary>
<input id="refMidi" type="file" accept=".mid,.midi"><select id="refMidiTrack"></select>
<p>開始 tick <input type="number" min="0" id="refMidiStart"> 終了 tick（含まない）<input type="number" min="1" id="refMidiEnd"></p>
<label><input id="refMidiSeconds" type="checkbox">元の演奏時間を維持</label>
<p><button id="listenMidi">選択範囲を試聴</button><button id="stopMidi">停止</button><button id="copyMidi">選択クリップのカーソル位置に追加</button></p>
<output id="midiRangeInfo"></output></details>
 <div class="panel"><input id="refFile" type="file" accept="audio/*"><input id="searchRef" placeholder="素材名・メモを検索"><select id="refList" style="max-width:260px"></select><button id="deleteRef">登録解除</button></div>
 <canvas id="waveform" width="1100" height="110" style="width:100%;background:#383835"></canvas>
 <div class="panel">開始秒 <input id="refStart" type="number" min="0" step=".01" style="width:100px"> 終了秒 <input id="refEnd" type="number" step=".01" style="width:100px"><select id="analysisMode"><option value="energy">音量変化</option><option value="transient">高域の変化</option></select><button id="analyze">再解析</button><button id="abortAnalysis">解析中止</button><button id="listen">▶ 原音</button><button id="monoRef">▶ モノ比較</button><button id="stopRef">停止</button></div>
<div class="panel">曲の再生位置から最大30秒 <select id="compareMode"><option value="stereo">ステレオ</option><option value="mid">中央 M</option><option value="side">左右差 S</option><option value="low">低域 〜200 Hz</option><option value="high">高域 2 kHz〜</option></select><button id="compareA">A 参考音源</button><button id="compareB">B 制作中</button><span id="matchInfo"></span></div>
 <p id="metrics"></p>
<p>小節あたりの拍数 <input type="number" id="refBeats" min="1" max="12" value="4"> 最初の強拍（0始まり） <input type="number" id="refAccent" min="0" max="11" value="0"></p><p>拍の開始秒（区間内） <input id="beatOffset" type="number" step="0.001" min="0" value="0"><button id="tapTempo">タップ BPM</button> <button id="halfTempo">÷2</button><button id="twiceTempo">×2</button></p>
<small>クリックで拍合わせ・ドラッグで範囲選択</small><span id="estimates"></span><span id="correction"></span><button id="resetEstimate">推定値に戻す</button><button id="similar">近い区間順に並べる</button>
 <div class="panel">BPM <input id="refTempo" type="number"> 基準 MIDI <input type="number" id="refRoot"> <input id="impression" size="32" placeholder="感じたこと（任意）">
 <button id="saveRef">区間登録</button></div>
 <div class="panel"><button id="refGuess">コード推定</button><button id="bringTempo">テンポを適用</button><button id="bringAudio">選択トラックへ配置</button><button id="bringSample">鍵盤に割当</button><button id="zones">割当一覧</button></div><p id="guessInfo"></p><input id="refHarmony" style="width:70%" placeholder="小節ごとに | で区切る"><button id="bringHarmony">進行だけを追加</button>
 <details id="partTools"><summary>成分分離・単音採譜・区間の変化</summary>
<p>最大60秒。周波数・左右差・立ち上がりによる推定で、楽器や声が混ざることがあります。採譜は最も強い音の候補です。</p>
<select id="partMethod"><option value="parts">周波数変化 v1</option><option value="persistent">持続音と広帯域打音 v1</option><option value="onnx">ONNX 波形分離</option></select><span id="modelOptions" hidden><input type="file" accept=".onnx" id="partModel"><label><input type="checkbox" id="gpuParts" checked>DirectML優先</label> 信頼できる44.1kHzステレオモデルのみ使用</span><button id="extractParts">区間を解析</button> <button id="cancelParts">中止</button> <output id="partStatus"></output>
<div id="partResults" hidden>
<select id="partChoice"><option>低域・ベース候補</option><option>打音候補</option><option>中央・声の候補</option><option>その他</option></select>
<button id="soloPart">単独試聴</button><button id="silencePart">停止</button><button id="savePart">選択成分 WAV</button>
<canvas id="partWave" width="600" height="80" style="width:100%"></canvas><div id="partSections"></div>
<p>推定値は別に保存されます。</p>
<select id="partNote"></select><div id="partEdit"></div>
<button id="fixPart">修正</button><button id="restorePart">推定値に戻す</button><button id="partMidi">採譜 MIDI</button><p>選択中の音符に先頭から順に反映 <label><input id="reusePitch" type="checkbox">音高</label><label><input id="reuseTiming" type="checkbox">発音位置</label><label><input id="reuseHold" type="checkbox">音長</label><label><input id="reuseVelocity" type="checkbox">強さ</label><button id="reusePart">選択項目だけ反映</button></p>
</div></details>
 <hr><h3>制作メモと好み</h3>
 <div class="panel"><select id="kind"><option>本人の明言</option><option>仮説</option><option>反例</option><option>この曲限定</option></select><input id="pref" size="44"><label><input id="rememberScore" type="checkbox">試聴用に曲の版も端末に保存</label><button id="addPref">現在のミックスと記録</button></div>
 <p><label><input type="checkbox" id="useMemory">この曲で記録を検索候補に使う</label> <button id="recommend">近い設定を探す</button></p>
 <div id="recommendations"></div><div id="prefs"></div>`,
  );
  let buffer = null,
    key = null,
    fileName = "",
    serial = 0,
    analysis = null;
  const dialog = $("studio"),
    canvas = $("waveform"),
    g = canvas.getContext("2d");
  let comparison,
    compareTicket = 0;
  const stopSample = () => {
    compareTicket++;
    comparison = null;
    if ($("matchInfo")) $("matchInfo").textContent = "";
    audition?.stop();
    audition = null;
  };
  dialog.addEventListener("close", stopSample, { once: true });
  let estimates = {},
    corrections = {},
    task,
    taps = [];
  $("abortAnalysis").onclick = () => task?.abort();
  dialog.addEventListener("close", () => task?.abort(), { once: true });
  function paintReference() {
    if (!analysis) return;
    const [a, b] = range(),
      seconds = (b - a) / 44100;
    g.clearRect(0, 0, 1100, 110);
    g.fillStyle = "#f16b50";
    analysis.envelope.forEach((v, i) =>
      g.fillRect((i * 1100) / 700, 55 - v * 52, 2, Math.max(1, v * 104)),
    );
    const bpm = +$("refTempo").value,
      start = +$("beatOffset").value;
    if (bpm < 20 || bpm > 500 || start < 0 || !Number.isFinite(bpm)) return;
    const period = 60 / bpm,
      skip = Math.max(1, Math.ceil(seconds / period / 220));
    for (let i = 0; i * period + start < seconds; i += skip) {
      g.fillStyle =
        (i - Number($("refAccent").value)) % (+$("refBeats").value || 4) === 0
          ? "#ffffffcc"
          : "#ffffff55";
      g.fillRect((1100 * (start + i * period)) / seconds, 0, 1, 110);
    }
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
    if (!analysis) return;
    down = e.clientX;
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointerup = async (e) => {
    if (down == null || !analysis) return;
    const rect = canvas.getBoundingClientRect(),
      [a, b] = range();
    const frame = (x) =>
      Math.round(a + clamp((x - rect.left) / rect.width, 0, 1) * (b - a));
    const x = frame(down),
      y = frame(e.clientX),
      drag = Math.abs(e.clientX - down) > 4;
    down = null;
    if (drag && Math.abs(x - y) > 441) {
      stopSample();
      estimates = {};
      $("refStart").value = Math.min(x, y) / 44100;
      $("refEnd").value = Math.max(x, y) / 44100;
      try {
        await analyze();
      } catch (err) {
        notice(err.message);
      }
    } else {
      const bpm = +$("refTempo").value;
      $("beatOffset").value = (
        ((x - a) / 44100) %
        (bpm > 0 ? 60 / bpm : Infinity)
      ).toFixed(3);
      $("beatOffset").oninput();
    }
  };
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
      paintReference();
      showCorrection();
    };
  }
  $("resetEstimate").onclick = () => {
    if (!analysis) return;
    corrections = {};
    showCorrection();
    $("refHarmony").value = analysis.harmony?.text ?? "";
    $("refTempo").value = analysis.bpm ?? "";
    $("refRoot").value = analysis.root ?? "";
    $("beatOffset").value = analysis.offset;
    $("refBeats").value = analysis.meter ?? 4;
    $("refAccent").value = analysis.downbeat ?? 0;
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
  function list(distance) {
    let query = $("searchRef").value.toLowerCase();
    $("refList").replaceChildren(new Option("登録区間を選択", ""));
    let refs = getList("references");
    if (typeof distance === "function")
      refs.sort((a, b) => distance(a) - distance(b));
    for (let ref of refs.filter((r) =>
      (r.name + " " + r.impression).toLowerCase().includes(query),
    ))
      $("refList").add(new Option(ref.name + "　" + ref.impression, ref.uuid));
  }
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
        const saved = await archive("readonly", (s) => s.get(r.uuid));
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
          $("studio").close();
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
        "使用可能な明言と設定の組み合わせがありません。仮説・否定・反例は推薦に使用しません。";
  });
  const archive = (mode, fn) =>
    bookmarks(mode, fn, "theorenone-preference-scores");
  function prefs() {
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
      line.append(r.kind + " ・ " + r.source + "　", input);
      if (r.archived) {
        const listen = document.createElement("button");
        listen.textContent = "記録時の曲を試聴";
        listen.onclick = async () => {
          try {
            stopSample();
            stop();
            unlock();
            const id = compareTicket;
            const record = await archive("readonly", (s) => s.get(r.uuid));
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
            audition = ctx.createBufferSource();
            audition.buffer = audio;
            audition.connect(outputNode());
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
            ) &&
            action === "削除" &&
            r.archived
          ) {
            stopSample();
            archive("readwrite", (s) => s.delete(r.uuid)).catch((e) =>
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
      if (archived) await archive("readwrite", (s) => s.put(record));
      if (!saveList("preferences", [item, ...getList("preferences")])) {
        if (archived) await archive("readwrite", (s) => s.delete(record.id));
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
  function range() {
    if (!buffer) throw Error("素材を開いてください");
    let a = Math.round(44100 * Number($("refStart").value)),
      b = Math.round(44100 * Number($("refEnd").value));
    if (a < 0 || b > buffer.length || a >= b)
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
    let [a, b] = range(),
      job = ++serial;
    analysis = null;
    notice("区間を解析中…");
    task?.abort();
    task = new AbortController();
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
      if (serial === job) throw e;
      return;
    }
    if (serial !== job || canvas !== $("waveform")) return;
    analysis = data;
    const method = $("analysisMode").value;
    estimates[method] = {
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
    $("guessInfo").textContent = data.harmony
      ? "原推定 " + data.harmony.text
      : "";
    $("refHarmony").value =
      (saved?.corrections ?? corrections).harmony ?? data.harmony?.text ?? "";
    if (saved)
      corrections = saved.corrections ?? { bpm: saved.bpm, root: saved.root };
    showCorrection();
    $("refTempo").value = corrections.bpm ?? data.bpm ?? "";
    $("refRoot").value = corrections.root ?? data.root ?? "";
    $("metrics").textContent =
      "区間 RMS " +
      (20 * Math.log10(data.rms || 1e-6)).toFixed(1) +
      " dBFS　サイド成分 " +
      Math.round(100 * data.width) +
      "%　推定 BPM " +
      (data.bpm ?? "不明") +
      "　推定基準音 " +
      (data.root == null ? "不明" : label(data.root)) +
      "　" +
      (data.width > 0.25
        ? "左右の差が広がりに寄与している可能性があります。モノ比較で確認できます。"
        : "音量や音色の影響も比較してください。");
    $("beatOffset").value = corrections.offset ?? data.offset;
    $("refBeats").value = corrections.meter ?? data.meter ?? 4;
    $("refAccent").value = corrections.downbeat ?? data.downbeat ?? 0;
    $("metrics").textContent += data.meter
      ? " 推定 " +
        data.meter +
        " 拍周期（相関 " +
        data.meterScore.toFixed(2) +
        "）"
      : " 拍周期は未確定";

    $("metrics").textContent +=
      "　推定拍位置 " +
      data.offset +
      " 秒 ／ 基準音の自己相関 " +
      data.confidence.toFixed(2);
    paintReference();
    notice(
      "ローカル推定です。テンポは反復のある音、音程は単音で確認してください",
    );
  }
  async function load(bytes, name, ref) {
    stopSample();
    let audio = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(
      bytes,
    );
    if (audio.duration > 900) throw Error("15分を超える素材には未対応です");
    if (canvas !== $("waveform")) return;
    estimates = ref?.estimates ?? {};
    $("analysisMode").value = ref?.method ?? "energy";
    corrections = {};
    buffer = audio;
    partMemory.restore(buffer, ref?.parts);
    key = ref?.key;
    fileName = name;
    $("refStart").value = (ref?.a ?? 0) / 44100;
    $("refEnd").value = (ref?.b ?? audio.length) / 44100;
    $("impression").value = ref?.impression ?? "";
    await analyze(ref);
  }

  const partMemory = setupParts(() => buffer, range, run, stopSample);
  midiReference(run, stopSample);
  $("refFile").openAudio = async (f, action) => {
    await load(await f.arrayBuffer(), f.name);
    if (canvas !== $("waveform")) return;
    if (action === "chords") $("refGuess").click();
    if (action === "library") $("saveRef").click();
    if (["parts", "pitch", "detail"].includes(action)) {
      $("partTools").open = true;
      $("partTools").scrollIntoView();
      $("extractParts").click();
    }
  };
  $("refFile").onchange = async (e) => {
    try {
      let f = e.target.files[0];
      if (f) await load(await f.arrayBuffer(), f.name);
    } catch (e) {
      notice(e.message);
    }
  };
  const selectedRef = () =>
    getList("references").find((r) => r.uuid === $("refList").value);
  $("refList").onchange = async () => {
    try {
      let ref = selectedRef();
      if (ref) await load(await request("asset/" + ref.key, {}), ref.name, ref);
    } catch (e) {
      notice(e.message);
    }
  };
  for (let id of ["refStart", "refEnd"])
    $(id).onchange = () => {
      stopSample();
      analysis = null;
      serial++;
      estimates = {};
      $("estimates").textContent = "";
      $("metrics").textContent = "区間変更後は再解析してください";
    };
  $("analysisMode").onchange = () => analyze().catch((e) => notice(e.message));
  run("analyze", () => analyze());
  run("stopRef", stopSample);
  for (let id of ["listen", "monoRef"])
    run(id, () => {
      let [a, b] = range();
      stopSample();
      unlock();
      audition = ctx.createBufferSource();
      audition.buffer = buffer;
      if (id === "monoRef") {
        let mono = ctx.createGain();
        mono.channelCount = 1;
        mono.channelCountMode = "explicit";
        audition.connect(mono);
        mono.connect(outputNode());
      } else audition.connect(outputNode());
      audition.start(0, a / 44100, (b - a) / 44100);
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
        if (mode === "low" || mode === "high") {
          const filter = offline.createBiquadFilter();
          filter.type = mode === "low" ? "lowpass" : "highpass";
          filter.frequency.value = mode === "low" ? 200 : 2000;
          source.connect(filter).connect(offline.destination);
        } else source.connect(offline.destination);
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
        node.connect(gain).connect(outputNode());
        return { node, gain, factor: level / rms };
      });
      const when = ctx.currentTime + 0.03;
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
  run("saveRef", async () => {
    let [a, b] = range();
    if (!analysis) throw Error("再解析してから登録してください");
    key ??= await storeAudio(buffer);
    let item = {
      key,
      name: fileName,
      a,
      b,
      uuid: crypto.randomUUID(),
      impression: $("impression").value,
      bpm: $("refTempo").value,
      root: $("refRoot").value,
      parts: partMemory.snapshot(buffer, a, b),
      corrections: { ...corrections },
      method: $("analysisMode").value,
      estimates,
      estimated: {
        harmony: analysis.harmony,
        root: analysis.root,
        bpm: analysis.bpm,
        offset: analysis.offset,
        algorithm: analysis.algorithm,
        confidence: analysis.confidence,
      },
      profile: analysis.profile,
      rms: analysis.rms,
      width: analysis.width,
    };
    if (saveList("references", [item, ...getList("references")])) {
      list();
      notice("原音の位置と区間を登録しました");
    }
  });
  run("deleteRef", () => {
    saveList(
      "references",
      getList("references").filter((r) => r.uuid !== $("refList").value),
    );
    list();
  });
  run("refGuess", async () => {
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
    const offset = Math.round(
      (Number($("beatOffset").value) + (accent * 60) / bpm) * 44100,
    );
    const bar = Math.round((44100 * 60 * beats) / bpm);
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
    analysis.harmony = {
      text,
      groups,
      bpm,
      offset,
      bar,
      algorithm: "chroma-triads/1",
    };
    $("guessInfo").textContent =
      "原推定 " +
      text +
      " ／ 判別が難しい小節 " +
      groups.flatMap((x, i) => (x.margin < 0.04 ? [i + 1] : [])).join("、");
    $("refHarmony").value = corrections.harmony ?? text;
    notice(
      "曲の拍子に合わせた長・短三和音の推定です。必要に応じて修正してください",
    );
  });
  run("bringHarmony", () => {
    const text = $("refHarmony").value.trim();
    if (!text || /[{}\n\r]/.test(text)) throw Error("コードを入力してください");
    progression(text, model.key, "close", model.bar);
    let i = 1;
    while (model.progressions.some((g) => g.name === "reference" + i)) i++;
    const name = "reference" + i;
    if (edit((l) => l.push("chords " + name + " {", "  " + text, "}")))
      notice(name + " を追加しました。和声画面で参照できます");
  });
  run("bringTempo", () => {
    if (!$("refTempo").value) throw Error("BPMを入力してください");
    $("tempo").value = $("refTempo").value;
    $("tempo").onchange();
    dialog.close();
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
        } else dialog.close();
      } else notice($("status").textContent);
    });
}

function setupParts(getAudio, range, run, stopSample) {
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
  $("studio").addEventListener("close", reset, { once: true });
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
      throw Error("区間を再解析してください");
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
      end = Math.min(b, a + 60 * 44100);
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
    audition = ctx.createBufferSource();
    audition.buffer = pcm;
    audition.connect(outputNode());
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
        voice: 0,
        gain: 1,
        pan: 0,
        pitch: n.pitch,
        vel: n.vel,
        start: tick(n.start),
        len: Math.max(1, tick(n.end) - tick(n.start)),
      }))
      .sort((a, b) => a.start - b.start);
    download(await request("midi", plan), "-transcription.mid");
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

function midiReference(run, stopSample) {
  const picker = $("refMidi"),
    tracks = $("refMidiTrack"),
    a = $("refMidiStart"),
    b = $("refMidiEnd"),
    info = $("midiRangeInfo");
  let data,
    version = 0;
  function selection() {
    if (!data) throw Error("参考 MIDI を選択してください");
    const lo = a.valueAsNumber,
      hi = b.valueAsNumber;
    if (
      !Number.isInteger(lo) ||
      !Number.isInteger(hi) ||
      lo < 0 ||
      hi > data.end ||
      lo >= hi
    )
      throw Error("選択範囲を確認してください");
    const notes = data.tracks[+tracks.value]
      .filter((n) => n.start < hi && n.start + n.len > lo)
      .map((n) => {
        const start = Math.max(n.start, lo);
        return { ...n, start, len: Math.min(n.start + n.len, hi) - start };
      });
    if (!notes.length) throw Error("区間に音符がありません");
    return { lo, hi, notes };
  }
  function report() {
    stopSample();
    version++;
    try {
      const { notes, lo, hi } = selection(),
        tm = timeline(data);
      info.textContent =
        notes.length +
        " 音 ／ " +
        (tm.seconds(hi) - tm.seconds(lo)).toFixed(2) +
        " 秒 ／ 960 tick = 四分音符";
    } catch (e) {
      info.textContent = e.message;
    }
  }
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file) return;
    const id = ++version;
    stopSample();
    data = null;
    tracks.replaceChildren();
    try {
      const next = await importMidiFile(file);
      if (!next) return;
      if (id !== version || !picker.isConnected) return;
      data = next;
      data.tracks.forEach((notes, i) =>
        tracks.add(
          new Option(
            "トラック " +
              (i + 1) +
              " · ch " +
              (data.channels[i] + 1) +
              " · " +
              notes.length +
              " 音",
            i,
          ),
        ),
      );
      a.value = 0;
      b.value = data.end;
      report();
    } catch (e) {
      info.textContent = e.message;
    }
  };
  a.oninput = b.oninput = tracks.onchange = report;
  run("stopMidi", () => {
    version++;
    stopSample();
  });
  run("listenMidi", async () => {
    const { lo, hi, notes } = selection();
    stopSample();
    stop();
    unlock();
    const id = ++version,
      tm = timeline(data);
    const plan = {
      ...parse(blank).plan,
      bpm: data.bpm,
      tempos: data.tempos,
      meters: data.meters,
      beats: data.beats,
      denominator: data.denominator,
      end: data.end,
      notes: notes.map((n) => ({ ...n, voice: 0, track: 0, gain: 1, pan: 0 })),
    };
    const stopAt = Math.min(hi, Math.ceil(tm.tick(tm.seconds(lo) + 30)));
    const audio = await ctx.decodeAudioData(
      await request("audio/" + lo + "/" + stopAt, plan),
    );
    if (version !== id || !picker.isConnected || !$("studio").open) return;
    audition = ctx.createBufferSource();
    audition.buffer = audio;
    audition.connect(outputNode());
    audition.start();
  });
  run("copyMidi", () => {
    const { lo, notes } = selection(),
      from = timeline(data),
      to = timeline(model.plan);
    const at = Math.max(p.start, Math.floor(tick));
    if (at >= p.stop)
      throw Error("選択した配置の中にカーソルを移動してください");
    const convert = $("refMidiSeconds").checked
      ? (t) =>
          Math.round(
            to.tick(to.seconds(at) + from.seconds(t) - from.seconds(lo)),
          ) - at
      : (t) => t - lo;
    const copies = notes.map((n) => ({
      pitch: n.pitch,
      vel: n.vel,
      start: convert(n.start),
      len: Math.max(1, convert(n.start + n.len) - convert(n.start)),
    }));
    const old = src;
    pasteNotes(copies, at - p.start + Math.min(...copies.map((n) => n.start)));
    if (src !== old) {
      stopSample();
      finishPanelEdit();
      msg(notes.length + " 音を追加しました");
    }
  });
}

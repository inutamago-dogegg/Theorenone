const $ = (id) => document.getElementById(id) ?? detachedElement(id),
  click = (id, fn) => ($(id).onclick = fn);
const msg = logStatus;
let onlyHere = false;
let src = restoreScore(),
  model = parse(src),
  ti = 0,
  pi = 0,
  tr,
  p,
  c,
  selected = -1;
let trackWidth = 275, barWidth = 90,
  followUntil = 0;
let past = [],
  future = [],
  original = null,
  showA = false,
  historyA,
  zoom = 80,
  rowHeight = Math.max(1,Math.min(36,parseInt(localStorage.rowHeight)||20)),
  tick = 0,
  loop = false;
const colors = ["#ce3219", "#154dc7", "#a41c77", "#00754e"];
const trackPaint = (i) =>
  model.tracks[i]?.meta?.color ??
  (i < 2
    ? "var(--" + (i ? "backing" : "lead") + "," + color(i) + ")"
    : color(i));
const color = (i) => model.tracks[i]?.meta?.color || colors[i % colors.length],
  step = () => 3840 / Number($("snap").value.slice(2));
const clamp = (v, l, h) => Math.max(l, Math.min(h, v));
$("title").value = localStorage.title || "Untitled";
$("title").oninput = () => (localStorage.title = $("title").value);
function persist() {
  if (rescueInPlace) {
    msg(
      "容量が不足しています。復旧画面で元のソースを退避するまで自動保存を停止します",
    );
    return;
  }
  try {
    if (
      localStorage.rejectedSource &&
      localStorage.score === localStorage.rejectedSource &&
      src === blank
    )
      return;
    saveDraft(original ?? src, original === null ? null : JSON.stringify({
        base: original,
        candidate: src,
        review,
      }));
  } catch {
    msg("自動保存できません。ファイルに保存してください");
  }
}
function update(next, record = true, keepPlaying = false) {
  if (showA) {
    msg("編集するには B を選択してください");
    draw();
    return false;
  }
  let parsed;
  try {
    parsed = parse(next);
  } catch (e) {
    msg(e.message);
    draw();
    return false;
  }
  if (next !== src && record) {
    past.push(src);
    if (past.length > 100) past.shift();
    future = [];
  }
  if (original === null && src !== next) revision = crypto.randomUUID();
  if (original === null && src !== next)
    snapshot(src, $("title").value).catch((e) => msg(e.message));
  const undoInput = !record && future.at(-1) === src && $("listening").undoInput?.(next);
  noteGroup.clear();
  src = next;
  markSong();
  if ($("editor").open && $("editor").classList.contains("docked")) {
    if ($("source").value === draftBase) {
      $("source").value = draftBase = next;
      $("error").textContent = "";
    } else if (next !== draftBase)
      $("error").textContent =
        "編集中に曲が変わりました。下書きを控えて再読込してください";
    else $("error").textContent = "";
  }
  const volumeOnly = songVolumeOnly(model, parsed);
  tick = mapPosition(model, parsed, tick);
  model = parsed;
  if (volumeOnly) {
    setSongLevel(parsed.plan.song_volume ?? 100);
    keepPlaying = true;
  }
  tick = Math.min(tick, model.plan.end);
  persist();
  draw();
  $("designRows")?.refreshDesign?.();
  if (!keepPlaying && !undoInput) refresh();
  else playbackBus?.wake?.();
  return true;
}
function edit(fn) {
  let lines = model.lines.slice();
  fn(lines);
  return update(lines.join("\n"));
}
const replace = (row, s) =>
  edit((lines) => {
    if (p?.implicit && row === p.row && s.startsWith("at "))
      lines.splice(row, 0, "  " + s);
    else patch(lines, row, s);
  });
click("undo", () => {
  if (past.length && !showA) {
    future.push(src);
    const keep = lastDrumEdit?.after===src && lastDrumEdit.before===past.at(-1);
    update(past.pop(), false, keep);
  }
});
click("redo", () => {
  if (future.length && !showA) {
    past.push(src);
    const keep = lastDrumEdit?.before===src && lastDrumEdit.after===future.at(-1);
    update(future.pop(), false, keep);
  }
});
click("compare", () => {
  original = src;
  const info = playbackInfo();
  $("a").textContent =
    "A　変更前　" +
    info.bpm +
    " BPM · " +
    Number(info.seconds.toFixed(2)) +
    "秒";
  historyA = [past, future];
  past = [];
  future = [];
  draw();
  msg("B を編集し、A と聴き比べてください");
});
function comparisonTick(before, after, at) {
  const section = before.arrangement.sections.find(s => s.begin <= at && at < s.stop);
  const dest = section && after.arrangement.sections.find(s => s.name === section.name);
  if (section && !dest) return section.begin < after.plan.end ? section.begin : 0;
  const pos = before.grid.position(at);
  const bar = pos.bar + (dest ? after.grid.number(dest.begin) - before.grid.number(section.begin) : 0);
  const begin = after.grid.at(bar), end = after.grid.at(bar + 1);
  const width = (plan, t) => 3840 / (plan.meters.findLast(m => m[0] <= t)?.[2] ?? plan.denominator);
  const unit = width(after.plan, begin);
  const target = begin + (pos.beat - 1) * unit + pos.tick * unit / width(before.plan, at);
  return target < Math.min(end, dest?.stop ?? after.plan.end) ? target : dest?.begin ?? 0;
}
function compare(a) {
  if (a === showA) return;
  noteGroup.clear();
  selected = -1;
  showA = a;
  const other = parse(a ? original : src);
  tick = comparisonTick(model, other, tick);
  model = other;
  draw();
  if (playing) start(null, true);
}
click("a", () => compare(true));
click("b", () => compare(false));
function finish(adopt) {
  if (adopt && review) {
    try {
      enforceScope(parse(original), parse(src), review.scope);
      protect(original, src);
    } catch (e) {
      msg(e.message);
      return;
    }
  }
  let chosen = adopt ? src : original;
  src = original;
  original = null;
  review = null;
  $("aiRail").classList.remove("reviewWide");
  showA = false;
  [past, future] = historyA;
  update(chosen);
  msg(adopt ? "変更案を採用しました" : "変更前に戻しました");
}
click("accept", () => finish(true));
click("cancel", () => finish(false));
click("recovery", recoveryPanel);

click("steps", stepPanel);
click("extendDrums",extendDrums);
$("drumTools").onclick=e=>{
  const vel=Number(e.target.dataset.vel);
  if(!vel) return;
  const notes=selectedNotes();
  if(!notes.length) return msg("Shiftを押しながら打音を選んでください");
  drumEdit(notes,notes.map(n=>({...n,vel})));
};
click("structure", structurePanel);

function setSong(text, name, mixAudio = null, file = null, key = file?.id || crypto.randomUUID()) {
  if (original !== null)
    return msg("比較案を採用または取り消してから別の曲を開いてください");
  try {
    parse(text);
  } catch (e) {
    msg(e.message);
    return;
  }
  const persisted = keepSongDraft();
  clearDraft();
  draftKey = key;
  songIdentity++;
  delete $("inspect").dataset.target;
  activeFile = file;
  if ($("editor").open) $("source").value = draftBase = text;
  past = []; future = [];
  stop();
  $("refLane").resetSong?.();
  requestDraft = codexReply()?.prompt ?? localStorage.getItem("codex.draft."+draftKey) ?? "";
  localStorage.removeItem("codex.draft."+draftKey);
  assistantHistory.length = 0;
  $("inspect").removeAttribute("data-target");
  $("aiContent").replaceChildren();
  delete $("aiContent").dataset.target;
  packageAudio = mixAudio;
  token = null;
  enabledStates.clear();
  onlyHere = false;
  safeMode = "normal";
  editScope = null;
  lastAutomatic = null;
  protection = null;
  excludedTracks.clear();
  chosenTracks.clear();
  lastExplanation = "";
  automatic = false;
  controlLabel();
  revision = crypto.randomUUID();
  ti = pi = tick = 0;
  selected = -1;
  $("title").value = name;
  update(text, false);
  markSong();
  try {
    localStorage.title = name;
  } catch {
    msg("曲名を自動保存できません。ファイルに保存してください");
  }
  if (!persisted) msg("保存容量が不足しています。下書きはこの画面を閉じるまで「最近の曲」に残ります");
  return true;
}
click("fresh", () => setSong(blank, "Untitled"));
click("open", () => loadSong());
$("file").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  return openProjectFile(f);
};
window.addEventListener("dragover", (e) => {
  if (e.dataTransfer.types.includes("Files")) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }
});
window.addEventListener("drop", async (e) => {
  if (!e.dataTransfer.types.includes("Files")) return;
  e.preventDefault();
  const files = Array.from(e.dataTransfer.files);
  if (
    files.length === 1 &&
    /\.(theo|theopack|txt|midi?|dawproject|musicxml|xml)$/i.test(files[0].name)
  )
    return openProjectFile(files[0]);
  if (
    !files.length ||
    files.some(
      (f) =>
        (!f.type.startsWith("audio/") &&
          !/\.(wav|mp3|m4a|flac|ogg|opus|aac)$/i.test(f.name)) ||
        /\.midi?$/i.test(f.name),
    )
  )
    return msg("プロジェクトは1件ずつ、音声はまとめてドロップできます");
  try {
    if (files.length === 1) {
      const d = document.createElement("dialog");
      d.innerHTML =
        "<h2>音声の使い方</h2><form method='dialog'><button value='place'>現在位置に配置</button> <button value='library'>参考曲を登録</button> <button value='pitch'>MIDI変換</button> <button value='chords'>コード取得</button> <button value='parts'>成分分離</button> <button value='detail'>詳細解析</button> <button value=''>取消</button></form>";
      document.body.append(d);
      d.showModal();
      await new Promise((resolve) => (d.onclose = resolve));
      const action = d.returnValue;
      d.remove();
      if (!action) return;
      if (action !== "place") {
        referencePanel();
        await $("refFile").openAudio(files[0], action);
        return;
      }
    }
    await insertAudioFiles(files);
    soundPage = "2";
    soundPanel();
    notice(files.length + " 件を現在位置に配置しました");
  } catch (err) {
    msg(err.message);
  }
});

async function importMidiFile(file) {
  const bytes = await file.arrayBuffer();
  async function read(path) {
    const response = await fetch(path, { method: "POST", body: bytes });
    if (!response.ok) throw Error(await response.text());
    return response.json();
  }
  const data = await read("/import");
  if (!data.sequences) return data;
  const dialog = document.createElement("dialog");
  dialog.innerHTML =
    '<h2>独立シーケンスを選択</h2><p>選択した曲だけを固有のテンポと拍子で読み込みます。</p><select id="sequenceIndex"></select><form method="dialog"><button value="open">読み込む</button><button value="">取消</button></form>';
  const menu = dialog.querySelector("select");
  for (const s of data.sequences) {
    const option = new Option(
      s.index + 1 + " · " + (s.name ?? "無題") + " · " + s.notes + "音",
      s.index,
    );
    option.disabled = !s.notes;
    menu.add(option);
  }
  const first = data.sequences.find((s) => s.notes);
  if (!first) throw Error("音符のあるシーケンスがありません");
  menu.value = first.index;
  document.body.append(dialog);
  dialog.showModal();
  await new Promise((resolve) => (dialog.onclose = resolve));
  dialog.remove();
  return dialog.returnValue === "open" ? read("/import/" + menu.value) : null;
}
async function openProjectFile(f) {
  if (!f) return;
  try {
    const name = f.name.replace(/\.[^.]+$/, "");
    if (/\.(musicxml|xml)$/i.test(f.name)) {
      setSong(await readMusicXML(f), name);
      msg(
        "MusicXML　音高・時刻・音価・強さ・拍子変更・テンポを読み込みました。譜面レイアウトと音色は対象外です",
      );
      return;
    }
    if (/\.dawproject$/i.test(f.name)) {
      let text = await importDAW(f);
      setSong(text, name);
      msg(
        "DAWproject　基本ノート・埋込音声・音量・定位を読込。プラグインやネストした素材は復元されません",
      );
      return;
    }
    if (/\.theopack$/i.test(f.name)) {
      const archive = {};
      const score = await unpack(f, archive);
      setSong(score, name, archive.audio);
      if (archive.audio && original === null)
        msg("プロジェクト・復旧から同梱ミックスを試聴できます");
      return;
    }
    if (!/\.midi?$/i.test(f.name)) return setSong(await f.text(), name);
    const data = await importMidiFile(f);
    if (!data) return;
    let lines = [
      "tempo " + data.bpm,
      "meter " + data.beats + "/" + data.denominator,
      "midi_original " + data.original,
      "midi_controls",
      ...data.controls.map(midiEventText),
      ...data.meters.map(([t, n, d]) => "meter_at " + t + " " + n + "/" + d),
      ...data.tempos.map((t) => "tempo_at " + t.tick + " " + t.us),
    ];
    data.tracks.forEach((notes, i) => {
      const end = notes.reduce(
        (t, n) => Math.max(t, n.start + n.len),
        data.end,
      );
      let bars = Math.ceil(end / ((3840 / data.denominator) * data.beats));
      let part = trackText("MIDI_" + (i + 1)).replace(
        "bars 4",
        "bars " +
          bars +
          "\n    span " +
          end +
          "\n" +
          notes.map((n) => "    " + noteText(n)).join("\n"),
      );
      lines.push(
        part.replace(
          "  mix ",
          "  midi_channel " + (data.channels[i] + 1) + "\n  mix ",
        ),
      );
    });
    let next = lines.join("\n");
    parse(next);
    setSong(next, name);
    msg(
      "MIDI 読込　音符・強さ・テンポ変化を反映。拍子変更とCC等は再出力用に保持します。配置は拍子変更に追従します",
    );
  } catch (err) {
    msg(err.message);
  }
}
function download(data, ext, title = $("title").value) {
  let a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data]));
  a.download = (title || "Untitled") + ext;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
let songIdentity = 0, activeFile = JSON.parse(localStorage.activeSong || "null"), saving = false;
let draftKey = localStorage.songDraftKey || activeFile?.id || crypto.randomUUID();
requestDraft = codexReply()?.prompt ?? localStorage.getItem("codex.draft."+draftKey) ?? "";
let temporaryDrafts;
function songDrafts() {
  if (temporaryDrafts) return temporaryDrafts;
  const drafts = [], saved = JSON.parse(localStorage.songDrafts || "[]");
  const migrate = saved.some(d => !d.key);
  for (const d of saved) {
    if (!d.key && !d.file && drafts.some(x => x.name === d.name && x.text === d.text && x.draft === d.draft)) continue;
    d.key ??= d.file?.id || crypto.randomUUID();
    if (!drafts.some(x => x.key === d.key)) drafts.push(d);
  }
  if (migrate) storeDrafts(drafts);
  return drafts;
}
function storeDrafts(drafts) {
  try {
    localStorage.songDrafts = JSON.stringify(drafts);
    temporaryDrafts = null;
    return true;
  } catch {
    temporaryDrafts = drafts;
    return false;
  }
}
function keepSongDraft() {
  const draft = $("editor").open ? $("source").value : localStorage.draft;
  const base = $("editor").open ? draftBase : localStorage.base;
  const pending = draft != null && draft !== src;
  if (!songChanged() && !pending && !(codexJob?.key === draftKey && !activeFile)) return true;
  const history = songDrafts(), name = $("title").value;
  const old = history.find(d => d.key === draftKey);
  if (old && old.name === name && old.text === src && old.draft === (pending ? draft : undefined))
    return !temporaryDrafts;
  const entry = {key:draftKey,name,text:src,file:activeFile,time:Date.now()};
  if (pending) Object.assign(entry,{draft,base});
  return storeDrafts([entry,...history.filter(d => d.key !== draftKey)]);
}
function removeSavedDraft(text, file) {
  const history = songDrafts();
  const remaining = history.filter(d => {
    if (d.key !== draftKey && d.key !== file.id) return true;
    return d.text !== text || (d.draft != null && d.draft !== text);
  });
  // An unfinished source can outlive the first save of an untitled song.
  const pending = remaining.find(d => d.key === draftKey && (!d.file || d.file.id === file.id));
  if (pending) {
    pending.key = file.id;
    pending.file = activeFile;
  }
  if (pending || remaining.length !== history.length) storeDrafts(remaining);
  moveCodexReply(draftKey, file.id);
  draftKey = file.id;
}
function songChanged() {
  return activeFile ? activeFile.text !== src || activeFile.title !== $("title").value : src !== blank || $("title").value !== "Untitled";
}
function markSong() {
  $("dirty").textContent = songChanged() ? "●" : "";
  $("title").title = $("dirty").title = activeFile?.path || "未保存";
  try { localStorage.songDraftKey = draftKey; } catch {}
  try { localStorage.activeSong = JSON.stringify(activeFile); } catch { delete localStorage.activeSong; }
}
markSong();
$("title").addEventListener("input", markSong);
async function songRequest(action, meta, data = "") {
  const response = await fetch("/songs/" + action, {method:"POST", headers:{"X-Theorenone":"1"},body:new Blob([JSON.stringify(meta), "\n", data])});
  if (!response.ok) throw Error(await response.text());
  if (action === "list") return response.json();
  const blob = await response.blob(), head = new Uint8Array(await blob.slice(0,65536).arrayBuffer());
  const split = head.indexOf(10);
  if (split < 0) return [];
  return [JSON.parse(await blob.slice(0,split).text()),blob.slice(split+1)];
}
async function loadSong(id) {
  try {
    const [file, body] = await songRequest("open",{id});
    if (!file) return;
    if (!/\.theo(pack)?$/i.test(file.name)) return openProjectFile(new File([body],file.name));
    const archive = {}, packed = /\.theopack$/i.test(file.name);
    const text = packed ? await unpack(body,archive) : await body.text();
    const title = file.name.replace(/\.[^.]+$/, "");
    if (setSong(text,title,archive.audio,{...file,title,text,packed,options:archive.options}) && file.warning) msg(file.warning);
  } catch(e) { msg(e.message); }
}
async function saveSong(as, packOptions) {
  if (saving) return;
  saving = true;
  const current = activeFile, base = model, text = src, title = $("title").value || "Untitled", identity = songIdentity;
  try {
    const packed = !!packOptions || !!current?.packed;
    const options = packOptions ?? current?.options;
    const [file] = await songRequest("save",{id:as ? undefined : current?.id,version:current?.version,title,packed},
      packed ? await pack(base,...(options || [])) : text);
    if (!file || identity !== songIdentity) return;
    activeFile = {...file,title,text,packed,options};
    removeSavedDraft(text,file);
    markSong();
    if (file.warning) msg("保存しました。"+file.warning,"Warning");
    else msg("保存しました");
  } catch(e) {
    if (identity === songIdentity && confirm("保存できません。"+e.message+"\n別名で保存しますか？")) setTimeout(()=>saveSong(true,packOptions));
  } finally { saving = false; }
}
click("save",()=>saveSong(false));
click("saveAs",()=>saveSong(true));
const recentBox = $("recentList");
$("closeRecent").onclick = () => recentBox.close();
recentBox.onclick = e => {
  if (e.target !== recentBox) return;
  const r = recentBox.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    recentBox.close();
};
click("recent", async () => {
  const rows = document.createElement("div");
  $("recentRows").replaceChildren(rows);
  recentBox.showModal();
  function item(name, date, fn, missing = false, path = "") {
    const button = document.createElement("button");
    button.disabled = missing;
    for (const value of [name, missing ? "見つかりません" : new Date(date).toLocaleString(), path]) {
      if (!value) continue;
      const cell = document.createElement("span");
      cell.textContent = value;
      button.append(cell);
    }
    button.onclick = () => { recentBox.close(); fn(); };
    rows.append(button);
  }
  for (const d of songDrafts()) {
    item(d.name+"　下書き",d.time,()=>{
      if (setSong(d.text,d.name,null,d.file,d.key) && d.draft != null) {
        openSource();
        draftBase = d.base;
        $("source").value = d.draft;
        $("source").oninput();
        if (draftBase !== src) $("error").textContent = "下書き後に曲が変更されています";
      }
    });
  }
  try {
    const list = await songRequest("list",{});
    for (const f of list) item(f.name,f.time,()=>loadSong(f.id),f.missing,
      list.some(x=>x.id!==f.id && x.name===f.name) ? f.path : "");
    if (!rows.childElementCount) rows.textContent = "最近の曲はありません";
  } catch(e) { rows.append(e.message); }
});
let draftBase;
function openSource() {
  draftBase = localStorage.base ?? src;
  $("source").value = localStorage.draft ?? src;
  $("error").textContent =
    draftBase === src
      ? ""
      : "下書き後に曲が変更されています。再読込してください";
  $("restoreDraft").hidden = !localStorage.retiredDraft;
  showPanel($("editor"));
}
$("source").oninput = () => {
  try {
    localStorage.base = draftBase;
    localStorage.draft = $("source").value;
  } catch {
    clearDraft();
    $("error").textContent =
      "下書きを保存できません。画面を閉じる前に内容をコピーしてください";
  }
};
function clearDraft() {
  delete localStorage.draft;
  delete localStorage.base;
}
function keepSource() {
  try {
    localStorage.retiredDraft = JSON.stringify({text:$("source").value,base:draftBase});
    $("restoreDraft").hidden = false;
    return true;
  } catch {
    $("error").textContent = "退避できません。下書きはそのままです";
    return false;
  }
}
click("restoreDraft", () => {
  const saved = JSON.parse(localStorage.retiredDraft || "null");
  if (!saved || !keepSource()) return;
  draftBase = saved.base;
  $("source").value = saved.text;
  $("source").oninput();
  $("error").textContent = draftBase === src ? "" : "下書き後に曲が変更されています";
});
click("revert", () => {
  if (!keepSource()) return;
  clearDraft();
  $("source").value = draftBase = src;
  $("error").textContent = "";
});
click("close", () => $("editor").close());
click("apply", () => {
  try {
    if (src !== draftBase)
      throw Error("曲が変更されました。下書きを控えて再読込してください");
    let next = $("source").value;
    parse(next);
    if (update(next)) {
      clearDraft();
      $("editor").close();
    }
  } catch (e) {
    $("error").textContent = e.message + "　最後の正常な版を保持しています";
  }
});
async function request(path, plan) {
  if (path === "wav" || path.startsWith("audio/"))
    plan = await prepareInstruments(safeAudioPlan(plan));
  if (path === "wav" || path.startsWith("audio/"))
    plan = {
      ...plan,
      original: "",
      notes: plan.notes.filter((n) => !n.frozen),
    };
  let res = await fetch("/" + path, {
    method: "POST",
    body: JSON.stringify(plan),
  });
  if (!res.ok) throw Error(await res.text());
  return res.arrayBuffer();
}
for (let ext of ["wav", "midi"])
  click(ext, async () => {
    try {
      if (ext === "wav" && lastBounce?.state === "running" && $("wav").dataset.cancel) {
        lastBounce.cancelled = true;
        return msg("書き出しを中止中…");
      }
      msg("書き出し中…");
      if (ext === "wav") return exportAudio(model, { tail: true }, "wav");
      download(await request(ext, model.plan), ".mid");
      msg("書き出しました");
    } catch (e) {
      msg(e.message);
    }
  });
let ctx,
  playbackBus,
  playing = false,
  generation = 0,
  nodes = [],
  anchor,
  origin,
  speed;
function unlock() {
  if (!ctx) {
    try {
      ctx = new AudioContext({
        sampleRate: Number(localStorage.playRate) || 48000,
        latencyHint: "interactive",
        ...(localStorage.outputId ? { sinkId: localStorage.outputId } : {}),
      });
    } catch {
      if (localStorage.outputId)
        throw Error("ログから音声出力を再選択してください");
      ctx = new AudioContext();
    }
  }
  ctx.resume();
}

const clickNodes = new Set();
let clickBuffer,
  metronome = localStorage.getItem("metronome") === "on";

function midiEventText([time, ch, kind, param, value]) {
  return ["midi_event", time, ch + 1, kind, param, value].join(" ");
}
function displayClick() {
  $("metronome").classList.toggle("on", metronome);
  $("metronome").setAttribute("aria-pressed", String(metronome));
}
displayClick();
$("metronome").onclick = () => {
  metronome = !metronome;
  localStorage.setItem("metronome", metronome ? "on" : "off");
  displayClick();
  displayPlayback();
  refresh();
};
function scheduleClicks(from, to, when) {
  for (const [at, accent] of model.grid.beatsBetween(from, to)) {
    const source = ctx.createBufferSource(),
      gain = ctx.createGain();
    source.buffer = clickBuffer;
    gain.gain.value = accent ? 1 : 0.55;
    source.connect(gain).connect(playbackBus);
    clickNodes.add(source);
    source.onended = () => clickNodes.delete(source);
    source.start(when + speed.seconds(at) - speed.seconds(from));
  }
}
function playbackInfo() {
  const plan = model.plan;
  return {
    side: original === null ? null : showA ? "A" : "B",
    playing,
    loop,
    metronome,
    bpm: model.displayBpm,
    seconds: timeline(plan).seconds(plan.end),
    regions: plan.regions.length,
    empty:
      !plan.notes.length &&
      !plan.regions.length &&
      !model.tracks.some((t) => t.vst?.freeze && t.vst.freeze !== "-"),
  };
}
function displayPlayback() {
  $("refLane").paintAlternate?.();
  $("listening").paintInput?.();
  const state = playbackInfo(),
    active = !!state.side;
  document.body.classList.toggle("comparing", active);
  $("comparison").setAttribute("aria-hidden", String(!active));
  if (!review) $("accept").textContent = "変更案を採用";
  $("compareState").textContent = active
    ? "比較中　" + state.side + (playing ? " を再生中" : " を選択")
    : "";
  $("play").title =
    (playing && !alternate ? "停止" : "再生") + (active ? " ・ " + state.side : "");
  $("emptyPlayback").textContent = state.empty
    ? metronome
      ? "拍だけ鳴る"
      : "音は鳴りません"
    : "";
  $("emptyPlayback").title = "音符や音声がありません。メトロノームをオンにすると拍を確認できます。";
  $("loop").setAttribute("aria-pressed", String(loop));
  for (const id of ["a", "b"]) {
    const selected = state.side === id.toUpperCase();
    $(id).setAttribute("aria-pressed", String(selected));
    if (selected) {
      const info =
        state.bpm + " BPM · " + Number(state.seconds.toFixed(2)) + "秒";
      $(id).textContent =
        (id === "a" ? "A　変更前" : "B　変更案") + "　" + info;
    }
  }
}
let listeningRange = null, alternate = null;
function stop(betweenTurns = false) {
  if (alternate && betweenTurns !== true) alternate.cancel();
  if (playing && !listeningRange) $("listening").followInput?.();
  stopVoiceSample();
  listeningRange = null;
  $("listening").stopped?.();
  stopFxCompare();
  for (const click of clickNodes) click.stop();
  clickNodes.clear();
  stopHardware();
  playing = false;
  generation++;
  nodes.forEach((x) => x.stop());
  nodes = [];
  playbackBus = null;
  $("play").classList.remove("on");
  $("play").textContent = "▶";
  displayPlayback();
}
function refresh() {
  if (playing && !alternate) start();
}
function seek(v) {
  tick = clamp(v, 0, model.plan.end);
  $("listening").seekInput?.();
  refresh();
}
async function start(experiment = null, switching = false, turn = null) {
  if (!turn) $("waveform")?.pauseReference?.();
  if (switching) {
    generation++;
    $("listening").stopped?.();
  } else stop(!!turn);
  unlock();
  listeningRange = experiment;
  if (experiment) $("listening").started(experiment.name);
  playing = true;
  $("play").classList.toggle("on", !turn);
  $("play").textContent = turn ? "▶" : "Ⅱ";
  displayPlayback();
  const ticket = generation,
    plan = experiment?.plan ?? model.plan,
    repeat = loop && !turn,
    lo = turn?.start ?? experiment?.begin ?? (loop ? p.start : 0),
    hi = turn?.stop ?? experiment?.end ?? (loop ? p.stop : plan.end);
  if (experiment || turn) tick = lo;
  if (tick < lo || tick >= hi) tick = lo;
  origin = Math.floor(tick);
  speed = timeline(plan);
  anchor = null;
  let cursor = origin,
    when;
  try {
    if (metronome && !clickBuffer)
      clickBuffer = await ctx.decodeAudioData(
        await (await fetch("/tick.wav")).arrayBuffer(),
      );
    if (ticket !== generation) return;
    let pass = plan, prepared = await prepareInstruments(safeAudioPlan(pass));
    while (playing && ticket === generation) {
      // Only a future loop head can be stale: the 2s render exceeds the 1s lookahead.
      const pending = repeat && !experiment && nodes.find(n =>
        n.loopPlan && n.loopPlan !== model.plan && n.meterData.when > ctx.currentTime);
      if (!pending && when > ctx.currentTime + 1) {
        await new Promise(resolve => {
          const timer = setTimeout(resolve, 60);
          playbackBus.wake = () => { clearTimeout(timer); resolve(); };
        });
        continue;
      }
      const from = pending ? lo : cursor;
      const loopHead = repeat && !experiment && when != null && from === lo;
      if (loopHead && pass !== model.plan) {
        pass = model.plan;
        prepared = await prepareInstruments(safeAudioPlan(pass));
        if (ticket !== generation) return;
      }
      const strips = preOutputMeters.get(prepared);
      const to = Math.min(hi, Math.round(speed.tick(speed.seconds(from) + 2)));
      const path = "audio/" + from + "/" + to;
      const renderSong = songRenderer(path, {
        ...prepared,
        notes: prepared.notes.filter(
          (n) =>
            n.start < to &&
            (pass.zones.length > 0 ||
              n.start + n.len >
                (pass.channels.length
                  ? speed.tick(Math.max(0, speed.seconds(from) - 2))
                  : from)),
        ),
      });
      const [audio, packet] = await Promise.all([
        renderSong(model.plan.song_volume ?? 100),
        strips ? request(path + "/levels", strips) : null,
      ]);
      if (ticket !== generation) return;
      const peaks = packet ? songPacket(packet).peaks : audio.peaks;
      const buffer = audio.buffer;
      const node = songSource(audio, renderSong, ticket);
      let skip = 0;
      if (!when) {
        anchor = when = ctx.currentTime + 0.03;
        const next = ctx.createGain();
        next.connect(outputNode());
        if (switching && playbackBus) {
          // The previous side kept advancing while the first buffer rendered.
          const at = playbackBus.position(when);
          const mapped = comparisonTick(playbackBus.song, model, at);
          if (mapped >= cursor && mapped < to) {
            skip = speed.seconds(mapped) - speed.seconds(cursor);
            origin = mapped;
          }
          const until = when + 0.01;
          playbackBus.gain.setValueAtTime(1, when);
          playbackBus.gain.linearRampToValueAtTime(0, until);
          next.gain.setValueAtTime(0, when);
          next.gain.linearRampToValueAtTime(1, until);
          for (const old of [...nodes, ...clickNodes]) old.stop(until);
        }
        playbackBus = next;
        const songSpeed = speed, first = origin, began = anchor;
        next.song = model;
        next.end = hi;
        next.position = time => {
          let seconds = songSpeed.seconds(first) + Math.max(0, time - began);
          const low = songSpeed.seconds(lo), high = songSpeed.seconds(hi);
          if (repeat && seconds >= high) seconds = low + (seconds - low) % (high - low);
          return Math.min(hi, songSpeed.tick(seconds));
        };
      }
      node.connect(playbackBus);
      nodes.push(node);
      node.onended = () => (nodes = nodes.filter((x) => x !== node));
      if (loopHead) node.loopPlan = pass;
      node.meterData = { when: pending ? pending.meterData.when : when - skip, peaks };
      if (pending) {
        // Keep the previous buffer playing until its replacement is ready.
        const at = Math.max(ctx.currentTime, pending.meterData.when);
        pending.loopPlan = null;
        pending.stop(at);
        node.start(at, at - pending.meterData.when);
        continue;
      }
      if (turn && to === hi) node.onended = () => {
        if (ticket !== generation) return;
        stop(true);
        turn.next();
      };
      node.start(when, skip);
      if (experiment) $("listening").ready(experiment.name);
      if (metronome) scheduleClicks(skip ? origin : cursor, to, when);
      when += buffer.duration - skip;
      cursor = to;
      if (to === hi) {
        if (!repeat) break;
        cursor = lo;
      }
    }
  } catch (e) {
    if (ticket === generation) {
      stop();
      if (experiment) $("listenStatus").textContent = e.message;
      msg(e.message);
    }
  }
}
async function preview(pitch, vel = 96, live = null, cents = 0, voice = tr.voice, sample = null) {
  let length = live ? 7680 : 720;
  unlock();
  try {
    let plan = {
      bpm: 120,
      zones: model.plan.zones.filter((z) => z.track === ti),
      channels: model.plan.channels.filter((z) => z.track === ti),
      beats: 4,
      end: length,
      notes: [pitch].flat().map(key => ({
          start: 0,
          len: length,
          detune: 1200 * Math.log2(model.tuning / 440) + cents,
          pitch: key,
          vel,
          track: ti,
          gain: tr.gain / 100,
          pan: tr.pan / 100,
          voice,
      })),
    };
    if (sample) {
      const { zones = [], vst } = sample.item;
      plan.zones = zones.map(z => ({ ...z, track: ti }));
      if (vst) {
        plan.tempos = [];
        plan.regions = [];
        plan.instruments = [];
        plan.instruments[ti] = { ...vst, freeze: "-", parameters: vst.defaults };
        if (vst.plugin.startsWith("sf2:")) {
          plan = await renderVoices(safeAudioPlan(plan), vst.state);
          if (sample !== voiceSample) return;
        }
      }
    }
    let node = ctx.createBufferSource();
    node.buffer = await ctx.decodeAudioData(
      await request("audio/0/" + length, plan),
    );
    if (sample) {
      if (sample !== voiceSample || playing) return;
      sample.node = node;
      node.onended = () => { if (sample === voiceSample) voiceSample = null; };
    }
    if (live) {
      const { pending, key } = live;
      if (liveKeys.get(key) !== pending) {
        // A short tap can finish before the preview buffer arrives.
        if (pending.tap) {
          node.connect(outputNode());
          node.start(0,0,0.14);
        }
        return;
      }
      pending.node = node;
      pending.level = ctx.createGain();
      node.connect(pending.level);
      pending.level.connect(outputNode());
      // Keep the release callback until key-up even if the sample ends first.
    } else node.connect(outputNode());
    node.start();
  } catch (e) {
    if (!sample) msg(e.message);
    else if (sample === voiceSample) notice(e.message);
  }
}
click("play", () => (playing && !alternate ? stop() : start()));
click("stop", () => {
  if (alternate) return stop();
  $("waveform")?.stopReference?.();
  stop();
  tick = loop ? p.start : 0;
  $("listening").followInput();
});
click("home", () => seek(loop ? p.start : 0));
click("loop", () => {
  loop = !loop;
  $("loop").classList.toggle("on", loop);
  displayPlayback();
  refresh();
});
let lastTrackPaint = 0;
function updateSoundingTracks() {
  const now = performance.now();
  if (now-lastTrackPaint < 55) return;
  lastTrackPaint = now;
  const active = new Set();
  if (playing && anchor != null && ctx.currentTime >= anchor) {
    const plan = listeningRange?.plan ?? model.plan;
    for (const note of plan.notes)
      if (note.start<=tick && note.start+note.len>tick) active.add(note.track);
    for (const r of plan.regions)
      if (r.start<=tick && speed.seconds(tick)-speed.seconds(r.start)<r.length/44100) active.add(r.track);
  }
  $("arr").querySelectorAll(".lane").forEach((row,i)=>row.classList.toggle("sounding",active.has(i)));
}
function clock() {
  drawLevels();
  drawStripPeaks();
  if (playing && anchor != null) {
    // A live edit can extend the score beyond the audio already scheduled.
    const end = playbackBus.end;
    tick = playbackBus.position(ctx.currentTime);
    if (!alternate && !loop && tick >= end) {
      tick = listeningRange?.begin ?? 0;
      stop();
    }
  }
  if (playing && performance.now() > followUntil) {
    for (let [id, x, offset] of [
      ["timeline", trackWidth + (tick / model.bar) * barWidth, trackWidth],
      [
        "roll",
        54 +
          ((((tick - p.start) / p.factor) % (c.bars * model.bar)) / 960) * zoom,
        54,
      ],
    ]) {
      let el = $(id);
      if (
        x >= offset &&
        (x > el.scrollLeft + el.clientWidth - 8 || x < el.scrollLeft + offset)
      )
        el.scrollLeft = x - offset;
    }
  }
  let pad = (n, k) => String(Math.floor(n)).padStart(k, "0");
  const position = model.grid.position(tick);
  $("pos").textContent =
    pad(position.bar, 3) +
    "." +
    pad(position.beat, 2) +
    "." +
    pad(position.tick, 3);
  $("songHead").style.left = trackWidth + (tick / model.bar) * barWidth + "px";
  $("partHead").style.left =
    54 +
    ((((tick - p.start) / p.factor) % (c.bars * model.bar)) / 960) * zoom +
    "px";
  $("partHead").hidden = tick < p.start || tick >= p.stop;
  if (listeningRange) $("listening").clock(tick);
  updateSoundingTracks();
  requestAnimationFrame(clock);
}
function mix(t, values) {
  let v = { ...t, ...values };
  const text = ["mix", v.gain, v.pan, v.mute, v.solo].join(" ");
  if (t.mix == null) edit((lines) => lines.splice(t.end, 0, "  " + text));
  else replace(t.mix, text);
}
function select(i, j, keepPosition = false) {
  noteGroup.clear();
  onlyHere = false;
  ti = i;
  pi = j;
  selected = -1;
  $("roll").scrollLeft = 0;
  draw(true);
  if ($("studio").open && $("studio").classList.contains("docked"))
    ({ Compose: harmonyPanel, AI: controlPanel, Sound: soundPanel })[
      $("workspace").value
    ]?.();
  if (keepPosition || alternate) return;
  seek(p.start);
  $("timeline").scrollLeft = Math.max(
    0,
    (p.start / model.bar) * barWidth - barWidth,
  );
}
function trackIntent(track, place) {
  const from = Math.floor(model.grid.number(place.start));
  const to = Math.ceil(model.grid.number(place.stop)) - 1;
  return track.designs?.find(d => d.from <= to && d.to >= from);
}

function decorateTrack(el, track, i) {
  const tag = document.createElement("span");
  tag.className = "voiceTag";
  tag.textContent = track.vst?.plugin ?? voices[track.voice];
  tag.title = tag.textContent;
  el.querySelector(".spacer").after(tag);
  el.querySelectorAll(".clip").forEach((clip,j) => {
    const d = trackIntent(track, track.places[j]);
    const badge = document.createElement("button");
    badge.className = "intent";
    badge.textContent = d ? d.values.filter(Boolean).join(" · ") : "＋ メモ";
    badge.title = d ? d.from + "–" + d.to + "小節　" + badge.textContent : "この区間の設計を記録";
    badge.onpointerdown = e => e.stopPropagation();
    badge.onclick = () => {
      select(i,j);
      $("phraseIntent").focus();
    };
    clip.append(badge);
  });
}

function quickIntent() {
  const d = trackIntent(tr,p);
  const from = d?.from ?? Math.floor(model.grid.number(p.start));
  const to = d?.to ?? Math.ceil(model.grid.number(p.stop)) - 1;
  const field = $("phraseIntent");
  field.value = d?.values[2] ?? "";
  $("intentRange").textContent = from + "–" + to + " 小節";
  field.onkeydown = e => {
    if (!e.isComposing && e.key === "Enter") $("recordIntent").click();
  };
  click("recordIntent", () => {
    const values = d ? [...d.values] : Array(6).fill("");
    values[2] = field.value.trim();
    if (!values.some(Boolean)) return notice("設計の削除は楽曲設計で行えます");
    const line = "design " + JSON.stringify([from,to,...values]);
    edit(lines => {
      if (d) {
        const old = lines[d.row];
        lines[d.row] = old.slice(0, old.indexOf("design")) + line + old.slice(old.lastIndexOf("]")+1);
      } else lines.splice(tr.end,0,"  "+line);
    });
  });
}

let comparisonCache;
function comparisonPlace() {
  if (original === null) {
    comparisonCache = null;
    return;
  }
  const source = showA ? src : original;
  if (comparisonCache?.source !== source)
    comparisonCache = {source, song:parse(source)};
  const other = comparisonCache.song;
  const track = other.tracks.find(t => t.name === tr.name);
  const otherPlace = track?.places.find(q => q.name === p.name && q.bar === p.bar);
  return otherPlace;
}
function compareNotes(unit,otherPlace) {
  if(original===null) return;
  const clip = otherPlace?.clip;
  const delta = (otherPlace?.transpose ?? 0) - (p.transpose ?? 0);
  const velocityChanged = (otherPlace?.velocity ?? 100) !== (p.velocity ?? 100);
  const key = n => [n.start,n.pitch,n.len,n.vel,n.cents ?? 0,n.offsetMs ?? 0].join("/");
  const remaining = new Map();
  for (const n of clip?.notes ?? []) {
    const relative = delta ? {...n, pitch:n.pitch + delta} : n;
    const id = velocityChanged ? "previous:" + key(relative) : key(relative);
    if (!remaining.has(id)) remaining.set(id,[]);
    remaining.get(id).push(relative);
  }
  const layer = $("noteLayer");
  gridNotes.forEach((n,i) => {
    if (remaining.get(key(n))?.pop()) return;
    const item = layer.children[i];
    item.classList.add("difference");
    item.prepend(showA ? "− " : "+ ");
  });
  const ghosts = document.createDocumentFragment();
  for (const list of remaining.values()) for (const n of list) {
    if (n.pitch < 0 || n.pitch > 127) continue;
    const ghost = document.createElement("div");
    ghost.className = "priorNote";
    ghost.style.left = 54 + n.start*unit + "px";
    ghost.style.top = 25 + pitchRow(n.pitch) * rowHeight + "px";
    ghost.style.width = (drumRows?step()*unit:Math.max(4,n.len*unit)) + "px";
    ghost.textContent = (showA ? "+ " : "− ") + label(n.pitch);
    ghosts.append(ghost);
  }
  layer.append(ghosts);
}

function draw(selectionOnly = false, geometryOnly = false) {
  if (document.body.classList.contains("mixView")) mixView();
  const { tracks, plan, bar } = model;
  ti = clamp(ti, 0, tracks.length - 1);
  tr = tracks[ti];
  pi = clamp(pi, 0, tr.places.length - 1);
  p = tr.places[pi];
  if (p.section) onlyHere = false;
  c = onlyHere && !p.overrides ? localNotes(p, () => {}) : p.clip;
  gridClip=c;
  if(stepPattern()) {
    try { gridClip=stepScore().tracks[ti].places[pi].clip; }
    catch(err) { msg(err.message); }
  }
  gridNotes=gridClip.notes;
  $("focusSummary").textContent = [trackLabel(tr), p.name,
    Math.floor(model.grid.number(p.start)) + "–" + (Math.ceil(model.grid.number(p.stop))-1) + " 小節",
    tr.vst?.plugin ?? voices[tr.voice], original === null ? "" : showA ? "A 原案" : "B 変更案"].filter(Boolean).join("　/　");
  if ($("aiContent").dataset.target !== controlTarget()) controlPanel();
  $("tempo").value = model.displayBpm;
  $("beatUnit").value = model.beatUnit;
  $("meter").value = plan.beats;
  $("den").value = plan.denominator;
  $("tempoMap").textContent =
    "テンポと拍子" + ((model.tempoPoints.length + plan.meters.length) ? " (" + (model.tempoPoints.length + plan.meters.length) + ")" : "");
  $("undo").disabled = !past.length || showA;
  $("redo").disabled = !future.length || showA;
  for (let id of ["a", "b", "accept", "cancel"])
    $(id).hidden = $(id).disabled = original === null;
  for (let id of ["compare", "fresh", "open"])
    $(id).disabled = original !== null;
  syncBoard();
  displayPlayback();
  for (let id of [
    "add",
    "copy",
    "link",
    "code",
    "tempo",
    "meter",
    "den",
    "tempoMap",
  ])
    $(id).disabled = showA;
  $("unlink").disabled =
    showA || tr.places.filter((x) => x.name === c.name).length < 2;
  $("remove").disabled = showA || tr.places.length === 1;
  $("part").textContent = c.name + ($("unlink").disabled ? "" : " • 共有");
  $("count").textContent =
    tracks.length + " トラック　" + plan.notes.length + " 音";
  let bars = Math.max(12, Math.ceil(plan.end / bar) + 1),
    arr = $("arr");
  arr.style.width = trackWidth + bars * barWidth + "px";
  arr.style.setProperty("--bar", barWidth + "px");
  const ruler = (n, x, w, first) =>
    '<div class="ruler">' +
    Array.from(
      { length: n },
      (_, i) =>
        '<span style="left:' + (x + i * w) + 'px">' + (first + i) + "</span>",
    ).join("") +
    "</div>";
  if (selectionOnly === true && arr.querySelector(".lane")) {
    let rows = arr.querySelectorAll(".lane");
    arr
      .querySelectorAll(".active")
      .forEach((x) => x.classList.remove("active"));
    rows[ti].firstChild.classList.add("active");
    rows[ti].querySelectorAll(".clip")[pi].classList.add("active");
  } else {
    arr.innerHTML =
      (plan.meters.length
        ? model.grid.ruler(bars * bar, barWidth / bar, trackWidth)
        : ruler(bars, trackWidth, barWidth, 1)) +
      arrangementLane(model) +
      tracks
        .map(
          (t, i) =>
            '<div class="lane" style="--color:' +
            trackPaint(i) +
            '"><div class="row ' +
            (ti === i ? "active" : "") +
            '"><small>' +
            String(i + 1).padStart(2, "0") +
            "</small><b>" +
            t.name +
            '</b><div class="spacer"></div><button class="' +
            (t.mute ? "on" : "") +
            '" aria-label="ミュート" aria-pressed="' +
            Boolean(t.mute) +
            '">M</button><button class="' +
            (t.solo ? "on" : "") +
            '" aria-label="ソロ" aria-pressed="' +
            Boolean(t.solo) +
            '">S</button></div>' +
            t.places
              .map(
                (q, j) =>
                  '<div class="clip ' +
                  (ti === i && pi === j ? "active" : "") +
                  '" style="left:' +
                  (trackWidth + (q.start / bar) * barWidth) +
                  "px;width:" +
                  Math.max(2, ((q.stop - q.start) / bar) * barWidth - 2) +
                  'px">' +
                  q.name +
                  q.clip.notes
                    .map(
                      (n) =>
                        '<i style="left:' +
                        (n.start / bar) * barWidth +
                        "px;width:" +
                        Math.max(2, (n.len / bar) * barWidth) +
                        "px;top:" +
                        (39 - n.pitch / 6) +
                        'px"></i>',
                    )
                    .join("") +
                  "</div>",
              )
              .join("") +
            "</div>",
        )
        .join("") +
      '<button id="newtrack">＋ トラックを追加</button><div class="head" id="songHead"></div>';
    arr.querySelectorAll(".lane").forEach((el, i) => {
      let t = tracks[i],
        row = el.firstChild;
      row.querySelector("b").textContent = trackLabel(t);
      if (t.meta) {
        const title = row.querySelector("b");
        title.title = [t.name, t.meta.role, t.meta.memo]
          .filter(Boolean)
          .join("\n");
      }
      row.onclick = (e) => {
        if (e.target.closest("button")) return;
        const same = t.places.findIndex(q => q.start <= p.start && p.start < q.stop);
        select(i, Math.max(0,same), true);
      };
      row
        .querySelectorAll("button")
        .forEach(
          (btn, k) =>
            (btn.onclick = () =>
              mix(t, k ? { solo: 1 - t.solo } : { mute: 1 - t.mute })),
        );
      el.querySelectorAll(".clip").forEach((box, j) => {
        let q = t.places[j];
        box.onpointerdown = (e) => {
          if (e.button !== 0) return;
          box.setPointerCapture(e.pointerId);
          const hint = document.createElement("span");
          hint.className = "clipDrop";
          hint.style.cssText = "position:absolute;top:0;bottom:0;z-index:6;pointer-events:none;white-space:nowrap";
          const label = document.createElement("b");
          label.style.cssText = "background:#222;color:white;padding:2px 5px";
          hint.append(label);
          const edges = [...new Set(t.places.filter(x => x !== q).flatMap(x => [x.start, x.stop]))];
          let drop;
          box.onpointermove = (ev) => {
            if (showA) return;
            const delta = Math.max(
              1 - Math.floor(q.bar),
              Math.round((ev.clientX - e.clientX) / barWidth),
            );
            const x = ev.clientX - el.getBoundingClientRect().left - trackWidth;
            const under = x / barWidth * bar;
            const over = t.places.find(y => y !== q && y.start <= under && under < y.stop);
            // Anywhere on another clip inserts on its nearer side, so the target is never a thin line.
            const edge = over
              ? under < (over.start + over.stop) / 2 ? over.start : over.stop
              : edges.find(at => Math.abs(at / bar * barWidth - x) <= 6);
            const dest = delta ? model.grid.at(Math.floor(q.bar) + delta) : q.start;
            drop = clipDrop(t.places, q, edge, dest);
            const insert = edge != null;
            box.style.transform = insert ? "" : "translateX(" + (dest - q.start) / bar * barWidth + "px)";
            if (!drop.error && !drop.changes.size) return hint.remove();
            // Keep the line clear of the playhead at the start of the song.
            hint.style.left = trackWidth + (edge ?? dest) / bar * barWidth + (edge === 0 ? 3 : 0) + "px";
            hint.style.borderLeft = insert ? "3px solid #d34b16" : "";
            label.textContent = drop.error || ((insert ? "挿入" : "移動") +
              (fixedAutomation(t) ? "　音量以外のパートのオートメーションは元の位置に残ります" : ""));
            el.append(hint);
            label.style.position = "absolute";
            label.style.right = hint.getBoundingClientRect().left + label.offsetWidth > $("timeline").getBoundingClientRect().right ? "3px" : "";
          };
          const clear = () => {
            hint.remove();
            box.style.transform = "";
            box.onpointermove = box.onpointerup = box.onpointercancel = box.onlostpointercapture = null;
            cancelClipDrag = null;
            if (box.hasPointerCapture(e.pointerId)) box.releasePointerCapture(e.pointerId);
          };
          cancelClipDrag = box.onpointercancel = box.onlostpointercapture = clear;
          box.onpointerup = () => {
            clear();
            if (drop?.error) return msg(drop.error);
            if (drop?.changes.size && !editPlacement(t, lines => {
              for (const [item, text] of drop.changes) {
                if (item.implicit) lines.splice(item.row, 0, "  " + text);
                else lines[item.row] = lines[item.row].replace(/\S.*/, text);
              }
            })) return;
            select(i, j);
          };
        };
      });
      decorateTrack(el,t,i);
      volumeLine(el, t, i);
      for (let r of t.regions ?? []) {
        let m = timeline(plan),
          block = document.createElement("div");
        block.className = "audioBlock";
        block.style.left = trackWidth + (r.start / bar) * barWidth + "px";
        block.style.width =
          Math.max(
            3,
            ((m.tick(m.seconds(r.start) + r.length / 44100) - r.start) / bar) *
              barWidth,
          ) + "px";
        block.title = "音声素材 " + r.id.slice(0, 8);
        block.onclick = () => {
          select(i, 0);
          seek(r.start);
          soundPage = "2";
          soundPanel();
        };
        el.append(block);
      }
    });
    click("newtrack", () => {
      let n = tracks.length + 1;
      while (tracks.some((x) => x.name === "Track_" + n)) n++;
      if (update(src + "\n" + trackText("Track_" + n)))
        select(tracks.length, 0);
    });
    arr.firstChild.onclick = (e) =>
      seek(
        Math.round(
          ((e.clientX - arr.getBoundingClientRect().left - trackWidth) / barWidth) *
            plan.beats,
        ) *
          (3840 / plan.denominator),
      );
  }
  repeatSelection.draw();
  $("refLane").alignWave?.();
  if (geometryOnly) return;
  inspect();
  piano(ruler);
}
function trackLabel(t) {
  if (t.meta?.display_name) return t.meta.display_name;
  if (!/^Track_\d+$/.test(t.name)) return t.name;
  return (t.vst?.plugin ?? voices[t.voice]) + " " + Number(t.name.slice(6));
}
function trackLabelFor(name) {
  const track = model.tracks.find(t => t.name === name);
  return track ? trackLabel(track) : name;
}
function chosenVoice() {
  return $("applyTone") && !$("applyTone").disabled ? $("voice").selectedIndex : tr.voice;
}
function changeVoice(lines, voice) {
  const text = 'instrument "' + voices[voice] + '"';
  if (tr.instrument == null) lines.splice(tr.end, 0, "  " + text);
  else patch(lines, tr.instrument, text);
}
function inspect() {
  let n = gridNotes.find((x) => noteKey(x) === selected);
  const inspector = $("inspect");
  const previous = inspector.dataset.target;
  const pendingVoice = previous && JSON.parse(previous)[0] === ti &&
    $("applyTone") && !$("applyTone").disabled ? $("voice").selectedIndex : null;
  inspector.dataset.target = JSON.stringify([ti, pi, !!n]);
  inspector.innerHTML = `
${
  n
    ? `<div class="inspectBlock noteEditor"><div class="inspectHead">ノート <strong>${label(n.pitch)}</strong><button id="del">削除</button></div>
<div class="noteFields"><label>強さ<input type="number" id="vel" value="${n.vel}"></label>
<label>ずれ (ms)<input id="noteOffset" type="number" min="-2000" max="2000" value="${n.offsetMs ?? 0}"></label>
<label>音程 (cent)<input id="noteCents" type="number" min="-1200" max="1200" step="any" value="${n.cents ?? 0}"></label></div></div>`
    : ""
}
<div class="inspectBlock">
<div class="inspectHead">トラック ${String(ti + 1).padStart(2, "0")}<button id="metaEdit">名前と色</button></div>
<div class="trackFields"><input id="rename" aria-label="トラック名"><label>楽器<select id="voice" aria-label="内蔵音色">${voices.map((v) => "<option>" + v + "</option>").join("")}</select></label><button id="testTone">試奏</button></div>
${["gain", "pan"]
  .map(
    (
      key,
      i,
    ) => `<div class="fader"><label for="${key}">${i ? "定位" : "音量"}</label>
<input type="range" id="${key}" min="${i ? -100 : 0}" max="${i ? 100 : 150}" value="${tr[key]}">
<input type="number" id="${key}Value" aria-label="${i ? "定位" : "音量"}の数値" min="${i ? -100 : 0}" max="${i ? 100 : 150}" value="${tr[key]}"></div>`,
  )
  .join("")}
<div class="trackActions"><button id="sound">音源</button><button id="fx">エフェクト</button><button id="harmony">楽曲設計</button></div></div>
<div class="inspectBlock"><div class="inspectHead">クリップ <span id="clipName"></span><button id="transform">移調・変換</button></div>
<div class="clipFields"><label>開始小節<input type="number" id="bar" value="${Math.floor(p.bar)}"></label><label>長さ (小節)<input type="number" id="bars" value="${c.bars}"></label></div>
<div id="clipLinks"></div>
${c.generated ? "<small>関数と同期中</small>" : c.origin ? '<button id="resync">再同期を比較</button> <button id="independent">同期元を解除</button>' : ""}</div>
<div class="inspectBlock trackFooter"><button id="render">区間書き出し</button><button id="deleteTrack">トラックを削除</button></div>`;
  $("rename").value = trackLabel(tr);
  $("voice").closest(".trackFields").after(Object.assign(document.createElement("div"), {
    innerHTML: '<div id="quickVoice"><small id="currentTone"></small><button id="baseTone">元の楽器</button><button id="resetTone">取消</button><button id="applyTone">トラックに適用</button></div><div id="intentLine"><small id="intentRange"></small><input id="phraseIntent" aria-label="区間の設計" placeholder="フレーズのメモ"><button id="recordIntent">保存</button></div>'
  }));
  quickIntent();
  $("clipName").textContent = c.name;
  if (previous !== inspector.dataset.target) inspector.scrollTop = 0;
  if (c.origin) {
    $("resync").disabled = original !== null;
    click("independent", () => replace(c.originRow, ""));
    click("resync", () => {
      const lines = model.lines.slice();
      patch(lines, c.row, "clip " + c.name + " = " + c.origin);
      lines.splice(c.row + 1, c.end - c.row);
      const next = lines.join("\n");
      try {
        parse(next);
      } catch (e) {
        return msg(e.message);
      }
      $("compare").click();
      update(next);
    });
  }
  $("transform").disabled = !!p.section;
  click("transform", transformPanel);
  const uses = tr.places.filter((q) => q.name === c.name).length;
  if ((uses > 1 || p.overrides) && !p.section) {
    let local = document.createElement("button");
    local.id = "onlyHere";
    local.textContent = p.overrides
      ? "個別の編集を破棄"
      : onlyHere
        ? "この位置のみ編集中"
        : "この位置だけ編集（" + uses + "か所で共有中）";
    local.title = "この位置のクリップだけを編集します。個別の編集を破棄すると共有元の音に戻ります。";
    local.onclick = () => {
      if (p.overrides) {
        onlyHere = false;
        replace(p.row, placeText({ ...p, overrides: [] }, p.bar));
      } else {
        onlyHere = !onlyHere;
        selected = -1;
        noteGroup.clear();
        draw();
      }
    };
    $("clipLinks").append(local);
    if (p.overrides) {
      const promote = document.createElement("button");
      promote.textContent = "共有元を更新";
      promote.onclick = () => {
        onlyHere = false;
        edit((lines) => {
          patch(lines, p.row, placeText({ ...p, overrides: [] }, p.bar));
          lines.splice(c.row, c.end - c.row + 1, ...isolatedText(c, c.name));
        });
      };
      local.after(promote);
      const orphans = c.notes.filter((n) => n.orphaned);
      if (orphans.length) {
        const warning = document.createElement("div"),
          detach = document.createElement("button");
        warning.id = "lostLinks";
        warning.textContent =
          "共有元の音符が見つかりません。個別の音符として保持中　" +
          orphans
            .slice(0, 8)
            .map((n) => label(n.pitch) + " @" + n.start)
            .join("、") +
          "（" +
          orphans.length +
          "音）";
        detach.textContent = "この配置に固定";
        detach.title = "共有元に同じ音が戻っても、この音は独立したままにします";
        detach.onclick = () => {
          const lost = new Set(orphans.map((n) => n.localKey)),
            taken = new Set(p.overrides.map((v) => v.split("=")[0]));
          let counter = 0;
          const overrides = p.overrides.map((v) => {
            const [id, body] = v.split("=");
            if (!lost.has(id)) return v;
            while (taken.has("extra" + counter)) counter++;
            return "extra" + counter++ + "=" + body;
          });
          replace(p.row, placeText({ ...p, overrides }, p.bar));
        };
        warning.append(detach);
        promote.after(warning);
      }
    }
  }
  click("metaEdit", metaPanel);
  click("sound", () => workspace("Sound"));
  click("harmony", () => workspace("Compose"));
  click("fx", fxPanel);
  click("render", renderPanel);
  $("voice").selectedIndex = tr.voice;
  bindVoiceSample($("voice"), () => ({ voice: $("voice").selectedIndex, zones: tr.zones }),
    $("voice").closest(".trackFields").nextElementSibling);
  if (tr.vst) {
    const bank = tr.vst.plugin.match(/^sf2:(\d+):(\d+)$/),
      stateId = tr.vst.state,
      picker = $("voice");
    picker.add(
      new Option(
        bank ? "SF2 " + bank[1] + "/" + bank[2] : tr.vst.plugin,
        "external",
        true,
        true,
      ),
    );
    picker.disabled = true;
    picker.title = "音源パネルで音色を変更";
    if (bank)
      soundBanks()
        .then((banks) => {
          const preset = banks
            .find((b) => b.id === stateId)
            ?.presets.find(
              (p) => p.bank === +bank[1] && p.program === +bank[2],
            );
          if (preset && picker.isConnected)
            picker.selectedOptions[0].text = preset.name;
        })
        .catch(() => {});
  }
  const empty = !tr.performance?.length && !tr.regions?.length;
  $("applyTone").hidden = empty;
  $("currentTone").textContent = "現在の音色　" + (tr.vst?.plugin ?? voices[tr.voice]);
  $("applyTone").disabled = true;
  $("testTone").disabled = !!tr.vst;
  $("voice").onchange = () => {
    $("applyTone").disabled = $("voice").selectedIndex === tr.voice || showA;
    if (empty && !$("applyTone").disabled) $("listening").applyVoice();
    else $("listening").syncPads();
  };
  if (!empty && !tr.vst && pendingVoice != null && !showA) {
    $("voice").selectedIndex = pendingVoice;
    $("voice").onchange();
  }
  function hearTone(voice) {
    stopVoiceSample();
    if (!model.plan.notes.some(x=>x.track===ti && x.start>=p.start && x.start<p.stop))
      return preview(n?.pitch ?? c.notes[0]?.pitch ?? 60, 96, null, 0, voice);
    const plan = {...model.plan, notes:model.plan.notes.map(x=>x.track===ti ? {...x,voice} : x)};
    start({plan,begin:p.start,end:p.stop,name:"音色 "+voices[voice]});
  }
  click("testTone", () => hearTone($("voice").selectedIndex));
  click("baseTone", () => hearTone(tr.voice));
  click("resetTone", () => {
    stopVoiceSample();
    if (listeningRange?.name.startsWith("音色 ")) stop();
    $("voice").selectedIndex = tr.voice;
    $("voice").onchange();
    $("voice").focus();
  });
  click("applyTone", () => $("listening").applyVoice());
  $("rename").onchange = (e) => {
    if (e.target.value === trackLabel(tr)) return;
    edit((lines) => {
      patch(lines, tr.row, "track " + e.target.value + " {");
      for (let other of model.tracks) {
        let r = other.route;
        if (r?.source === tr.name)
          patch(
            lines,
            r.row,
            ["route", r.bus, e.target.value, r.depth].join(" "),
          );
      }
    });
  };
  for (let k of ["gain", "pan"]) {
    const field = $(k + "Value"),
      slider = $(k);
    paintFader(slider);
    slider.oninput = () => (field.value = slider.value);
    field.onchange = () => {
      if (!field.value || !field.checkValidity()) {
        field.value = slider.value;
        return;
      }
      slider.value = field.value;
      mix(tr, { [k]: +field.value });
    };
    field.onkeydown = (e) => {
      if (e.key === "Enter") field.blur();
      if (e.key === "Escape") {
        field.value = slider.value;
        field.blur();
      }
    };
    $(k).onchange = (e) => mix(tr, { [k]: Number(e.target.value) });
  }
  $("bar").onchange = (e) => editPlacement(tr, lines => movePlacement(lines,p,e.target.value));
  $("bars").onchange = (e) =>
    editPlacement(tr,(lines) => {
      if (c.generated) return detachClip(lines, c.notes, e.target.value);
      if (c.size == null) lines.splice(c.end, 0, "    bars " + e.target.value);
      else patch(lines, c.size, "bars " + e.target.value);
      if (c.span) patch(lines, c.spanRow, "");
    });
  $("deleteTrack").disabled = model.tracks.length === 1;
  click("deleteTrack", () =>
    edit((l) => l.splice(tr.row, tr.end - tr.row + 1)),
  );
  if (n) {
    const revise=next=>drumTrack(tr) ? drumEdit([n],next?[next]:[]) : next ? reviseNote(n,next) : removeNote(n);
    $("noteCents").onchange = (e) => {
      if (e.target.value && e.target.checkValidity())
        revise({ ...n, cents: +e.target.value });
      else msg("セント値を確認してください");
    };
    $("noteOffset").onchange = (e) => {
      if (!e.target.value || !e.target.checkValidity())
        return msg("ずれは±2000ms以内の整数です");
      revise({ ...n, offsetMs: +e.target.value });
    };
    $("vel").onchange = (e) => revise({ ...n, vel: +e.target.value });
    click("del", () =>
      noteGroup.size > 1
        ? batchNotes(selectedNotes(), () => null)
        : revise(null),
    );
  }
}
function unique() {
  let i = 1;
  while (tr.clips.some((x) => x.name === "part" + i)) i++;
  return "part" + i;
}
for (let id of ["add", "copy", "link"])
  click(id, () => {
    let name = id === "link" ? c.name : unique(),
      at = Math.max(
        ...tr.places.map((q) => Math.ceil(model.grid.number(q.stop))),
      ),
      j = tr.places.length;
    if (
      editPlacement(tr,(lines) => {
        let copy = [];
        if (id === "add") copy = ["  clip " + name + " {", "    bars 4", "  }"];
        if (id === "copy") {
          copy = lines.slice(c.row, c.end + 1);
          patch(
            copy,
            0,
            "clip " + name + (c.generated ? " = " + c.generated : " {"),
          );
        }
        if (p.implicit) copy.unshift("  at bar 1 use " + c.name);
        lines.splice(tr.end, 0, ...copy, "  at bar " + at + " use " + name);
      }, id === "add" ? null : p)
    )
      select(ti, j);
  });
click("unlink", () => {
  selected = -1;
  onlyHere = false;
  if (p.overrides) {
    const name = unique();
    edit((lines) => {
      patch(lines, p.row, placeText({ ...p, name, overrides: [] }, p.bar));
      lines.splice(p.row, 0, ...isolatedText(c, name));
    });
  } else edit((lines) => fork(lines, p, unique()));
});
click("remove", () =>
  edit((l) => l.splice(p.row, (p.blockEnd ?? p.row) - p.row + 1)),
);

$("meter").onchange = $("den").onchange = () =>
  replace(
    model.lines.findIndex((l) => l.trim().startsWith("meter ")),
    "meter " + $("meter").value + "/" + $("den").value,
  );

function tempoText(value, unit) {
  return "tempo " + value + (unit === "1/4" ? "" : " " + unit);
}
function convertBeat(value, from, to) {
  return Math.round(((value * fraction(from)) / fraction(to)) * 1e8) / 1e8;
}
$("beatUnit").onchange = () => {
  const unit = $("beatUnit").value;
  if ($("keepTempo").value === "speed")
    $("tempo").value = convertBeat(model.displayBpm, model.beatUnit, unit);
  changeInitialTempo($("keepTempo").value === "speed");
};
let priorUnit = "1/4";
$("mapUnit").onchange = () => {
  const unit = $("mapUnit").value;
  if ($("keepTempo").value === "speed")
    $("newBpm").value = convertBeat(+$("newBpm").value, priorUnit, unit);
  priorUnit = unit;
};
$("tempo").onchange = () => changeInitialTempo(false);
function changeInitialTempo(keepSpeed) {
  return edit((lines) => {
    patch(
      lines,
      model.lines.findIndex((l) => l.trim().startsWith("tempo ")),
      tempoText($("tempo").value, $("beatUnit").value),
    );
    const point = model.tempoPoints[0];
    if (point?.tick === 0) {
      const unit = $("beatUnit").value;
      const quarter = convertBeat(+$("tempo").value, unit, "1/4");
      const us = keepSpeed ? point.us : Math.round(60000000 / quarter);
      patch(
        lines,
        point.row,
        ["tempo_at", 0, us, point.shape, unit === "1/4" ? null : unit]
          .filter((x) => x != null)
          .join(" "),
      );
    }
  });
}
function showPoints() {
  $("points").replaceChildren();
  model.plan.meters.forEach(([at, n, d], i) => {
    const b = document.createElement("button");
    b.textContent = model.grid.number(at) + " 小節　" + n + "/" + d + " ×";
    b.onclick = () => {
      replace(model.meterRows[i], "");
      showPoints();
    };
    $("points").append(b);
  });
  for (let t of model.tempoPoints) {
    let btn = document.createElement("button");
    btn.textContent =
      model.grid.number(t.tick).toFixed(2) +
      " 小節　" +
      t.unit +
      " · " +
      convertBeat(60000000 / t.us, "1/4", t.unit).toFixed(2) +
      " BPM　" +
      (t.shape ?? "") +
      " ×";
    btn.onclick = () => {
      replace(t.row, "");
      showPoints();
    };
    $("points").append(btn);
  }
}
click("tempoMap", () => {
  $("atBar").value = Math.floor(model.grid.number(tick));
  priorUnit = $("mapUnit").value = model.beatUnit;
  $("newBpm").value = model.displayBpm;
  showPoints();
  $("map").showModal();
});
click("setMeter", () => {
  let bar = +$("atBar").value;
  if (!Number.isInteger(bar) || bar < 2)
    return msg("冒頭の拍子は上部で指定してください");
  let at = model.grid.at(bar);
  let i = model.plan.meters.findIndex((m) => m[0] >= at);
  let text =
    "meter_at " + at + " " + $("meterN").value + "/" + $("meterD").value;
  if (i >= 0 && model.plan.meters[i][0] === at)
    replace(model.meterRows[i], text);
  else
    edit((lines) =>
      lines.splice(i < 0 ? model.tracks[0].row : model.meterRows[i], 0, text),
    );
  showPoints();
});
click("setTempo", () => {
  let at = model.grid.at(Number($("atBar").value)),
    bpm = convertBeat(Number($("newBpm").value), $("mapUnit").value, "1/4");
  if (!Number.isInteger(at) || at < 0 || bpm < 30 || bpm > 300) return;
  let point = model.tempoPoints.find((t) => t.tick >= at);
  let text =
    "tempo_at " +
    at +
    " " +
    Math.round(60000000 / bpm) +
    ($("tempoShape").value ? " " + $("tempoShape").value : "") +
    ($("mapUnit").value === "1/4" ? "" : " " + $("mapUnit").value);
  edit((lines) => {
    if (at === 0)
      patch(
        lines,
        lines.findIndex((l) => l.trim().startsWith("tempo ")),
        tempoText($("newBpm").value, $("mapUnit").value),
      );
    if (point?.tick === at) patch(lines, point.row, text);
    else
      lines.splice(
        point?.row ??
          (model.tempoPoints.at(-1)?.row + 1 || model.tracks[0].row),
        0,
        text,
      );
  });
  showPoints();
});

function zoomRows(direction, y) {
  const roll=$("roll");
  if(cancelNoteDrag) return;
  const step=rowHeight<6 || (rowHeight===6 && direction<0) ? 1 : 2;
  const next=clamp(rowHeight+direction*step,1,36);
  const offset=y ?? (roll.clientHeight-25)/2;
  const top=(roll.scrollTop+offset)*next/rowHeight-offset;
  if(next===rowHeight) return;
  localStorage.rowHeight=rowHeight=next;
  draw();
  roll.scrollTop=top;
  paintParts();
}
click("rowMinus",()=>zoomRows(-1));
click("rowPlus",()=>zoomRows(1));
click("minus", () => {
  zoom = Math.max(12, zoom * 0.75);
  draw();
});
click("plus", () => {
  zoom = Math.min(320, (zoom * 4) / 3);
  draw();
});
$("snap").onchange = draw;
function removeNote(n) {
  selected = -1;
  reviseNote(n, null);
}
function inputLength() {
  const len = Number($("noteLength").value);
  return Number.isSafeInteger(len) && len > 0 ? len : 960;
}
function rememberLength(len) {
  const menu = $("noteLength");
  menu.value = String(len);
  if (!menu.value) {
    menu.querySelector("[data-custom]")?.remove();
    const option = new Option(len + " tick", len);
    option.dataset.custom = "";
    menu.add(option);
    menu.value = String(len);
  }
}
let cancelNoteDrag, cancelClipDrag;
const drumTrack = t => voices[t.voice] === "Drums" ||
  model.patterns.some(x => x.name === t.apply && x.steps) || !!t.drumGrid;
let showParts = localStorage.otherParts !== "off", openedPart, partRows;
click("otherParts", () => {
  showParts = !showParts;
  localStorage.otherParts = showParts ? "on" : "off";
  syncParts();
});
function syncParts() {
  const roll = $("roll"), key = [songIdentity, ti, pi].join("/");
  const opening = key !== openedPart;
  openedPart = key;
  $("otherParts").classList.toggle("on", showParts);
  $("otherParts").setAttribute("aria-pressed", String(showParts));
  partRows = new Map();
  if (showParts) {
    const include = model.tracks.map((t,i) => i !== ti && drumTrack(t) === !!drumRows);
    const stop = Math.min(p.stop, p.start + c.bars * model.bar * p.factor);
    let first = Infinity, center;
    for (const n of model.plan.notes) {
      if (!include[n.track] || n.start >= stop || n.start+n.len <= p.start) continue;
      let pitch = n.pitch - (p.transpose ?? 0);
      if (p.invert != null) pitch = 2*p.invert - pitch;
      if (pitch < 0 || pitch > 127) continue;
      const start = Math.max(n.start,p.start), end = Math.min(n.start+n.len,stop);
      if (!partRows.has(pitch)) partRows.set(pitch, []);
      partRows.get(pitch).push({start,end,track:n.track});
      if (start < first) { first = start; center = pitch; }
    }
    for (const row of partRows.values()) {
      row.sort((a,b) => a.start-b.start);
      // A sustained note can reach into view from before several shorter notes.
      let lastEnd = 0;
      for (const n of row) n.lastEnd = lastEnd = Math.max(lastEnd,n.end);
    }
    if (opening && !c.notes.length && center != null)
      roll.scrollTop = 25 + (pitchRow(center)+.5) * rowHeight - roll.clientHeight/2;
  }
  paintParts();
}
function paintParts() {
  const layer = $("otherNotes"), roll = $("roll");
  if (!layer) return;
  if (!partRows.size) return layer.replaceChildren();
  const unit = zoom / (960*p.factor);
  const left = roll.scrollLeft, right = left + roll.clientWidth - 54;
  const top = roll.scrollTop, bottom = top + roll.clientHeight - 25;
  let count = 0;
  for (let i = Math.floor(top / rowHeight); i * rowHeight < bottom; i++) {
    const row = partRows.get(rowPitch(i));
    if (!row) continue;
    let lo = 0, hi = row.length;
    while (lo < hi) {
      const mid = (lo+hi) >> 1;
      if ((row[mid].lastEnd-p.start)*unit <= left) lo = mid+1;
      else hi = mid;
    }
    for (; lo < row.length; lo++) {
      const n = row[lo];
      const x = (n.start-p.start)*unit;
      if (x >= right) break;
      const end = (n.end-p.start)*unit;
      if (end <= left) continue;
      const bar = layer.children[count++] ?? layer.appendChild(document.createElement("i"));
      bar.style.left = 54 + x + "px";
      bar.style.top = 25 + Math.floor(rowHeight/5) + i * rowHeight + "px";
      bar.style.width = Math.max(2,end-x) + "px";
      bar.title = trackLabel(model.tracks[n.track]);
      bar.style.setProperty("--part", trackPaint(n.track));
    }
  }
  while (layer.childElementCount > count) layer.lastChild.remove();
}
$("roll").addEventListener("scroll", paintParts);
new ResizeObserver(paintParts).observe($("roll"));
function piano(ruler) {
  let g = $("grid"),
    unit = zoom / 960;
  g.style.width =
    54 +
    gridNotes.reduce((end,n)=>Math.max(end,n.start+n.len),gridClip.bars*model.bar) *
      unit +
    "px";
  for (let [k, v] of Object.entries({
    bar: model.bar * unit,
    beat: zoom,
    step: step() * unit,
    color: trackPaint(ti),
  }))
    g.style.setProperty("--" + k, k === "color" ? v : v + "px");
  g.classList.toggle("roleColor", ti < 2 && !tr.meta?.color);
  const isDrums = drumTrack(tr), otherPlace=comparisonPlace();
  drumRows=isDrums ? [...new Set(drumPads.map(([,pitch])=>pitch).concat(
    model.tracks.filter(drumTrack).flatMap(t=>(t.performance??[]).map(n=>n.pitch)),gridNotes.map(n=>n.pitch),
    otherPlace?.clip.notes.map(n=>n.pitch+(otherPlace.transpose??0)-(p.transpose??0))??[]
  ))].sort((a,b)=>b-a) : null;
  g.classList.toggle("drums",isDrums);
  $("drumTools").querySelectorAll("[data-vel]").forEach(b=>b.disabled=showA || selected===-1);
  $("steps").hidden=!hasSteps();
  $("drumTools").hidden=!isDrums;
  const shared=!onlyHere && !p.overrides && (tr.places.some(q=>q!==p && q.name===p.name) ||
    (c.shared && !stepPattern() && model.tracks.some(t=>t!==tr && t.clips.includes(c))));
  $("extendDrums").textContent="1小節目の刻みを最後まで"+(shared?"（共有先も）":"");
  $("extendDrums").disabled=showA || !gridNotes.some(n=>n.start<model.bar) || (gridClip.span??gridClip.bars*model.bar)<=model.bar;
  g.style.setProperty("--row",rowHeight+"px");
  g.classList.toggle("compact",rowHeight<14);
  let signature = [rowHeight,gridClip.bars, model.bar, unit, p.bar, drumRows, !!externalKit()].join("/");
  if (g.dataset.signature !== signature) {
    g.dataset.signature = signature;
    g.innerHTML =
      ruler(gridClip.bars, 54, model.bar * unit, p.bar) +
      Array.from(
        { length: drumRows?.length??128 },
        (_, i) =>
          '<div class="pitch ' +
          (!isDrums && label(127 - i).includes("#") ? "black" : "") +
          '"><div class="key">' +
          (isDrums ? drumName(rowPitch(i)) : rowHeight<14 && (127-i)%12 ? "" : label(127-i)) +
          "</div></div>",
      ).join("") +
      '<div id="otherNotes" aria-hidden="true"></div><div id="noteLayer"></div><div class="head" id="partHead"></div>';
  }
  $("noteLayer").innerHTML = gridNotes
    .map(
      (n,i) =>
        '<div class="note ' +
        (isDrums ? (n.vel>=102?"loud ":n.vel<69?"soft ":"normal ") : "") +
        (noteKey(n) === selected || noteGroup.has(noteKey(n)) ? "sel" : "") +
        '" data-row="' +
        (n.key ?? n.row) + (isDrums ? '" data-hit="'+i : "") +
        '" style="left:' +
        (54 + n.start * unit) +
        "px;top:" +
        (25 + pitchRow(n.pitch) * rowHeight) +
        "px;width:" +
        (isDrums ? step()*unit : Math.max(4, n.len * unit)) +
        'px">' +
        (isDrums ? (n.vel>=102?"強":n.vel<69?"弱":"") : label(n.pitch)+"<i></i>") + "</div>",
    )
    .join("");
  g.classList.toggle("emptyClip", !gridNotes.length);
  compareNotes(unit,otherPlace);
  $("listening").sync?.();
  syncParts();
  g.oncontextmenu = (e) => e.preventDefault();
  g.onpointerdown = (e) => {
    let r = g.getBoundingClientRect(),
      x = e.clientX - r.left - 54,
      y = e.clientY - r.top - 25;
    let pitch = rowPitch(Math.floor(y / rowHeight)),
      s = step(),
      max = c.bars * model.bar;
    if (e.target.closest(".ruler"))
      return seek(
        p.start +
          Math.round(p.factor * clamp(Math.round(x / unit / s) * s, 0, max)),
      );
    if (e.target.closest(".key")) return preview(pitch,96,null,0,chosenVoice());
    if (y<0 || y>=(drumRows?.length??128)*rowHeight) return;
    if (showA) return;
    let el = e.target.closest(".note");
    if(isDrums && x>=0) {
      const hit=el && gridNotes[+el.dataset.hit];
      if(hit && (e.shiftKey || e.ctrlKey || e.button===2)) {
        noteGroup.clear();
        selected=noteKey(hit);
        draw();
        return;
      }
      return drumStroke(e,pitch,unit,hit);
    }
    // Give thin notes a larger grab area without covering neighbouring notes.
    if(!el && rowHeight<6 && x>=0 && e.button===0) {
      for(let dy=1;dy<=Math.floor((7-rowHeight)/2) && !el;dy++)
        for(const offset of [-dy,dy]) {
          el=g.ownerDocument.elementFromPoint(e.clientX,e.clientY+offset)?.closest("#noteLayer .note");
          if(el) break;
        }
    }
    if (!el) {
      if (e.button !== 0 || x < 0 || x / unit >= max) return;
      let n = { start: Math.floor(x / unit / s) * s, pitch, len: inputLength(), vel: 96 };
      let added;
      if (onlyHere || p.overrides) added = writeOverrides([], null, [n]);
      else {
        selected = c.end;
        added = edit((l) => {
          if (c.generated) return detachClip(l, [...c.notes, n]);
          if (c.span && n.start >= c.span) patch(l, c.spanRow, "");
          l.splice(c.end, 0, "    " + noteText(n));
        });
      }
      if (added) {
        $("listening").moveInput(n.start + n.len);
        preview(pitch);
      }
      return;
    }
    let n = c.notes.find((n) => String(n.key ?? n.row) === el.dataset.row);
    if (e.button === 2) return removeNote(n);
    if (e.shiftKey || e.ctrlKey) return toggleNote(n);
    if (!noteGroup.has(noteKey(n))) {
      noteGroup.clear();
      g.querySelectorAll(".sel").forEach((x) => x.classList.remove("sel"));
    }
    selected = n.key ?? n.row;
    $("listening").sync?.();
    el.classList.add("sel");
    inspect();
    if ($("aiContent").dataset.target !== controlTarget()) controlPanel();
    const beforeDrag = src;
    let resize = e.target === el.querySelector("i"),
      next = { ...n };
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (ev) => {
      let delta = Math.round((ev.clientX - e.clientX) / unit / s) * s;
      if (resize) next.len = Math.max(s, n.len + delta);
      else {
        next.start = clamp(n.start + delta, 0, max - s);
        next.pitch = clamp(
          n.pitch - Math.round((ev.clientY - e.clientY) / rowHeight),
          0,
          127,
        );
      }
      el.style.left = 54 + next.start * unit + "px";
      el.style.width = Math.max(4, next.len * unit) + "px";
      el.style.top = 25 + (127 - next.pitch) * rowHeight + "px";
    };
    const release = () => {
      el.onpointermove = el.onpointerup = el.onpointercancel = el.onlostpointercapture = null;
      cancelNoteDrag = null;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    };
    cancelNoteDrag = el.onpointercancel = el.onlostpointercapture = () => {
      release();
      draw();
    };
    el.onpointerup = () => {
      release();
      if (
        n.start !== next.start ||
        n.len !== next.len ||
        n.pitch !== next.pitch
      )
        if (noteGroup.size > 1)
          batchNotes(selectedNotes(), (x) => ({
            ...x,
            start: x.start + next.start - n.start,
            pitch: x.pitch + next.pitch - n.pitch,
            len: x.len + next.len - n.len,
          }));
        else reviseNote(n, next);
      if (resize && next.len !== n.len && src !== beforeDrag) rememberLength(next.len);
      preview(next.pitch, next.vel, null, next.cents);
    };

  };
}
click("commands", commandPalette);
document.onkeydown = (e) => {
  if (e.key === "Escape" && cancelClipDrag) {
    e.preventDefault();
    return cancelClipDrag();
  }
  if (e.key === "Escape" && cancelNoteDrag) {
    e.preventDefault();
    return cancelNoteDrag();
  }
  if (!e.defaultPrevented && $("listening").typePlay?.(e)) return;
  if (e.isComposing || e.defaultPrevented || e.target.isContentEditable) return;
  if (e.ctrlKey && e.code === "KeyS" && !e.altKey) {
    const saveAction = shortcutTarget(e);
    if (saveAction === "save" || saveAction === "saveAs") {
      e.preventDefault();
      $(saveAction).click();
      return;
    }
  }
  if (
    document.querySelector("dialog[open]:not(.docked)") ||
    /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)
  )
    return;
  if (e.target.closest?.("button,[role=tab]") && ["Space","Enter"].includes(e.code)) return;
  if (e.key === "Backspace" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey &&
      $("listening").backstep?.()) {
    e.preventDefault();
    return;
  }
  if (repeatSelection.key(e) || editKey(e)) {
    e.preventDefault();
    return;
  }
  let id = shortcutTarget(e);
  if (id?.startsWith("focus.")) {
    e.preventDefault();
    focusControl(id.slice(6));
    return;
  }
  if (id?.startsWith("panel.")) {
    e.preventDefault();
    revealTile(id.slice(6));
    return;
  }
  if (id?.startsWith("workspace.")) {
    e.preventDefault();
    workspace(id.slice(10));
    return;
  }
  if (id && $(id)) {
    e.preventDefault();
    $(id).click();
  }
};
for (let id of ["roll", "timeline"])
  $(id).addEventListener(
    "wheel",
    (e) => {
      followUntil = performance.now() + 4500;
      if (id === "roll" && (e.ctrlKey || e.altKey)) {
        e.preventDefault();
        zoomRows(e.deltaY<0 ? 1 : -1,Math.max(0,e.clientY-$("roll").getBoundingClientRect().top-25));
      }
      if (id === "timeline" && e.ctrlKey) {
        e.preventDefault();
        let old = barWidth;
        barWidth = clamp(barWidth * (e.deltaY < 0 ? 1.25 : 0.8), 24, 360);
        let x = $("timeline").scrollLeft;
        draw();
        $("timeline").scrollLeft = (x * barWidth) / old;
      }
    },
    { passive: false },
  );
click("locate", () => {
  followUntil = 0;
  $("timeline").scrollLeft = Math.max(0, (tick / model.bar) * barWidth - 90);
  $("roll").scrollLeft = Math.max(
    0,
    ((tick - p.start) / p.factor / 960) * zoom - 50,
  );
});
draw();
if (!partRows.size || c.notes.length) $("roll").scrollTop = 25 + 67 * rowHeight - $("roll").clientHeight / 2;
clock();
referencePanel(false);
setupListening();
click("control", () => $("prompt").focus());
initWorkspace();
if (rejectedScore() && src === blank)
  msg("自動保存を解釈できません。復旧画面で元のソースを取り出せます");
// Restore only against the exact saved base. Never restore an external session.
if (localStorage.pendingComparison) {
  try {
    const pending = JSON.parse(localStorage.pendingComparison);
    if (pending.base === src && typeof pending.candidate === "string") {
      parse(pending.candidate);
      $("compare").click();
      review = pending.review ?? null;
      editScope = review?.scope ?? null;
      protection = review?.protection ?? null;
      update(pending.candidate);
      compare(true);
      if ($("changes")) controlPanel();
      msg("比較中の案を復旧しました。A が確定版、B が未採用の案です");
    }
  } catch {
    msg("比較案の復旧に失敗しました。確定版を開きました");
  }
}

function paintFader(el) {
  if (!el.matches?.('input[type="range"]')) return;
  const min = Number(el.min || 0),
    max = Number(el.max || 100);
  el.style.setProperty(
    "--fill",
    ((el.valueAsNumber - min) / (max - min || 1)) * 100 + "%",
  );
}
document.addEventListener("input", (e) => paintFader(e.target), true);

const $ = (id) => document.getElementById(id) ?? detachedElement(id),
  click = (id, fn) => ($(id).onclick = fn);
const msg = logStatus;
let checkedRecordedSounds = false;
async function checkRecordedSounds(tracks) {
  if (checkedRecordedSounds || !tracks.some(t => t.voice >= 13 && !t.vst && !t.zones?.length)) return;
  checkedRecordedSounds = true;
  try {
    const response = await fetch("/sounds", {method:"POST"});
    if ((await response.json()).recorded === false)
      msg("録音した楽器の音が見つかりません。近い音で鳴らしています。sounds フォルダが必要です。配布のフォルダをまるごと使ってください。");
  } catch { /* A connection failure does not establish that sounds are missing. */ }
}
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
  rowsForDrums = false,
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
let recordedTitle, titleTimer;
// The file holds the name from this draft version onward, so edits do not rewrite it.
function recordTitle(soon = false) {
  clearTimeout(titleTimer);
  const name = $("title").value;
  if (name === recordedTitle || !diskVersion || diskVersion !== draftVersion) return;
  const value = {version:diskVersion,name};
  if (!soon) {
    if (personalRecords.write("title","title",value)) recordedTitle = name;
    return;
  }
  // 音を入れている間は、書き終わりを待たない。
  recordedTitle = name;
  personalRecords.writeSoon("title",value).catch(() => { if (recordedTitle === name) recordedTitle = undefined; });
}
$("title").oninput = () => {
  clearTimeout(titleTimer);
  titleTimer = setTimeout(()=>recordTitle(),300);
  localStorage.title = $("title").value;
};
function persist() {
  if (rescueInPlace) {
    msg(
      "容量不足で自動保存を止めました。「プロジェクト」で元の曲のテキストを取り出してください",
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
let editReadCache = {};
// この譜面からの次の変更は、前の変更と一つにまとめて取り消す。
let joined = null;
function update(next, record = true, keepPlaying = false, committed = null, opened = null) {
  if (globalThis.theoTakes?.closing) return false;
  if (showA) {
    msg(takeRail.active ? "編集するには「今の曲」を選んでください" : "編集するには B を選択してください");
    draw();
    return false;
  }
  let parsed;
  try {
    parsed = committed?.parsed ?? opened ?? parse(next, editReadCache);
  } catch (e) {
    msg(e.message);
    draw();
    return false;
  }
  if (next !== src && codexJob?.parent && !codexJob.switching) codexJob.changed = true;
  if (next !== src && record) {
    if (joined !== src) past.push(src);
    joined = null;
    if (past.length > 100) past.shift();
    future = [];
  }
  if (original === null && src !== next) revision = committed?.revision ?? crypto.randomUUID();
  if (original === null && src !== next)
    snapshot(src, $("title").value).catch((e) => msg(e.message));
  const undoInput = !record && future.at(-1) === src && $("listening").undoInput?.(next);
  const resumed=parsed.tracks[ti];
  const keepNotes=tr?.vst && tr.vst.freeze!=="-" && resumed?.name===tr.name &&
    resumed.vst?.freeze==="-" && resumed.vst.plugin===tr.vst.plugin &&
    resumed.places[pi]?.name===p?.name && selectedNotes().map(n=>gridNotes.indexOf(n));
  noteGroup.clear();
  if (original === null && src !== next) {
    globalThis.theoTakes?.edit();
  }
  if (src !== next) {
    // 前の操作の知らせを、次の操作の結果と読み違えないように消す。
    if ($("status").dataset.level === "Info" && !$("status").querySelector("button"))
      $("status").textContent = "";
  }
  src = next;
  takeRail.changed();
  markSong();
  if ($("editor").open && $("editor").classList.contains("docked")) {
    if ($("source").value === draftBase) {
      $("source").value = draftBase = next;
      $("error").textContent = "";
    } else if (next !== draftBase)
      $("error").textContent =
        "編集中に曲が変わりました。下書きをコピーしてから曲を読み込み直してください";
    else $("error").textContent = "";
  }
  const volumeOnly = songVolumeOnly(model, parsed);
  const linked = record && !opened && src !== null && [model, ti, p];
  tick = mapPosition(model, parsed, tick);
  AudioLanes.clear();
  if ($("status").firstElementChild) $("status").textContent="";
  model = parsed;
  if (volumeOnly) {
    liveEffects.changed();
    keepPlaying = true;
  }
  tick = Math.min(tick, model.plan.end);
  if (!committed) persist();
  draw();
  if (keepNotes?.length) {
    for (const i of keepNotes) if (gridNotes[i]) noteGroup.add(noteKey(gridNotes[i]));
    selected=[...noteGroup].at(-1)??-1;
    draw(true);
  }
  $("designRows")?.refreshDesign?.();
  if (linked) LinkedClips.edited(...linked);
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
  takeRail.close();
  original = src;
  const info = playbackInfo();
  for (const id of ["a","b"])
    $(id).dataset.info = info.bpm + " BPM · " + Number(info.seconds.toFixed(2)) + "秒";
  historyA = [past, future];
  past = [];
  future = [];
  draw();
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
function compare(a, replaceTake = false) {
  if (a === showA && !replaceTake) return;
  noteGroup.clear();
  selected = -1;
  // 案で足したパートは変更前にはない。Bへ戻したら、見ていたパートへ戻る。
  if (a && review) review.shown = [tr.name,pi];
  showA = a;
  const other = parse(a ? takeRail.previous ?? original : src);
  tick = comparisonTick(model, other, tick);
  if (takeRail.active) repeatSelection.keepRange(other,false);
  model = other;
  draw();
  if (!a && review?.shown) returnTo(review.shown);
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
  keptIdeas.keep(adopt);
  let chosen = adopt ? src : original;
  const from = !adopt && review?.from, back = !adopt && !playing && tick === review?.lead ? review.back : null;
  if (!adopt && review?.effects) liveEffects.close();
  const asked = !adopt && review?.codex && review.prompt;
  src = original;
  original = null;
  review = null;
  $("aiRail").classList.remove("reviewWide");
  showA = false;
  [past, future] = historyA;
  if (adopt) globalThis.theoTakes?.capture("save", "BeforeAi");
  // 案を捨てたら、頼み文を直してすぐ頼み直せるように欄へ戻す。
  if (asked && !requestDraft) setAsk(asked);
  update(chosen);
  if (from) returnTo(from);
  if (back != null) seek(back,false);
  msg(adopt ? "変更案を採用しました" : "変更前に戻しました");
}
click("accept", () => finish(true));
click("cancel", () => finish(false));
click("recovery", recoveryPanel);

click("steps", stepPanel);
click("extendDrums",extendDrums);
click("structure", structurePanel);

function setSong(text, name, mixAudio = null, file = null, key = file?.id || crypto.randomUUID()) {
  if (globalThis.theoTakes?.closing) return;
  if (original !== null)
    return msg("比較案を採用または取り消してから別の曲を開いてください");
  const fresh = {};
  let opened;
  try {
    opened = parse(text, fresh);
  } catch (e) {
    msg(e.message);
    return;
  }
  takeRail.endPreview();
  globalThis.theoTakes?.capture("save", "Other");
  const persisted = keepSongDraft();
  disconnectControl();
  clearDraft();
  keepAsk();
  keepPlace();
  draftKey = key;
  globalThis.beside?.restore();
  songIdentity++;
  delete $("inspect").dataset.target;
  activeFile = file;
  if ($("editor").open) $("source").value = draftBase = text;
  past = []; future = [];
  stop();
  $("refLane").resetSong?.();
  loadAsk();
  $("inspect").removeAttribute("data-target");
  $("aiContent").replaceChildren();
  delete $("aiContent").dataset.target;
  packageAudio = mixAudio;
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
  editReadCache = fresh;
  update(text, false, false, null, opened);
  globalThis.theoTakes?.open();
  takeRail.reset();
  markSong();
  try {
    localStorage.title = name;
  } catch {
    msg("曲名を自動保存できません。ファイルに保存してください");
  }
  restorePlace();
  if (!persisted) msg("保存できませんでした。ディスクの空きを確かめてください。下書きはこの画面を閉じるまで「最近の曲」に残ります");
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
  // 参考の欄へ落とした曲は参考曲に。ほかへ落としたMIDIは、使い方を選んでから開く。
  const onReference = e.target.closest?.("#refLane");
  if (files.length === 1 && (ReferenceScore.midi(files[0]) || onReference && !/\.(theo|theopack|txt|dawproject|musicxml|xml)$/i.test(files[0].name))) {
    const use = onReference ? "reference" : await pickOne(files[0].name, [["reference","参考曲にする"],["open","曲として開く"]]);
    if (use === "open") return openProjectFile(files[0]);
    if (use) try { await $("refFile").openAudio(files[0]); } catch (err) { msg(err.message,"Error"); }
    return;
  }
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
    if (e.target.closest?.("#timeline")) {
      const lane=e.target.closest(".lane");
      const i=lane?[...$("arr").querySelectorAll(".lane")].indexOf(lane):-1;
      const x=e.clientX-$("arr").getBoundingClientRect().left-trackWidth;
      const at=model.grid.at(Math.floor(model.grid.number(Math.max(0,x*model.bar/barWidth))));
      await insertAudioFiles(files,{i,at});
      return;
    }
    await useAudioFiles(files);
  } catch (err) {
    msg(err.message);
  }
});

// 見出しと、縦に並ぶ選択肢。先頭が、いちばん多く選ばれる物。
async function pickOne(title, options) {
  const d = document.createElement("dialog"), head = document.createElement("h2"), form = document.createElement("form");
  d.className = "choices";
  d.setAttribute("aria-labelledby","pickTitle");
  head.id = "pickTitle";
  head.textContent = title;
  form.method = "dialog";
  for (const [value, label] of [...options, ["","取消"]]) {
    const button = document.createElement("button");
    button.value = value;
    button.textContent = label;
    form.append(button);
  }
  d.append(head, form);
  document.body.append(d);
  d.showModal();
  await new Promise(resolve => (d.onclose = resolve));
  d.remove();
  return d.returnValue;
}
// 落とした音声も、「＋ 音声」で選んだ音声も、同じ所で使い方を選ぶ。
async function useAudioFiles(files) {
  const before=model, target=tr, at=Math.floor(tick);
  if (files.length === 1) {
    const action = await pickOne("音声の使い方", [["pitch","旋律を音符にする"],["place","録音をそのまま曲に置く"],["library","参考曲にする"]]);
    if (!action) return;
    if (model !== before) return msg("曲が変わりました。もう一度音声を選んでください");
    if (action === "pitch") return await $("refFile").insertMelody(files[0],target,at);
    if (action !== "place") {
      await $("refFile").openAudio(files[0], action);
      return;
    }
  }
  await insertAudioFiles(files,{i:before.tracks.indexOf(target),at});
}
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
      s.index + 1 + " · " + (midiImport.decode(s.nameBytes) || "無題") + " · " + s.notes + "音",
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
        "DAWproject　基本ノート・埋込音声・音量・パンを読込。プラグインやネストした素材は復元されません",
      );
      return;
    }
    if (/\.theopack$/i.test(f.name)) {
      const archive = {};
      const score = await unpack(f, archive);
      setSong(score, name, archive.audio);
      if (archive.audio && original === null)
        msg("「素材をまとめて保存・復旧」から同梱ミックスを試聴できます");
      return;
    }
    if (!/\.midi?$/i.test(f.name)) return setSong(await f.text(), name);
    const data = await importMidiFile(f);
    if (!data) return;
    const {source, message} = midiImport.build(data);
    parse(source);
    setSong(source, name);
    msg(message);
  } catch (err) {
    msg(/\.midi?$/i.test(f.name)
      ? "MIDIを開けませんでした。" + err.message + "。元のソフトで音符のあるMIDIを書き出し直してください"
      : err.message);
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
const savedTitle = personalRecords.session(draftKey,
  restoredDiskSong && localStorage.title != null && !newerDiskSong
    ? {id:"title",value:{version:diskVersion,name:localStorage.title}} : undefined);
if (savedTitle?.version <= diskVersion) {
  recordedTitle = savedTitle.name;
  if (restoredDiskSong && localStorage.title == null) $("title").value = savedTitle.name;
}
loadAsk();
let temporaryDrafts;
function songDrafts() {
  return temporaryDrafts ?? personalRecords.read("songDrafts");
}
function storeDrafts(drafts) {
  const ok = personalRecords.save("songDrafts",drafts);
  temporaryDrafts = ok ? null : drafts;
  return ok;
}
function keepSongDraft() {
  const saved = $("editor").open ? {text:$("source").value,base:draftBase} : sourceDraft();
  const draft = saved?.text, base = saved?.base;
  const pending = draft != null && draft !== src;
  if (!songChanged() && !pending && !(codexJob?.key === draftKey && !activeFile)) return true;
  const history = songDrafts(), name = $("title").value;
  const old = history.find(d => d?.key === draftKey);
  if (old && old.name === name && old.text === src && old.draft === (pending ? draft : undefined))
    return !temporaryDrafts;
  const entry = {key:draftKey,name,text:src,file:activeFile,time:Date.now()};
  if (pending) Object.assign(entry,{draft,base});
  return storeDrafts([entry,...history.filter(d => d?.key !== draftKey)]);
}
function removeSavedDraft(text, file) {
  const history = songDrafts();
  const remaining = history.filter(d => {
    if (d?.key !== draftKey && d?.key !== file.id) return true;
    return d.text !== text || (d.draft != null && d.draft !== text);
  });
  // An unfinished source can outlive the first save of an untitled song.
  const pending = remaining.find(d => d?.key === draftKey && (!d.file || d.file.id === file.id));
  if (pending) {
    pending.key = file.id;
    pending.file = activeFile;
  }
  if (pending || remaining.length !== history.length) storeDrafts(remaining);
  moveCodexReply(draftKey, file.id);
  globalThis.beside?.copyTo(file.id);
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
  if (["list","duplicate","remove","trash","restore","relocate"].includes(action)) return response.json();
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
  if (saving || globalThis.theoTakes?.closing) return;
  saving = true;
  const current = activeFile, base = takeRail.active && showA ? parse(src) : model, text = src, title = $("title").value || "Untitled", identity = songIdentity;
  let failed;
  try {
    const packed = !!packOptions || !!current?.packed;
    const options = packOptions ?? current?.options;
    const takes = globalThis.theoTakes?.identity();
    const committed = takes ? (original ?? text) : text;
    const [file] = await songRequest("save",{id:as ? undefined : current?.id,version:current?.version,title,packed,takes},
      packed ? await pack(base,...(options || [])) : text);
    if (!file) return;
    if (identity === songIdentity) {
      activeFile = {...file,title,text,packed,options};
      removeSavedDraft(text,file);
      markSong();
      if (file.warning) msg("保存しました。"+file.warning,"Warning");
      else msg("保存しました");
    }
    // After the message, so a failed record is added to it and never replaces it.
    if (takes) globalThis.theoTakes.saved(file, committed);
  } catch(e) {
    failed = e.message;
  } finally { saving = false; }
  if (failed == null || identity !== songIdentity) return;
  const again = [["again","もう一度保存"],["as","別名で保存"]];
  // 元のファイルへはもう書けない時だけ、別名を先に出す。
  if (failed.includes("別名で保存")) again.shift();
  const next = await pickOne(failed, again);
  if (next && identity === songIdentity) return saveSong(as || next === "as",packOptions);
}
click("save",()=>saveSong(false));
click("saveAs",()=>saveSong(true));
click("render",()=>{
  if (lastBounce?.state !== "running" || !$("render").dataset.cancel) return renderPanel();
  lastBounce.cancelled = true;
  msg("書き出しを中止中…");
});
const recentBox = $("recentList");
$("closeRecent").onclick = () => recentBox.close();
recentBox.onclick = e => {
  if (e.target !== recentBox) return;
  const r = recentBox.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    recentBox.close();
};
installRecentSongs(recentBox, d => {
      if (setSong(d.text,d.name,null,d.file,d.key) && d.draft != null) {
        openSource();
        draftBase = d.base ?? d.text;
        $("source").value = d.draft;
        $("source").oninput();
        if (draftBase !== src) $("error").textContent = "下書き後に曲が変更されています";
      }
});
let draftBase, sourceTimer, pendingSource, sourceExpected;
function sourceDraft() {
  return pendingSource ?? personalRecords.value("source","active");
}
function openSource() {
  const saved = sourceDraft();
  draftBase = saved?.base ?? src;
  $("source").value = saved?.text ?? src;
  $("error").textContent =
    draftBase === src
      ? ""
      : "下書き後に曲が変更されています。再読込してください";
  $("restoreDraft").hidden = !personalRecords.value("source","retired");
  showPanel($("editor"));
}
$("source").oninput = () => {
  if (!pendingSource) sourceExpected = personalRecords.value("source","active")?.edit ?? "";
  pendingSource = {text:$("source").value,base:draftBase,edit:crypto.randomUUID()};
  clearTimeout(sourceTimer);
  sourceTimer = setTimeout(flushSourceDraft,300);
};
function flushSourceDraft() {
  if (titleTimer) recordTitle();
  clearTimeout(sourceTimer);
  if (!pendingSource) return;
  if (personalRecords.write("source","active",pendingSource)) pendingSource = null;
  else $("error").textContent = personalRecords.failure;
}
$("editor").addEventListener("close",flushSourceDraft);
document.addEventListener("visibilitychange",()=>{ if (document.hidden) { flushSourceDraft(); keepAsk(); keepPlace(); } });
window.addEventListener("pagehide",()=>{
  flushSourceDraft();
  if (pendingSource) personalRecords.sendSourceOnExit(pendingSource,sourceExpected);
});
function clearDraft() {
  clearTimeout(sourceTimer);
  pendingSource = null;
  personalRecords.write("source","active",null);
}
function keepSource() {
  const ok = personalRecords.write("source","retired",{text:$("source").value,base:draftBase});
  $("restoreDraft").hidden = false;
  if (!ok) $("error").textContent = "下書きを別に残せません。閉じる前にコピーしてください";
  return ok;
}
click("restoreDraft", () => {
  const saved = personalRecords.value("source","retired");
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
click("close", () => { flushSourceDraft(); $("editor").close(); });
click("apply", () => {
  try {
    if (src !== draftBase)
      throw Error("曲が変わりました。下書きをコピーしてから曲を読み込み直してください");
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
  if (plan.original && plan.track_names?.length) {
    const binary = atob(plan.original.replaceAll("-", "+").replaceAll("_", "/"));
    const response = await fetch("/import", {method:"POST", body:Uint8Array.from(binary, c => c.charCodeAt(0))});
    if (!response.ok) throw Error(await response.text());
    plan = midiExportNames(plan, await response.json());
  }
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
      msg("書き出し中…");
      if (ext === "wav") return exportAudio(model, { tail: true }, "wav");
      download(await request(ext, midiPlan(model)), ".mid");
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
        throw Error("設定の「音声・MIDI機器」から音声出力を再選択してください");
      ctx = new AudioContext();
    }
  }
  ctx.resume();
}

const clickNodes = new Set();
let clickBuffer,
  metronome = localStorage.getItem("metronome") === "on",
  countIn = localStorage.getItem("countIn") === "on";

function midiEventText([time, ch, kind, param, value]) {
  return ["midi_event", time, ch + 1, kind, param, value].join(" ");
}
function displayClick() {
  $("metronome").classList.toggle("on", metronome);
  $("metronome").setAttribute("aria-pressed", String(metronome));
  $("countIn").hidden = !metronome;
  $("countIn").classList.toggle("on", countIn);
  $("countIn").setAttribute("aria-pressed", String(countIn));
}
displayClick();
$("metronome").onclick = () => {
  metronome = !metronome;
  localStorage.setItem("metronome", metronome ? "on" : "off");
  displayClick();
  displayPlayback();
  refresh();
};
$("countIn").onclick = () => {
  countIn = !countIn;
  localStorage.setItem("countIn", countIn ? "on" : "off");
  displayClick();
};
function clickAt(time, accent) {
  const source = ctx.createBufferSource(),
    gain = ctx.createGain();
  source.buffer = clickBuffer;
  gain.gain.value = accent ? 1 : 0.55;
  source.connect(gain).connect(playbackBus);
  clickNodes.add(source);
  source.onended = () => clickNodes.delete(source);
  source.start(time);
  wakeClock();
}
function scheduleClicks(from, to, when) {
  for (const [at, accent] of model.grid.beatsBetween(from, to))
    clickAt(when + speed.seconds(at) - speed.seconds(from), accent);
}
// 始める位置の拍子と速さで数える1小節。小節の途中からなら、数える拍もその位置に合わせる。
function countBar(from) {
  const {grid} = model, bar = Math.floor(grid.number(from));
  const head = grid.at(bar), width = grid.at(bar + 1) - head;
  const second = speed.seconds(from + 1) - speed.seconds(from);
  return {
    seconds: width * second,
    beats: [...grid.beatsBetween(head, head + width)].map(([at, accent]) =>
      [((at - from + width) % width) * second, accent]),
  };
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
  if (!review) $("accept").textContent = "採用";
  $("accept").disabled = !!review && src === original;
  $("compareState").textContent = active
    ? "比較中　" + state.side + (playing ? " を再生中" : " を選択")
    : "";
  $("play").title =
    (playing && !alternate ? "停止" : "再生") + (active ? " ・ " + state.side : "");
  $("loop").setAttribute("aria-pressed", String(loop));
  for (const id of ["a", "b"]) {
    const selected = state.side === id.toUpperCase();
    $(id).setAttribute("aria-pressed", String(selected));
    if (selected) $(id).dataset.info = state.bpm + " BPM · " + Number(state.seconds.toFixed(2)) + "秒";
  }
  // 速さか長さが変わる案の時だけ、両方の値を並べる。
  for (const id of ["a", "b"])
    $(id).textContent = (id === "a" ? "A　変更前" : "B　変更案") +
      ($("a").dataset.info === $("b").dataset.info ? "" : "　" + $(id).dataset.info);
}
let listeningRange = null, alternate = null;
// 鳴らし終えて止まっただけの位置か。自分で決めた位置と区別する。
let rested = false;
function stop(betweenTurns = false, keepPreview = false) {
  $("listening").tap?.finish();
  if (!keepPreview) soundPreview.cancel();
  $("recentList")?.stopPreview?.();
  const turns = alternate;
  if (alternate && betweenTurns !== true) alternate.cancel();
  if (playing && !listeningRange && !turns) $("listening").followInput?.();
  stopVoiceSample();
  listeningRange = null;
  $("listening").stopped?.();
  for (const click of clickNodes) click.stop();
  clickNodes.clear();
  stopHardware();
  rested ||= playing;
  playing = false;
  wakeClock();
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
function seek(v, manual = true) {
  if (manual) clipEdit.seek();
  rested = false;
  tick = clamp(v, 0, model.plan.end);
  wakeClock();
  $("listening").seekInput?.();
  refresh();
}
async function start(experiment = null, switching = false, turn = null, count = false, tap = null) {
  const resumePreview = !tap && !experiment && !turn && !switching && soundPreview.toSong();
  if (!turn) $("waveform")?.pauseReference?.();
  if (switching) {
    soundPreview.cancel();
    generation++;
    $("listening").stopped?.();
  } else stop(!!turn, !!resumePreview);
  unlock();
  listeningRange = experiment;
  if (tap) {
    $("listening").tap = tap;
    $("listening").tapMode();
  }
  if (experiment) $("listening").started(experiment.name);
  playing = true;
  wakeClock();
  if (resumePreview) resumePreview();
  $("play").classList.toggle("on", !turn);
  $("play").textContent = turn ? "▶" : "Ⅱ";
  displayPlayback();
  const ticket = generation,
    plan = tap?.plan ?? experiment?.plan ?? model.plan,
    repeat = loop && !turn && !tap,
    bounds = tap ? [tap.lead ?? tap.begin,tap.end] : turn ? [turn.start,turn.stop] : experiment ? [experiment.begin,experiment.end] : SongTools.loop(),
    lo = bounds[0];
  let hi = bounds[1];
  if (tap || experiment || turn) tick = lo;
  if (tick >= hi || (tick < lo && !SongTools.leadIn())) tick = lo;
  origin = Math.floor(tick);
  speed = timeline(plan);
  anchor = null;
  let cursor = origin,
    when;
  try {
    if ((tap || metronome) && !clickBuffer)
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
      if (pending) pending.rebuilding = true;
      const from = pending ? lo : cursor;
      const loopHead = repeat && !experiment && when != null && from === lo;
      if (loopHead && pass !== model.plan) {
        pass = model.plan;
        prepared = await prepareInstruments(safeAudioPlan(pass));
        if (ticket !== generation) return;
      }
      const to = Math.min(hi, Math.round(speed.tick(speed.seconds(from) + 2)));
      const live = !experiment && !turn && !tap;
      const sound = live ? liveEffects.plan(pass) : pass;
      const input = sound === pass ? prepared : await liveEffects.prepare(sound);
      const { buffer, peaks, master } = await renderEffectChunk(input, from, to, speed, sound);
      if (ticket !== generation) return;
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      let skip = 0;
      if (!when) {
        const lead = tap || count && metronome && countIn ? countBar(origin) : null;
        const first = ctx.currentTime + 0.03;
        // 前の小節から鳴らす時は、その小節に拍を重ねる。
        anchor = when = first + (tap?.lead == null && lead?.seconds || 0);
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
        for (const [at, accent] of lead?.beats ?? []) clickAt(first + at, accent);
        const songSpeed = speed, head = origin, began = anchor;
        next.song = model;
        next.end = hi;
        next.position = time => {
          let seconds = songSpeed.seconds(head) + Math.max(0, time - began);
          const low = songSpeed.seconds(lo), high = songSpeed.seconds(hi);
          if (repeat && seconds >= high) seconds = low + (seconds - low) % (high - low);
          return Math.min(hi, songSpeed.tick(seconds));
        };
      }
      if (live) liveEffects.attach(node, pass, sound, from, to, speed);
      else node.connect(playbackBus);
      nodes.push(node);
      node.onended = () => (nodes = nodes.filter((x) => x !== node));
      if (loopHead) node.loopPlan = pass;
      // when is frame zero, even when playback starts partway into the buffer.
      const zero = pending ? pending.meterData.when : when - skip;
      node.meterData = { when: zero, peaks, master, start: pending ? Math.max(ctx.currentTime, zero) : when };
      if (pending) {
        // Keep the previous buffer playing until its replacement is ready.
        const at = node.meterData.start;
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
        if (repeat) cursor = lo;
        else {
          if (!live) break;
          // 弾いている間は、曲の終わりで止めずに一小節ずつ続ける。
          await new Promise(resolve => setTimeout(resolve, Math.max(0, when - ctx.currentTime - .12) * 1000));
          if (ticket !== generation || !$("listening").stillPlaying(hi)) break;
          hi = model.grid.at(Math.floor(model.grid.number(hi)) + 1);
          playbackBus.end = hi;
        }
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
  let length = live?.length ?? (live ? 7680 : 720);
  unlock();
  try {
    let plan = {
      bpm: 120,
      zones: soundPicker.tryingBuiltin() ? [] : model.plan.zones.filter((z) => z.track === ti),
      channels: model.plan.channels.filter((z) => z.track === ti),
      beats: 4,
      end: length,
      notes: [pitch].flat().map((key,i) => ({
          start: 0,
          len: length,
          detune: 1200 * Math.log2(model.tuning / 440) + (live?.tones?.[i].cents ?? cents),
          pitch: key,
          vel,
          track: ti,
          gain: tr.gain / 100,
          pan: tr.pan / 100,
          voice,
      })),
    };
    if (live?.tones && tr.vst) {
      plan.tempos = [];
      plan.regions = [];
      plan.instruments = model.plan.instruments.map((v,i)=>i===ti?v:null);
      plan = await renderVoices(safeAudioPlan(plan));
    }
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
          wakeClock();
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
    wakeClock();
  } catch (e) {
    if (!sample) msg(e.message);
    else if (sample === voiceSample) notice(e.message);
  }
}
function stopSong() {
  const held = soundPreview.pause();
  stop(false, !!held);
  held?.();
}
click("play", () => {
  if (playing && !alternate) return stopSong();
  if (!alternate) $("listening").openEnd();
  start(null, false, null, true);
});
click("stop", () => {
  if (alternate) return stop();
  $("waveform")?.stopReference?.();
  stopSong();
  tick = SongTools.loop()[0];
  $("listening").followInput();
});
click("home", () => SongTools.home());
click("loop", () => {
  loop = !loop;
  SongTools.toggle();
  $("loop").classList.toggle("on", loop);
  displayPlayback();
  refresh();
});
let clockFrame, clockTimer, activeUntil = 0;
function wakeClock() {
  clearTimeout(clockTimer);
  activeUntil = performance.now() + 250;
  if (clockFrame == null) clockFrame = requestAnimationFrame(clock);
}

function moveHead(head, x, hidden) {
  // CSS serializes fractional pixels with limited precision.
  if (head.clockX !== x) {
    head.style.left = x + "px";
    head.clockX = x;
  }
  if (head.hidden !== hidden) head.hidden = hidden;
}

let lastTrackPaint = 0;
function updateSoundingTracks() {
  const now = performance.now();
  if (playing && now-lastTrackPaint < 55) return;
  lastTrackPaint = now;
  const active = new Set();
  if (playing && anchor != null && ctx.currentTime >= anchor) {
    const plan = listeningRange?.plan ?? model.plan;
    for (const note of plan.notes)
      if (note.start<=tick && note.start+note.len>tick) active.add(note.track);
    for (const r of plan.regions)
      if (r.start<=tick && speed.seconds(tick)-speed.seconds(r.start)<Math.round(r.length*(r.stretch??100)/100)/44100) active.add(r.track);
  }
  const lanes = $("arr").getElementsByClassName("lane");
  for (let i = 0; i < lanes.length; i++) {
    const classes = lanes[i].classList;
    if (classes.contains("sounding") !== active.has(i)) classes.toggle("sounding", active.has(i));
  }
}
$("songMeter").onclick = () => workspace("Mix");
function clock() {
  const levelsMoving = drawLevels();
  const stripsMoving = drawStripPeaks();
  if (playing && anchor != null) {
    // A live edit can extend the score beyond the audio already scheduled.
    const end = playbackBus.end;
    tick = playbackBus.position(ctx.currentTime);
    if ($("listening").tap && tick >= end) {
      if (Retake.active()) Retake.over();
      stop();
    }
    else if (!alternate && !loop && tick >= end) {
      tick = listeningRange?.begin ?? 0;
      stopSong();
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
      ) {
        el.scrollLeft = x - offset;
        if (id === "roll") followPageNotes();
      }
    }
  }
  let pad = (n, k) => String(Math.floor(n)).padStart(k, "0");
  const position = model.grid.position(tick);
  const songX = trackWidth + (tick / model.bar) * barWidth;
  const here = bare ?? p;
  const partX = 54 + ((((tick - here.start) / here.factor) % (here.clip.bars * model.bar)) / 960) * zoom;
  // 左へ送った線は、パートの名前や鍵盤の上に出さない。
  const songAway = songX < $("timeline").scrollLeft + trackWidth, partAway = partX < $("roll").scrollLeft + 54;
  const label =
    pad(position.bar, 3) +
    "." +
    pad(position.beat, 2) +
    "." +
    pad(position.tick, 3);
  if ($("pos").textContent !== label) $("pos").textContent = label;
  moveHead($("songHead"), songX, songAway);
  moveHead($("partHead"), partX, partAway || tick < here.start || tick >= here.stop);
  if (listeningRange) $("listening").clock(tick);
  updateSoundingTracks();
  clockFrame = null;
  if (playing || liveKeys.size || levelsMoving || stripsMoving || performance.now() < activeUntil)
    clockFrame = requestAnimationFrame(clock);
  else
    clockTimer = setTimeout(() => { clockFrame = requestAnimationFrame(clock); }, 250);
}
function mix(t, values) {
  let v = { ...t, ...values };
  const text = ["mix", v.gain, v.pan, v.mute, v.solo].join(" ");
  if (t.mix == null) edit((lines) => lines.splice(t.end, 0, "  " + text));
  else replace(t.mix, text);
}
function select(i, j, keepPosition = false) {
  if ($("listening").tap && (i!==ti || j!==pi)) stop();
  AudioLanes.clear();
  noteGroup.clear();
  onlyHere = false;
  ti = i;
  pi = j;
  selected = -1;
  $("roll").scrollLeft = 0;
  draw(true);
  if ($("studio").open && $("studio").classList.contains("docked"))
    ({ Compose: harmonyPanel, Sound: soundPanel })[
      $("workspace").value
    ]?.();
  // ミキサーや届いた案から選んだパートが、並びの外に隠れていたら見せる。
  const list = $("timeline"), lane = $("arr").querySelector(".row.active")?.closest(".lane");
  if (lane && (lane.offsetTop+lane.offsetHeight <= list.scrollTop+25 || lane.offsetTop >= $("addParts").offsetTop-10))
    lane.scrollIntoView({block:"center", inline:"nearest"});
  if (document.body.classList.contains("mixView"))
    $("rack").querySelector("[aria-current]")?.scrollIntoView({block:"nearest", inline:"nearest"});
  if (keepPosition || alternate || (playing && liveEffects.visible())) return;
  seek(p.start, false);
  showSpan(p.start,p.stop);
}
// マス目を、選んでいるクリップのこの位置が見える所まで送る。
function showBar(at) {
  const roll = $("roll"), size = model.bar/p.factor/960*zoom;
  const left = ((at-p.start)/p.factor%(c.span ?? c.bars*model.bar))/960*zoom;
  if (left < roll.scrollLeft || left+Math.min(size,roll.clientWidth-54) > roll.scrollLeft+roll.clientWidth-54) roll.scrollLeft = left;
}
function showSpan(from, to) {
  const view = $("timeline"), left = from/model.bar*barWidth, right = to/model.bar*barWidth;
  const room = view.clientWidth-trackWidth;
  if (left<view.scrollLeft || Math.min(right,left+room)>view.scrollLeft+room) view.scrollLeft = Math.max(0,left-barWidth);
}
function trackIntent(track, place) {
  const from = Math.floor(model.grid.number(place.start));
  const to = Math.ceil(model.grid.number(place.stop)) - 1;
  return track.designs?.find(d => d.from <= to && d.to >= from);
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
    if (!values.some(Boolean)) return notice("設計の削除はコード進行・役割で行えます");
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
    // 少しずらしただけの音では、前後の音名が重なって読めなくなる。
    if (!gridNotes.some(m => m.pitch === n.pitch && m.start < n.start+n.len && n.start < m.start+m.len))
      ghost.textContent = (showA ? "+ " : "− ") + gridLabel(n.pitch);
    ghosts.append(ghost);
  }
  layer.append(ghosts);
}

function draw(selectionOnly = false, geometryOnly = false) {
  wakeClock();
  if (!checkedRecordedSounds) checkRecordedSounds(model.tracks);
  if (document.body.classList.contains("mixView")) mixView();
  if (selected === -1 && !noteGroup.size && /^\d+ 音を選択$/.test($("status").textContent))
    $("status").textContent = "";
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
  liveEffects.follow();
  if ($("aiContent").dataset.target !== controlTarget()) controlPanel(selectionOnly);
  $("tempo").value = model.displayBpm;
  $("beatUnit").value = model.beatUnit;
  $("meter").value = plan.beats;
  $("den").value = plan.denominator;
  $("tempoUnit").textContent = model.beatUnit === "1/4" ? "BPM" : $("beatUnit").selectedOptions[0].textContent + " BPM";
  $("tempoMap").textContent = (model.tempoPoints.length + plan.meters.length || "") + "▾";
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
  $("remove").disabled = showA;
  $("count").textContent =
    tracks.length + " トラック　" + plan.notes.length + " 音";
  let bars = Math.max(12, Math.ceil(plan.end / bar) + 1),
    arr = $("arr");
  for (const n of model.arrangement.barNames ?? [])
    bars = Math.max(bars, Math.ceil(model.grid.at(n.last) / bar) + 1);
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
  songLanes.draw(arr,bars,ruler,selectionOnly === true);
  repeatSelection.draw();
  BareBars.sync(true);
  $("refLane").alignWave?.();
  if (geometryOnly) return;
  inspect(selectionOnly === true);
  BareBars.show(() => piano(ruler, selectionOnly));
}
// 名前を付けていないパートは楽器の名前で呼ぶ。同じ楽器がもう一つある時だけ番号を付ける。
function trackLabel(t, numbered) {
  if (t.meta?.display_name) return t.meta.display_name;
  if (!/^Track_\d+$/.test(t.name)) return t.name;
  const instrument = t.vst?.plugin ?? voiceLabel(t.voice);
  numbered ??= model.tracks.some(x => x.name !== t.name && !x.meta?.display_name && /^Track_\d+$/.test(x.name) &&
    (x.vst?.plugin ?? voiceLabel(x.voice)) === instrument);
  return numbered ? instrument + " " + Number(t.name.slice(6)) : instrument;
}
function midiPlan(song) {
  return {...song.plan, track_names: song.tracks.map(t => trackLabel(t, true))};
}
function midiExportNames(plan, data) {
  const {parts} = midiImport.partNames(data);
  const labels = parts.map(p => trackLabel({name:p.name, voice:voices.indexOf(p.voice), meta:{display_name:p.display}}, true));
  const names = plan.track_names;
  if (names.length === parts.length && names.every((name,i) =>
    name === labels[i] || (name === "MIDI_" + (i+1) && !labels.includes(name))))
    return {...plan, track_names:[]};
  // Only reuse bytes that still spell the complete label, including any suffix.
  const original = new Map(parts.map((p,i) => [labels[i], p.raw === labels[i] ? data.names[i] : null]));
  return {...plan, track_name_bytes:names.map(name => original.get(name) ?? null)};
}
function xmlTrackLabel(track) {
  return trackLabel(track).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}
function trackLabelFor(name) {
  const track = model.tracks.find(t => t.name === name);
  return track ? trackLabel(track) : name;
}
function chosenVoice() {
  return soundPicker.voice();
}
function inspect(selectionOnly = false) {
  if (typeof soundPicker !== "undefined") soundPicker.sync();
  let n = gridNotes.find((x) => noteKey(x) === selected);
  const inspector = $("inspect");
  const previous = inspector.dataset.target;
  inspector.dataset.target = JSON.stringify([ti, pi, !!n]);
  const reuseTrack = selectionOnly && !n && inspector.track === tr;
  inspector.track = tr;
  if (!reuseTrack) {
    inspector.innerHTML = `
${
  n
    ? `<div class="inspectBlock noteEditor"><div class="inspectHead">音符 <strong>${(drumTrack(tr) && drumNames.get(n.pitch)) || gridLabel(n.pitch)}</strong><button id="del">削除</button></div>
<div class="noteFields"><label>強さ<input type="number" id="vel" value="${n.vel}"></label>
<label>ずれ (ms)<input id="noteOffset" type="number" min="-2000" max="2000" value="${n.offsetMs ?? 0}"></label>
<label>音程 (cent)<input id="noteCents" type="number" min="-1200" max="1200" step="any" value="${n.cents ?? 0}"></label></div></div>`
    : ""
}
<div class="inspectBlock">
<div class="trackFields"><input id="rename" aria-label="トラック名"><button id="openSoundList" aria-controls="soundPicker" title="楽器を変える"></button></div>
${["gain", "pan"]
  .map(
    (
      key,
      i,
    ) => `<div class="fader"><label for="${key}">${i ? "パン" : "音量"}</label>
<input type="range" id="${key}" min="${i ? -100 : 0}" max="${i ? 100 : 150}" value="${tr[key]}">
${i ? `<input type="number" id="panValue" aria-label="パンの数値" min="-100" max="100" value="${tr.pan}">` :
  `<input id="gainValue" aria-label="音量の数値 (dB)" title="dB" value="${volumeDb(tr.gain)}">`}</div>`,
  )
  .join("")}
</div><details class="inspectBlock" id="partMore"${localStorage.partMore==="open" ? " open" : ""}><summary>詳細</summary>
<div class="trackActions"><button id="sound">音源・素材</button><button id="harmony">コード進行・役割</button></div>
<div class="trackFooter"><button id="metaEdit">名前と色</button><button id="deleteTrack">トラックを削除</button></div></details>`;
    $("partMore").ontoggle = e => { localStorage.partMore = e.target.open ? "open" : "closed"; };
  } else inspector.querySelector(".noteEditor")?.remove();
  const clipHTML = `<div class="inspectBlock clipBlock"><div class="inspectHead">クリップ <span id="clipName"></span><button id="transform">移調・変換</button></div>
<div class="clipFields"><label>開始小節<input type="number" id="bar" value=""></label><label>長さ (小節)<input type="number" id="bars" value=""></label></div>
<div id="clipLinks"></div>
${c.generated ? "<small>関数と同期中</small>" : c.origin ? '<button id="resync">作り直した結果と比較</button> <button id="independent">関数とのつながりを切る</button>' : ""}</div>`;
  if (reuseTrack && inspector.clipHTML === clipHTML) {
    if (p.overrides || inspector.hadOverrides) $("clipLinks").replaceChildren();
  } else {
    if (reuseTrack) $("clipName").closest(".inspectBlock").remove();
    $("partMore").insertAdjacentHTML("beforebegin",clipHTML);
    inspector.clipHTML = clipHTML;
  }
  inspector.hadOverrides = !!p.overrides;
  $("bar").defaultValue = $("bar").value = Math.floor(p.bar);
  $("bars").defaultValue = $("bars").value = c.bars;
  $("rename").value = trackLabel(tr);
  $("openSoundList").textContent = (tr.vst?.plugin ?? (tr.zones ? "Sampler" : voiceLabel(tr.voice))) + " ▾";
  if (!reuseTrack) inspector.querySelector(".trackActions").after(Object.assign(document.createElement("div"), {
    innerHTML: '<div id="intentLine"><small id="intentRange"></small><input id="phraseIntent" aria-label="区間の設計" placeholder="フレーズのメモ"><button id="recordIntent">保存</button></div>'
  }));
  quickIntent();
  $("clipName").textContent = clipShape.plain(c.name, tr) ? "" : c.name;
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
    let local = $("onlyHere") ?? document.createElement("button");
    local.id = "onlyHere";
    local.textContent = p.overrides
      ? "個別の編集を破棄"
      : onlyHere
        ? "この位置のみ編集中"
        : "この位置だけ編集（" + uses + "か所で連動中）";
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
    if (!local.parentNode) $("clipLinks").append(local);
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
            .map((n) => gridLabel(n.pitch) + " @" + n.start)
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
  } else $("onlyHere")?.remove();
  click("metaEdit", metaPanel);
  click("sound", () => workspace("Sound"));
  click("harmony", () => workspace("Compose"));
  soundPicker.attach();
  $("rename").onchange = (e) => {
    const name = e.target.value.trim().slice(0,80);
    if (name === trackLabel(tr)) return;
    if (!name && !tr.meta?.display_name) return void (e.target.value = trackLabel(tr));
    // 空白や記号のある名前、ほかのパートと同じ名前は、曲の記法に使えないので表示名にする。
    const plain = /^[\wぁ-龥ー-]+$/.test(name) && !model.tracks.some(t => t !== tr && t.name === name);
    edit((lines) => {
      if (tr.meta?.display_name || !plain) return writeMetadata(lines, tr, {...tr.meta, display_name:name});
      patch(lines, tr.row, "track " + name + " {");
      for (let other of model.tracks) {
        let r = other.route;
        if (r?.source === tr.name)
          patch(
            lines,
            r.row,
            ["route", r.bus, name, r.depth].join(" "),
          );
      }
    });
  };
  FinishTools.sync();
  for (let k of ["gain", "pan"]) {
    const field = $(k + "Value"), slider = $(k);
    FinishTools.bind(slider, field, ti, k);
    field.disabled = slider.disabled;
    field.onchange = () => {
      const value = k === "gain" ? volumePercent(field.value) : field.valueAsNumber;
      if (Number.isNaN(value) || value < +slider.min || value > +slider.max) {
        field.value = k === "gain" ? volumeDb(tr.gain) : slider.value;
        return;
      }
      slider.value = value;
      if (value === tr[k]) field.value = k === "gain" ? volumeDb(value) : value;
      else mix(tr, { [k]: value });
    };
    field.onkeydown = (e) => {
      if (e.key === "Enter") field.blur();
      if (e.key === "Escape") {
        field.value = slider.value;
        field.blur();
      }
    };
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
    NoteTools.inspector(n);
    click("del", () =>
      noteGroup.size > 1
        ? batchNotes(selectedNotes(), () => null)
        : revise(null),
    );
  }
}
function unique(track=tr) {
  let i = 1;
  while (track.clips.some((x) => x.name === "part" + i)) i++;
  return "part" + i;
}
for (let id of ["add", "copy", "link"])
  click(id, () => {
    if (id === "copy") return clipEdit.run("duplicate");
    let name = id === "link" ? c.name : unique(),
      at = Math.max(
        ...tr.places.map((q) => Math.ceil(model.grid.number(q.stop))),
      ),
      j = tr.places.length;
    if (
      editPlacement(tr,(lines) => {
        let copy = [];
        if (id === "add") copy = ["  clip " + name + " {", "    bars 4", "  }"];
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
click("remove", () => clipEdit.run("delete"));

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
// 頭の中の曲の速さを、拍に合わせて押して決める。押している間は数だけを見せ、押し終えてから一度で曲へ入れる。
let songTaps = [], songTapDone, tappedBpm;
click("tapSong", () => {
  const now = performance.now();
  if (now - songTaps.at(-1) > 2500) songTaps = [];
  songTaps = [...songTaps, now].slice(-9);
  clearTimeout(songTapDone);
  if (songTaps.length < 3) return;
  const beat = (now - songTaps[0]) / (songTaps.length - 1), identity = songIdentity;
  $("tempo").value = tappedBpm = Math.min(600, Math.max(15, Math.round(60000 / beat)));
  songTapDone = setTimeout(() => {
    songTaps = [];
    if (identity !== songIdentity || tappedBpm === model.displayBpm) return;
    $("tempo").value = tappedBpm;
    $("tempo").onchange();
  }, Math.max(700, beat * 1.6));
});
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
function showPoints(note = "") {
  $("mapNote").textContent = note;
  const {grid, plan, tempoPoints} = model;
  const bpm = (us, unit) => +convertBeat(60000000 / us, "1/4", unit).toFixed(2);
  const bar = tick => +grid.number(tick).toFixed(2);
  const rows = plan.meters.map(([at, n, d], i) =>
    ({at, row: model.meterRows[i], text: bar(at) + "小節目から " + n + "/" + d}));
  tempoPoints.forEach((t, i) => rows.push({at: t.tick, row: t.row, text: t.shape && t.tick
    ? bar(tempoPoints[i - 1]?.tick ?? 0) + "小節目の頭から" + bar(t.tick) + "小節目の頭まで、" +
      (t.shape === "curve" ? "なめらかに " : "少しずつ ") + bpm(t.us, t.unit) + " BPM へ"
    : bar(t.tick) + "小節目から " + bpm(t.us, t.unit) + " BPM"}));
  $("points").replaceChildren(...rows.sort((a, b) => a.at - b.at).map(({row, text}) => {
    const line = document.createElement("div"), remove = document.createElement("button");
    remove.textContent = "この変更を消す";
    remove.onclick = () => { replace(row, ""); showPoints(); };
    line.append(text, remove);
    return line;
  }));
}
// 指定した小節での速さと拍子を欄に出す。
function fillMap() {
  const at = model.grid.at(+$("atBar").value);
  if (!Number.isInteger(at) || at < 0) return;
  $("newBpm").value = +convertBeat(60000000 / tempoAt(model, at), "1/4", $("mapUnit").value).toFixed(2);
  const meter = model.plan.meters.findLast(m => m[0] <= at);
  $("meterN").value = meter?.[1] ?? model.plan.beats;
  $("meterD").value = meter?.[2] ?? model.plan.denominator;
}
click("tempoMap", () => {
  // 小節を選んでいれば、そこを変える所にしておく。
  const chosen = repeatSelection.range();
  $("atBar").value = chosen?.[0] ?? Math.floor(model.grid.number(tick));
  if (chosen) $("tempoBars").value = chosen[1] - chosen[0];
  priorUnit = $("mapUnit").value = model.beatUnit;
  fillMap();
  showPoints();
  $("map").showModal();
});
$("atBar").onchange = fillMap;
$("tempoShape").onchange = () => { $("tempoSpan").hidden = !$("tempoShape").value; };
click("setMeter", () => {
  const bar = +$("atBar").value;
  if (!Number.isInteger(bar) || bar < 1) return showPoints("小節は1以上の整数で入れてください");
  const value = $("meterN").value + "/" + $("meterD").value;
  if (bar === 1) {
    const row = model.lines.findIndex(l => /^\s*meter\s/.test(l));
    return showPoints(replace(row, "meter " + value) === false ? $("status").textContent : "");
  }
  const at = model.grid.at(bar), text = "meter_at " + at + " " + value;
  const i = model.plan.meters.findIndex((m) => m[0] >= at);
  const done = i >= 0 && model.plan.meters[i][0] === at
    ? replace(model.meterRows[i], text)
    : edit((lines) => lines.splice(i < 0 ? model.tracks[0].row : model.meterRows[i], 0, text));
  showPoints(done === false ? $("status").textContent : "");
});
click("setTempo", () => {
  const bar = +$("atBar").value, unit = $("mapUnit").value, shape = $("tempoShape").value;
  const bars = shape ? +$("tempoBars").value : 0, bpm = convertBeat(+$("newBpm").value, unit, "1/4");
  if (!Number.isInteger(bar) || bar < 1 || !Number.isInteger(bars) || (shape && bars < 1))
    return showPoints("小節は1以上の整数で入れてください");
  if (!(bpm >= 30 && bpm <= 300)) return showPoints("速さは四分音符で30から300 BPMまでです");
  const from = model.grid.at(bar), to = model.grid.at(bar + bars);
  const done = edit((lines) => {
    if (!shape && from === 0)
      patch(lines, lines.findIndex((l) => l.trim().startsWith("tempo ")), tempoText($("newBpm").value, unit));
    placeTempo(model, lines, {from, to, us:Math.round(60000000 / bpm), shape, unit});
  });
  showPoints(done === false ? $("status").textContent : "");
});

function zoomRows(direction, y) {
  const roll=$("roll");
  if(cancelNoteDrag) return;
  const step=rowHeight<6 || (rowHeight===6 && direction<0) ? 1 : 2;
  const next=clamp(rowHeight+direction*step,1,36);
  const offset=y ?? (roll.clientHeight-25)/2;
  const top=(roll.scrollTop+offset)*next/rowHeight-offset;
  if(next===rowHeight) return;
  localStorage[drumRows ? "drumRowHeight" : "rowHeight"]=rowHeight=next;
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
  if ($("noteLength").value === "grid") return step();
  const len = Number($("noteLength").value);
  return Number.isSafeInteger(len) && len > 0 ? len : 960;
}
// 付点なら付点の名前、それ以外は拍の数で出す。
function lengthName(len) {
  const part = 3840 * 1.5 / len;
  return Number.isInteger(Math.log2(part)) && part <= 32 && part >= 1
    ? "付点1/" + part : +(len / 960).toFixed(3) + "拍";
}
function rememberLength(len) {
  const menu = $("noteLength");
  menu.value = String(len);
  if (!menu.value) {
    menu.querySelector("[data-custom]")?.remove();
    const option = new Option(lengthName(len), len);
    option.dataset.custom = "";
    menu.add(option);
    menu.value = String(len);
  }
}
let cancelNoteDrag, cancelClipDrag;
const drumTrack = t => drumPart(model, t);
let showParts = localStorage.otherParts !== "off", partRows;
click("otherParts", () => {
  showParts = !showParts;
  localStorage.otherParts = showParts ? "on" : "off";
  syncParts();
});
function syncParts(explicit = false) {
  let center;
  $("otherParts").classList.toggle("on", showParts);
  $("otherParts").setAttribute("aria-pressed", String(showParts));
  const stop = Math.min(p.stop, p.start + c.bars * model.bar * p.factor);
  const range = [model,showParts,ti,!!drumRows,p.start,stop,p.transpose,p.invert];
  if (partsRange && range.every((v,i) => v === partsRange[i])) {
    center = partsCenter;
  } else {
    partsRange = range;
    partRows = new Map();
    center = partsCenter = showParts ? collectParts(stop) : undefined;
  }
  showSelectedNotes(explicit, center);
  if (typeof ChordTones !== "undefined") ChordTones.draw();
  if (!partsFrame) partsFrame = requestAnimationFrame(() => {
    partsFrame = 0;
    paintParts();
  });
  function collectParts(stop) {
    let center;
    const include = model.tracks.map((t,i) => i !== ti && drumTrack(t) === !!drumRows);
    // 空のパートは、鍵盤で弾く高さに近い音の所を見せる。最初に鳴る低いベースには合わせない。
    let nearest = Infinity;
    for (const n of model.plan.notes) {
      if (!include[n.track] || n.start >= stop || n.start+n.len <= p.start) continue;
      let pitch = n.pitch - (p.transpose ?? 0);
      if (p.invert != null) pitch = 2*p.invert - pitch;
      if (pitch < 0 || pitch > 127) continue;
      const start = Math.max(n.start,p.start), end = Math.min(n.start+n.len,stop);
      if (!partRows.has(pitch)) partRows.set(pitch, []);
      partRows.get(pitch).push({start,end,track:n.track});
      const far = Math.abs(pitch-64);
      if (far < nearest) { nearest = far; center = pitch; }
    }
    for (const row of partRows.values()) {
      row.sort((a,b) => a.start-b.start);
      // A sustained note can reach into view from before several shorter notes.
      let lastEnd = 0;
      for (const n of row) n.lastEnd = lastEnd = Math.max(lastEnd,n.end);
    }
    return center;
  }
}
let partsFrame, partsRange, partsCenter;
function paintParts() { BareBars.show(paintOtherParts); }
function paintOtherParts() {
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
// ドラムは段が少ないので、欄の高さが変わっても全部の段が見える大きさにそろえる。縦の拡大を選んだ後は、その大きさのまま。
const drumRowFit=()=>parseInt(localStorage.drumRowHeight) ||
  clamp(Math.floor((($("roll").clientHeight||200)-27)/drumRows.length),18,36);
new ResizeObserver(()=>{
  if (drumRows && !cancelNoteDrag && $("roll").clientHeight && drumRowFit()!==rowHeight) {
    rowHeight=drumRowFit();
    draw();
  }
  paintParts();
}).observe($("roll"));
// 拍の線の間隔。6/8は付点4分音符ごと、7/8は8分音符ごとに引く。
function beatTicks() {
  const {denominator:den} = model.plan, note = 3840 / den;
  return den < 8 ? 960 : model.bar % (note * 3) ? note : note * 3;
}
// 選んでいるパートの段が、小節の目盛りと下のボタンの間に全部見えるように送る。
function showLane() {
  const list = $("timeline"), lane = $("arr").querySelectorAll(".lane")[ti];
  if (!lane) return;
  const over = lane.offsetTop+lane.offsetHeight-($("addParts").offsetTop-5), under = list.scrollTop+25-lane.offsetTop;
  if (under>0) list.scrollTop -= under;
  else if (over>0) list.scrollTop += Math.min(over,-under);
}
function piano(ruler, explicit) {
  let g = $("grid"),
    unit = zoom / 960;
  g.style.width =
    54 +
    gridNotes.reduce((end,n)=>Math.max(end,n.start+n.len),gridClip.bars*model.bar) *
      unit +
    "px";
  for (let [k, v] of Object.entries({
    bar: model.bar * unit,
    beat: beatTicks() * unit,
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
  $("drumTools").hidden=!isDrums;
  if (isDrums!==rowsForDrums) {
    rowsForDrums=isDrums;
    rowHeight=isDrums ? drumRowFit() :
      Math.max(1,Math.min(36,parseInt(localStorage.rowHeight)||20));
  }
  g.classList.toggle("drums",isDrums);
  g.classList.toggle("thin",step()*unit<8);
  $("steps").hidden=!hasSteps();
  if (typeof DrumBeats !== "undefined") DrumBeats.sync();
  const shared=!onlyHere && !p.overrides && (tr.places.some(q=>q!==p && q.name===p.name) ||
    (c.shared && !stepPattern() && model.tracks.some(t=>t!==tr && t.clips.includes(c))));
  $("extendDrums").textContent=(selectedNotes().length>1 ? "選んだ音" : gridNotes.length ? (p.bar+beatBar())+"小節目の音" : "音")+"をクリップ全体に足す"+(shared?"（連動コピーも）":"");
  $("extendDrums").disabled=showA || !gridNotes.length || (gridClip.span??gridClip.bars*model.bar)<=model.bar;
  g.style.setProperty("--row",rowHeight+"px");
  g.classList.toggle("compact",rowHeight<14);
  const shift=gridShift();
  const signature = [rowHeight, drumRows, !!externalKit(),shift].join("/");
  const scale = [gridClip.bars, model.bar, unit, p.bar].join("/");
  if (g.dataset.signature !== signature) {
    g.dataset.signature = signature;
    g.dataset.scale = scale;
    g.innerHTML =
      ruler(gridClip.bars, 54, model.bar * unit, p.bar) +
      Array.from(
        { length: drumRows?.length??128 },
        (_, i) =>
          '<div class="pitch ' +
          (!isDrums && gridLabel(127-i,shift).includes("#") ? "black" : "") +
          '"><div class="key" aria-label="'+(isDrums ? drumName(rowPitch(i)) : gridLabel(127-i,shift))+'" title="Shift＋クリックで、この高さの音をまとめて選ぶ">' +
          (isDrums ? drumLabel(rowPitch(i)) : rowHeight<14 && (127-i+shift)%12 ? "" : gridLabel(127-i,shift)) +
          "</div></div>",
      ).join("") +
      '<div id="chordTones" aria-hidden="true"></div><div id="otherNotes" aria-hidden="true"></div><div id="noteLayer"></div><div class="head" id="partHead"></div>';
  } else if (g.dataset.scale !== scale) {
    g.dataset.scale = scale;
    g.querySelector(".ruler").outerHTML = ruler(gridClip.bars, 54, model.bar * unit, p.bar);
  }
  const notesHTML = gridNotes
    .map(
      (n,i) =>
        '<div class="note ' +
        (noteKey(n) === selected || noteGroup.has(noteKey(n)) ? "sel" : "") +
        '" data-row="' +
        (n.key ?? n.row) + (isDrums ? '" data-hit="'+i : "") +
        '" style="left:' +
        (54 + n.start * unit) +
        "px;top:" +
        (25 + pitchRow(n.pitch) * rowHeight) +
        "px;width:" +
        (isDrums ? step()*unit : Math.max(4, n.len * unit)) +
        // 打音は、強いほど濃い。
        "px" + (isDrums ? ";--hit:"+Math.round(clamp(n.vel-16,12,100))+"%" : "") + '">' +
        (isDrums ? "" : gridLabel(n.pitch,shift)+"<i></i>") + "</div>",
    )
    .join("");
  const layer = $("noteLayer");
  const comparison = original === null ? null : JSON.stringify([
    showA, otherPlace?.clip.notes, otherPlace?.transpose, otherPlace?.velocity,
    p.transpose, p.velocity, gridNotes.map(n=>[n.vel,n.cents,n.offsetMs,n.len]),
    unit, step(),
  ]);
  if (layer.renderedNotes !== notesHTML || layer.comparison !== comparison) {
    layer.innerHTML = notesHTML;
    layer.renderedNotes = notesHTML;
    layer.comparison = comparison;
    compareNotes(unit,otherPlace);
  }
  markMoved();
  if (typeof FeelPanel !== "undefined") FeelPanel.paint(layer,model,{ti,pi},gridNotes,unit);
  if (typeof VelocityLane !== "undefined") VelocityLane.paint(unit);
  $("listening").sync?.();
  syncParts(explicit);
  g.oncontextmenu = (e) => e.preventDefault();
  g.onpointerdown = (e) => {
    if (bare && !e.target.closest(".key")) {
      if (macContextClick(e) || e.button !== 0) return;
      const at = (e.clientX - g.getBoundingClientRect().left - 54) / zoom * 960;
      if (e.target.closest(".ruler")) return seek(clamp(bare.start + Math.round(at / step()) * step(), bare.start, bare.stop));
      if (at < 0 || at >= bare.stop - bare.start || !BareBars.open()) return;
      return g.onpointerdown(e);
    }
    let r = g.getBoundingClientRect(),
      x = e.clientX - r.left - 54,
      y = e.clientY - r.top - 25;
    if (macContextClick(e)) return;
    let pitch = rowPitch(Math.floor(y / rowHeight)),
      s = step(),
      max = c.bars * model.bar;
    if (e.target.closest(".ruler"))
      return seek(
        p.start +
          Math.round(p.factor * clamp(Math.round(x / unit / s) * s, 0, max)),
      );
    if (e.target.closest(".key") && e.shiftKey) {
      if (showA) return;
      const row=gridNotes.filter(n=>n.pitch===pitch);
      if (!row.length) return msg("この高さの音はありません");
      const chosen=new Set(selectedNotes()), drop=row.every(n=>chosen.has(n));
      for (const n of row) drop ? chosen.delete(n) : chosen.add(n);
      noteGroup.clear();
      for (const n of chosen) noteGroup.add(noteKey(n));
      selected=[...noteGroup].at(-1) ?? -1;
      draw();
      return msg(noteGroup.size + " 音を選択");
    }
    if (!isDrums && !gridLabel(pitch,shift)) return;
    if (e.target.closest(".key")) {
      if (soundPicker.blocked()) return;
      if (!$("listening").tap) return preview(pitch+shift,96,null,0,chosenVoice());
      g.setPointerCapture(e.pointerId);
      const release=$("listening").playIn(pitch+shift,96,false,false,FeelModel.eventTime(e));
      function lift(event) {
        if (event.pointerId!==e.pointerId) return;
        g.removeEventListener("lostpointercapture",lift);
        release();
      }
      g.addEventListener("lostpointercapture",lift);
      return;
    }
    if (y<0 || y>=(drumRows?.length??128)*rowHeight) return;
    if (showA) return;
    let el = e.target.closest(".note");
    if(isDrums && x>=0) {
      const hit=el && gridNotes[+el.dataset.hit];
      if(e.button===0 && e.shiftKey) return NoteTools.marquee(e,g,()=>hit && toggleNote(hit));
      if(hit && e.button===0 && primaryModifier(e)) return copyOrToggle(hit,true);
      if(hit && e.button===0 && e.altKey) {
        selectForDrag(hit);
        return NoteTools.drag(e,el,hit,unit,s,max,true);
      }
      if(hit && e.button===2) {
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
      return NoteTools.marquee(e,g,()=>{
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
          preview(pitch+shift);
        }
      });
    }
    let n = c.notes.find((n) => String(n.key ?? n.row) === el.dataset.row);
    if (e.button === 2) return removeNote(n);
    if (e.shiftKey) return toggleNote(n);
    if (primaryModifier(e)) return copyOrToggle(n);
    selectForDrag(n);
    NoteTools.drag(e,el,n,unit,s,max);
    // 押しただけなら選択の足し引き、そのまま引けば複製。
    function copyOrToggle(n,drums=false) {
      const before=[...noteGroup], last=selected;
      selectForDrag(n);
      NoteTools.drag(e,el,n,unit,s,max,drums,()=>{
        noteGroup.clear();
        for (const key of before) noteGroup.add(key);
        selected=last;
        toggleNote(n);
      });
    }
    function selectForDrag(n) {
      // Pointer selection and dragging mutate the markup outside piano().
      layer.renderedNotes = null;
      if (!noteGroup.has(noteKey(n))) {
        noteGroup.clear();
        g.querySelectorAll(".sel").forEach((x) => x.classList.remove("sel"));
      }
      selected = noteKey(n);
      $("listening").sync?.();
      el.classList.add("sel");
      inspect();
      if ($("aiContent").dataset.target !== controlTarget()) controlPanel();
    }
  };
  if (typeof ChordPanel !== "undefined") ChordPanel.paint(model,ti,pi,unit);
}
click("commands", commandPalette);
// マウスで押したボタンや欄は、選ばれたまま残る。そこでのSpaceは、もう一度押すのではなく再生に使う。
// Tabで選んだ時は、ふつうのボタンと同じに扱う。
// つまみやクリップのように、押しても焦点を取らない物を触った時は、前の焦点(stayedFocus)が残る。そこも同じに扱う。
let pressedControl = null, stayedFocus = null, pointed = false;
addEventListener("pointerdown", e => {
  pointed = true;
  stayedFocus = document.activeElement;
  pressedControl = e.target.closest?.("button,select,input,summary,[role=tab]") ?? null;
}, true);
addEventListener("keydown", e => {
  pointed = false;
  if (e.key === "Tab" || (e.target.type === "range" && /^(Arrow|Page|Home|End)/.test(e.key))) pressedControl = stayedFocus = null;
  // 数を決めたら、そのまま弾けるように欄から離れる。
  if (e.key === "Enter" && !e.isComposing && e.target.matches?.("input[type=number]") && !e.target.closest("dialog"))
    setTimeout(() => { if (document.activeElement === e.target) e.target.blur(); });
}, true);
// マウスで始めた操作の続きで焦点が移っても、Spaceは再生のままにする。
function followPressed(el) {
  if (pressedControl) pressedControl = el;
  el.focus({preventScroll:true});
}
// マウスで開いたメニューは、まだどの項目も選んでいない。最初のキーがSpaceなら、閉じて再生する。
function menuOpened(menu, close) {
  menu.spaceCloses = pointed;
  menu.menuClose = close;
  if (menu.watchesSpace) return;
  menu.watchesSpace = true;
  menu.addEventListener("keydown", e => {
    const first = menu.spaceCloses;
    menu.spaceCloses = false;
    if (!first || e.code !== "Space" || shortcutTarget(e,"open") !== "play") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    menu.menuClose();
    $("play").click();
  }, true);
}
// 矢印キーで値を変えると、画面が描き直されてつまみが入れ替わる。同じつまみに焦点を戻し、押し続けられるようにする。
let heldSlider = null;
const sliderWatch = new MutationObserver(() => {
  const {el, id, label, at} = heldSlider;
  if (el.isConnected) return;
  if (document.activeElement !== document.body) return releaseSlider();
  const next = id ? $(id) : unnamedSliders(label)[at];
  if (!next) return;
  heldSlider.el = next;
  next.focus({preventScroll:true});
});
function unnamedSliders(label) {
  return [...document.querySelectorAll("input[type=range]")].filter(el => !el.id && el.getAttribute("aria-label") === label);
}
function releaseSlider() {
  heldSlider = null;
  sliderWatch.disconnect();
}
addEventListener("keydown", e => {
  const el = e.target;
  if (e.key === "Tab" || (heldSlider && el !== heldSlider.el)) releaseSlider();
  if (el.type !== "range" || !/^(Arrow|Page|Home|End)/.test(e.key) || heldSlider?.el === el) return;
  const label = el.getAttribute("aria-label");
  heldSlider = {el, id:el.id, label, at:unnamedSliders(label).indexOf(el)};
  sliderWatch.observe(document.body, {childList:true, subtree:true});
}, true);
addEventListener("pointerdown", releaseSlider, true);
function spacePlays(e) {
  if (e.code !== "Space" || !["play","hearLead"].includes(shortcutTarget(e,"open")) || document.querySelector("dialog[open]:not(.docked)")) return false;
  if (e.target.matches?.("input[type=number],input[type=range]")) return true;
  // 窓の中のボタンで閉じると、焦点は開いたボタンへ戻る。押したボタンが見えなくなっていたら、その続きとみなす。
  const closed = pressedControl && !pressedControl.getClientRects().length;
  return (closed || e.target === pressedControl || e.target === stayedFocus) && !e.target.matches?.("input:not([type=checkbox]),textarea,[contenteditable]");
}
if (macShortcuts()) {
  for (const id of ["rowMinus", "rowPlus"]) $(id).title = shortcutLabel($(id).title);
}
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
  // 日本語入力がオンのままでも、上の鍵盤は弾ける。ほかのキーはここで止める。
  if (e.defaultPrevented || e.target.isContentEditable || !commandChord(e) ||
      document.querySelector("dialog[open]:not(.docked)") ||
      e.target.ownerDocument?.querySelector("dialog[open]:not(.docked)")) return;
  const id=shortcutTarget(e);
  if (spacePlays(e)) {
    e.preventDefault();
    if (shortcutTarget(e,"open") === "hearLead") {
      if (!e.repeat) NoteTools.fromBefore();
      return;
    }
    // 右の欄の参考曲を触っている間は、参考曲を鳴らして止める。
    // 自分の曲へ入れた直後は、入れた音を聴く。交互に鳴らしている間は、どこを触っていても止める。
    const reference = e.target.closest?.("#refLane") && !e.target.closest(".scoreCopy,#bringHarmony,#bringAudio,#partSong") && !$("listen").disabled;
    if (!e.repeat) $(alternate ? "alternate" : reference ? "listen" : "play").click();
    return;
  }
  if (primaryModifier(e) && ["commands","save","save-as"].includes(id)) {
    e.preventDefault();
    const button=Object.keys(commandIds).find(key=>commandIds[key]===id);
    $(button || id).click();
    return;
  }
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && !(e.target.type==="range" && primaryModifier(e))) return;
  if (e.target.closest?.("button,[role=tab]") && ["Space","Enter"].includes(e.code)) return;
  // 音を入れている間は、戻る音がなくなった後の一押しでクリップを消さない。
  if (commandChord(e)==="Backspace" && ($("listening").backstep?.() || $("listening").entering?.() &&
      !selectedNotes().length && !repeatSelection.range() && AudioLanes.selectedIndex()<0)) {
    e.preventDefault();
    return;
  }
  if (runEditCommand(id,e)) {
    e.preventDefault();
    return;
  }
  if (!id || Object.hasOwn(editNames,id)) return;
  if (id==="allOff") {
    e.preventDefault();
    return releaseKeys();
  }
  const button=$(id==="play" && alternate ? "alternate" : Object.keys(commandIds).find(key=>commandIds[key]===id) || id);
  if (button?.tagName==="BUTTON" && button.onclick) {
    e.preventDefault();
    return button.click();
  }
  const action=commandActions().find(a=>a.id===id);
  if (!action) return;
  e.preventDefault();
  if (!action.disabled) action.run();
};
function runEditCommand(id,e) {
  if (AudioLanes.key(e,id) || NoteTools.key(e,id) || SongTools.key(e,id) ||
      repeatSelection.key(e,id) ||
      ((!clipEdit.rangeKey(id) || selectedNotes().length) && (clipEdit.key(e,id) || editKey(e,id)))) return true;
  if (id==="delete" && $("del")) {
    $("del").click();
    return true;
  }
  return false;
}
for (let id of ["roll", "timeline"])
  $(id).addEventListener(
    "wheel",
    (e) => {
      followUntil = performance.now() + 4500;
      if (id === "roll" && (primaryModifier(e) || e.altKey)) {
        e.preventDefault();
        zoomRows(e.deltaY<0 ? 1 : -1,Math.max(0,e.clientY-$("roll").getBoundingClientRect().top-25));
      }
      if (id === "timeline" && primaryModifier(e)) {
        e.preventDefault();
        let old = barWidth;
        SongTools.resetZoom();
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
// 開き直した時、前に直していた所から続ける。曲には書かず、このパソコンにだけ残す。
function keepPlace() {
  if (src === blank || !tr || !p) return;
  const song = $("timeline"), roll = $("roll");
  const view = {track:tr.name,place:pi,start:p.start,tick:Math.round(tick),barWidth,zoom,
    scroll:[song.scrollLeft,song.scrollTop,roll.scrollLeft,roll.scrollTop].map(Math.round)};
  if (JSON.stringify(view) !== JSON.stringify(personalRecords.value("codex","view",draftKey)))
    personalRecords.write("codex","view",view,draftKey);
}
function restorePlace() {
  const view = personalRecords.value("codex","view",draftKey);
  const i = view ? model.tracks.findIndex(t=>t.name === view.track) : -1;
  if (i < 0) return;
  const places = model.tracks[i].places;
  const j = places[view.place]?.start === view.start ? view.place : places.findIndex(q=>q.start<=view.tick && view.tick<q.stop);
  if (Number.isFinite(view.barWidth)) barWidth = clamp(view.barWidth,24,360);
  if (Number.isFinite(view.zoom)) zoom = clamp(view.zoom,12,320);
  select(i,Math.max(0,j),true);
  seek(clamp(view.tick,0,model.plan.end),false);
  const [x,y,rollX,rollY] = view.scroll ?? [];
  Object.assign($("timeline"),{scrollLeft:x ?? 0,scrollTop:y ?? 0});
  Object.assign($("roll"),{scrollLeft:rollX ?? 0,scrollTop:rollY ?? 0});
}
addEventListener("DOMContentLoaded",()=>{ if (original === null) restorePlace(); });
setInterval(keepPlace,5000);
for (const id of ["timeline", "roll"]) $(id).addEventListener("scroll", wakeClock);
draw();
referencePanel(false);
setupListening();
initWorkspace();
if (earlierTakesEnabled) globalThis.theoTakes = startTakeStore();
if (rejectedScore() && src === blank)
  msg("自動保存を読み取れません。「プロジェクト」で元の曲のテキストを取り出せます");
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
  // 左右や増減のつまみは、真ん中から塗る。
  if (min < 0 && min === -max) el.style.setProperty("--from", "50%");
}
document.addEventListener("input", (e) => paintFader(e.target), true);

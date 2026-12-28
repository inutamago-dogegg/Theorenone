let rescueInPlace = false, restoredDiskSong = false, newerDiskSong = false;
let diskVersion = 0, draftVersion = Number(localStorage.draftVersion) || 0;
function diskDraft(data = "", path = "/songs/draft") {
  const req = new XMLHttpRequest();
  req.open("POST", path, false);
  req.setRequestHeader("X-Theorenone", "1");
  req.overrideMimeType("text/plain;charset=utf-8");
  req.send(data);
  if (req.status !== 200) throw Error(req.responseText);
  return req.responseText;
}
function saveDraft(score, pending) {
  if (globalThis.theoTakes?.committed(score, pending)) return;
  const version = ++draftVersion;
  try {
    const result = diskDraft(JSON.stringify({ base: diskVersion, version, score, pending }));
    if (result === "conflict") {
      msg("別の画面で下書きが変わりました。この曲は別のファイルに保存してください");
      return;
    }
    diskVersion = version;
  } catch {
    msg("下書きをパソコンに残せません。ファイルに保存してください");
  }
  mirrorDraft(score, pending, version);
}
function mirrorDraft(score, pending, version, restoring = false) {
  if (!restoring && version === diskVersion) recordTitle();
  localStorage.score = score;
  if (pending) localStorage.pendingComparison = pending;
  else localStorage.removeItem("pendingComparison");
  localStorage.draftVersion = version;
}
function rejectedScore() {
  return rescueInPlace ? localStorage.score : localStorage.rejectedSource;
}
function restoreScore() {
  try {
    const draft = JSON.parse(diskDraft());
    diskVersion = draft.version ?? 0;
    restoredDiskSong = !!diskVersion && diskVersion === draftVersion && draft.score === localStorage.score;
    if (diskVersion > draftVersion) {
      parse(draft.score);
      restoredDiskSong = newerDiskSong = true;
      draftVersion = diskVersion;
      try {
        if (localStorage.score) {
          try { parse(localStorage.score); }
          catch { localStorage.rejectedSource = localStorage.score; }
        }
        mirrorDraft(draft.score, draft.pending, diskVersion, true);
      } catch {
        rescueInPlace = true;
      }
      return draft.score === oldBlank ? blank : draft.score;
    }
  } catch {
    // Keep the browser copy available if the disk copy cannot be read.
  }
  const text = localStorage.score === oldBlank ? blank : localStorage.score || blank;
  try {
    parse(text);
    return text;
  } catch {
    try {
      localStorage.rejectedSource = text;
    } catch {
      rescueInPlace = true;
    }
    return blank;
  }
}
let safeMode = "normal";
function safeAudioPlan(plan) {
  if (safeMode === "normal") return plan;
  let all = safeMode === "all" || safeMode === "source";
  const skip = (i) => all || String(i) === safeMode;
  return {
    ...plan,
    notes: plan.notes.map((n) => (skip(n.track) ? { ...n, frozen: false } : n)),
    zones: (plan.zones ?? []).filter((z) => !skip(z.track)),
    regions: (plan.regions ?? []).filter(
      (r) =>
        safeMode !== "source" &&
        !(skip(r.track) && plan.freezes?.[r.track] === r.id),
    ),
  };
}
function bookmarks(mode, fn, database = "theorenone-bookmarks") {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("named", { keyPath: "id" });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result,
        tx = db.transaction("named", mode);
      let op = fn(tx.objectStore("named"));
      tx.oncomplete = () => resolve(op.result);
      tx.onabort = () => reject(tx.error);
      db.close();
    };
  });
}
function recoveryTools(song) {
  const mode = $("safeMode"),
    holder = $("namedList");
  song.tracks.forEach((t, i) =>
    mode.add(new Option(t.name + " を内蔵音源に置換して試聴", i)),
  );
  mode.value = safeMode;
  mode.onchange = () => {
    safeMode = mode.value;
    refresh();
    notice(
      safeMode === "normal"
        ? "通常再生に戻りました"
        : "試聴と書き出しには代わりの音を使います。曲のテキストは変わりません",
    );
  };
  if (rejectedScore()) {
    $("rescue").hidden = false;
    $("rescue").onclick = () => {
      download(rejectedScore(), ".recovery.theo");
      if (rescueInPlace) {
        if (
          confirm(
            "OKで壊れた自動保存を今の曲で置き換えます。取り出したファイルは保存できましたか？",
          )
        ) {
          rescueInPlace = false;
          persist();
          $("rescue").hidden = true;
        }
      }
    };
  }
  async function list() {
    let items = await personalRecords.points();
    holder.replaceChildren();
    for (let item of items.sort((a, b) => b.time - a.time)) {
      let row = document.createElement("p"),
        open = document.createElement("button"),
        remove = document.createElement("button");
      open.textContent =
        item.title +
        " ／ " +
        item.name +
        "　" +
        new Date(item.time).toLocaleString();
      open.disabled = original !== null;
      open.onclick = async () => {
        try {
          const saved = await personalRecords.point(item.id);
          if (saved && setSong(saved.text, saved.title)) $("studio").close();
        } catch { notice("復旧点を読み込めませんでした"); }
      };
      remove.textContent = "削除";
      remove.onclick = async () => {
        try { await personalRecords.removePoint(item.id); await list(); }
        catch { notice(personalRecords.failure); }
      };
      row.append(open, remove);
      holder.append(row);
    }
  }
  $("makeSnapshot").onclick = async () => {
    const name = $("snapshotName").value.trim();
    if (!name) return notice("復旧点の名前を入力してください");
    const item = {
      backupOnly: !!globalThis.theoTakes,
      name,
      title: $("title").value,
      text: model.lines.join("\n"),
      time: Date.now(),
      id: crypto.randomUUID(),
    };
    const ok = await personalRecords.savePoint(item);
    try { await list(); } catch { return notice("復旧点を読み込めませんでした"); }
    notice(ok ? "名前付き復旧点を保存しました" : personalRecords.failure);
  };
  list().catch((e) => notice(e.message));
}

async function mediaHint(id, buffer, name) {
  const sha = await contentId(encode(buffer));
  return (
    "  // @media " +
    id +
    " " +
    sha +
    " " +
    encodeURIComponent(name.split(/[\\/]/).pop() || "audio.wav")
  );
}
function mediaHints(lines) {
  const hints = new Map();
  lines.forEach((text, row) => {
    const m = /^\s*\/\/ @media ([a-f0-9]{32}) ([a-f0-9]{64}) (\S+)\s*$/.exec(
      text,
    );
    if (m)
      try {
        hints.set(m[1], { sha: m[2], name: decodeURIComponent(m[3]), row });
      } catch {
        /* Ignore malformed optional metadata */
      }
  });
  return hints;
}
function remapHints(lines, map) {
  for (const [row, line] of lines.entries())
    lines[row] = line.replace(
      /^(\s*\/\/ @media )([a-f0-9]{32}) /,
      (_, prefix, id) => prefix + (map.get(id) ?? id) + " ",
    );
}
async function resolveMedia(song, files) {
  const lines = song.lines.slice(),
    hints = mediaHints(lines),
    map = new Map(),
    pending = new Map(),
    conflicts = new Set();
  for (const id of dependencies(song)) {
    try {
      await request("asset/" + id, {});
    } catch {
      pending.set(id, hints.get(id));
    }
  }
  const wanted = new Set([...pending.values()].map((x) => x?.name));
  const candidates = files.filter(
    (f) =>
      f.size <= 160000000 &&
      /\.(wav|mp3|flac|ogg|aac|m4a|opus|webm)$/i.test(f.name),
  );
  function rank(f) {
    const path =
      (f.webkitRelativePath || f.name).split("/").slice(1).join("/") || f.name;
    return wanted.has(path) ? 0 : wanted.has(f.name) ? 1 : 2;
  }
  for (const f of candidates.sort((a, b) => rank(a) - rank(b))) {
    if (![...pending.values()].some(Boolean)) break;
    let pcm;
    try {
      pcm = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(
        await f.arrayBuffer(),
      );
    } catch {
      continue;
    }
    if (pcm.duration > 900) continue;
    const sha = await contentId(encode(pcm));
    let next;
    for (const [id, hint] of pending) {
      if (!hint) continue;
      if (hint.sha !== sha) {
        if (hint.name === f.name) conflicts.add(f.name);
        continue;
      }
      next ??= await storeAudio(pcm);
      map.set(id, next);
      pending.delete(id);
    }
  }
  for (const t of song.tracks) {
    for (const r of [...(t.zones ?? []), ...(t.regions ?? [])])
      if (map.has(r.id))
        lines[r.row] = lines[r.row].replace(r.id, map.get(r.id));
  }
  remapHints(lines, map);
  return {
    text: lines.join("\n"),
    report:
      "再接続 " +
      map.size +
      " 件、未解決 " +
      pending.size +
      " 件。" +
      (conflicts.size
        ? "同名で内容が異なるため除外　" + [...conflicts].join("、")
        : ""),
  };
}
function relinkButton(song, id) {
  let row = document.createElement("p"),
    input = document.createElement("input");
  input.type = "file";
  input.accept = "audio/*";
  row.append(id + " の代替音声　", input);
  input.onchange = async () => {
    try {
      const f = input.files[0];
      if (!f) return;
      const pcm = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(
        await f.arrayBuffer(),
      );
      if (pcm.duration > 900) throw Error("代替音声は15分以内にしてください");
      const uses = song.tracks
        .flatMap((t) => [...(t.regions ?? []), ...(t.zones ?? [])])
        .filter((x) => x.id === id);
      if (uses.some((x) => x.offset + x.length > pcm.length))
        throw Error("代替音声が使用区間より短いため変更しませんでした");
      const hint = await mediaHint(id, pcm, f.name);
      let key = await storeAudio(pcm);
      if (song !== model)
        throw Error("曲が変更されています。診断をやり直してください");
      if (
        edit((lines) => {
          for (const [i, line] of lines.entries())
            if (line.trimStart().startsWith("// @media " + id + " "))
              lines[i] = hint.replace(id, key);
          for (const x of uses) lines[x.row] = lines[x.row].replace(id, key);
          for (const t of song.tracks)
            for (const r of t.returns ?? [])
              if (r.frozen === id) lines[r.row] = lines[r.row].replace(id, key);
          for (const t of song.tracks)
            if (t.vst?.freeze === id)
              lines[t.vst.row] = lines[t.vst.row].replace(
                /([a-f0-9]{32})(\s*(?:\/\/.*)?)$/,
                (_, old, tail) => key + tail,
              );
        })
      ) {
        recoveryPanel();
        notice("代わりの音声を指定しました。「元に戻す」で元の素材に戻せます");
      }
    } catch (e) {
      notice(e.message);
    }
  };
  $("fileReport").append(row);
}

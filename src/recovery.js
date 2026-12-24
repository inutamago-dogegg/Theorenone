let rescueInPlace = false;
function rejectedScore() {
  return rescueInPlace ? localStorage.score : localStorage.rejectedSource;
}
function restoreScore() {
  const text = localStorage.score || blank;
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
        : "復旧用の代替音で試聴・音声出力します。ソースは保持します",
    );
  };
  if (rejectedScore()) {
    $("rescue").hidden = false;
    $("rescue").onclick = () => {
      download(rejectedScore(), ".recovery.theo");
      if (rescueInPlace) {
        if (
          confirm(
            "退避ファイルの保存を確認できましたか？ OK で破損した自動保存を現在の曲で置き換えます。",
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
    let items = await bookmarks("readonly", (s) => s.getAll());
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
      open.onclick = () => {
        setSong(item.text, item.title);
        $("studio").close();
      };
      remove.textContent = "削除";
      remove.onclick = async () => {
        await bookmarks("readwrite", (s) => s.delete(item.id));
        await list();
      };
      row.append(open, remove);
      holder.append(row);
    }
  }
  $("makeSnapshot").onclick = async () => {
    const name = $("snapshotName").value.trim();
    if (!name) return notice("復旧点の名前を入力してください");
    const item = {
      name,
      title: $("title").value,
      text: model.lines.join("\n"),
      time: Date.now(),
      id: crypto.randomUUID(),
    };
    await bookmarks("readwrite", (s) => s.add(item));
    await list();
    notice("名前付き復旧点を保存しました");
  };
  list().catch((e) => notice(e.message));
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
      let key = await storeAudio(pcm);
      if (song !== model)
        throw Error("曲が変更されています。診断をやり直してください");
      if (
        edit((lines) => {
          for (const x of uses) lines[x.row] = lines[x.row].replace(id, key);
          for (const t of song.tracks)
            if (t.vst?.freeze === id)
              lines[t.vst.row] = lines[t.vst.row].replace(
                /([a-f0-9]{32})(\s*(?:\/\/.*)?)$/,
                (_, old, tail) => key + tail,
              );
        })
      ) {
        recoveryPanel();
        notice("代替音声を指定しました。Undo で元の参照に戻せます");
      }
    } catch (e) {
      notice(e.message);
    }
  };
  $("fileReport").append(row);
}

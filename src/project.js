// Snapshot only the song source. Personal preferences and reference audio stay separate.
const storeName = "theorenone-snapshots";
function historyDB() {
  return new Promise((resolve, reject) => {
    let req = indexedDB.open(storeName, 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore("edits", {
        keyPath: "id",
        autoIncrement: true,
      });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function snapshot(text, title) {
  let db = await historyDB();
  let tx = db.transaction("edits", "readwrite");
  let table = tx.objectStore("edits");
  let last = table.openCursor(null, "prev");
  last.onsuccess = () => {
    if (last.result?.value.text !== text)
      table.add({ title, text, time: Date.now() });
    let keys = table.getAllKeys();
    keys.onsuccess = () => {
      for (let id of keys.result.slice(0, -60)) table.delete(id);
    };
  };
  tx.onabort = () => msg("復旧点を保存できません。ファイルに保存してください");
  db.close();
}
function dependencies(song) {
  const files = new Set();
  for (let track of song.tracks) {
    for (let r of [...(track.regions ?? []), ...(track.zones ?? [])])
      files.add(r.id);
  }
  return Array.from(files);
}
async function pack(song) {
  const files = dependencies(song),
    parts = [],
    manifest = { format: 1, source: song.lines.join("\n"), audio: [] };
  for (let id of files) {
    let data = await request("asset/" + id, {});
    manifest.audio.push({ id, length: data.byteLength });
    parts.push(data);
  }
  let body = new TextEncoder().encode(JSON.stringify(manifest));
  let prefix = new Uint8Array(8);
  prefix.set([84, 72, 69, 79]);
  new DataView(prefix.buffer).setUint32(4, body.length, true);
  return new Blob([prefix, body, ...parts]);
}
async function unpack(file) {
  let prefix = new DataView(await file.slice(0, 8).arrayBuffer());
  if (prefix.getUint32(0) !== 0x5448454f)
    throw Error("パッケージを認識できません");
  let offset = 8 + prefix.getUint32(4, true);
  if (offset > 16000008 || offset > file.size)
    throw Error("ヘッダーが不正です");
  let meta = JSON.parse(await file.slice(8, offset).text());
  if (meta.format !== 1) throw Error("この版には対応していません");
  let song = parse(meta.source),
    ids = new Set(dependencies(song));
  if (meta.audio.length !== ids.size) throw Error("素材数が一致しません");
  let size = offset;
  for (let item of meta.audio) {
    if (
      !ids.delete(item.id) ||
      !Number.isInteger(item.length) ||
      item.length < 44 ||
      item.length > 160000000
    )
      throw Error("素材情報が不正です");
    size += item.length;
  }
  if (size !== file.size) throw Error("素材の長さが一致しません");
  let map = new Map();
  for (let { id, length } of meta.audio) {
    let data = file.slice(offset, offset + length);
    let res = await fetch("/asset", { method: "POST", body: data });
    if (!res.ok) throw Error(await res.text());
    map.set(id, await res.text());
    offset += length;
  }
  for (let t of song.tracks) {
    for (let r of [...(t.regions ?? []), ...(t.zones ?? [])])
      song.lines[r.row] = song.lines[r.row].replace(r.id, map.get(r.id));
    if (t.vst && map.has(t.vst.freeze))
      song.lines[t.vst.row] = song.lines[t.vst.row].replace(
        /([a-f0-9]{32})(\s*(?:\/\/.*)?)$/,
        (_, id, tail) => map.get(id) + tail,
      );
  }
  return song.lines.join("\n");
}
async function recoveryPanel() {
  panel(
    "プロジェクト・復旧",
    `
 <p><button id="pack" class="hot">音声素材をまとめて保存</button> <button id="checkFiles">依存素材を確認</button></p>
 <p>パッケージには配置済み素材の全長とレンダー済みの音声を含みます。個人メモ、未使用の参考曲、プラグイン本体と状態ファイルはこのPCに残ります。</p>
 <p id="fileReport"></p>
 <p>音声の復旧モード <select id="safeMode"><option value="normal">通常</option><option value="all">外部音源・サンプラーを無効化</option><option value="source">内蔵音源のみ（素材も除外）</option></select></p>
 <button id="rescue" hidden>破損した自動保存のソースを取り出す</button>
 <p><input id="snapshotName" placeholder="復旧点の名前"><button id="makeSnapshot">名前を付けて保存</button></p><div id="namedList"></div><h3>復旧点　・　直近60件</h3><div id="backups"></div>`,
  );
  let song = model;
  recoveryTools(song);
  click("pack", async () => {
    try {
      notice("パッケージを作成中…");
      download(await pack(song), ".theopack");
      notice("保存しました");
    } catch (e) {
      notice(e.message);
    }
  });
  click("checkFiles", async () => {
    let ids = dependencies(song),
      issues = [];
    for (let id of ids) {
      try {
        await request("asset/" + id, {});
      } catch {
        issues.push(id);
      }
    }
    if (!$("fileReport") || model !== song) return;
    $("fileReport").textContent = issues.length
      ? "不足している音声　" + issues.join("、")
      : ids.length + " 件の音声を確認しました";
    for (let id of issues) relinkButton(song, id);
    if (song.tracks.some((t) => t.vst)) {
      let report = $("fileReport");
      const plugins = await plugin({ action: "list" }).catch(() => null);
      for (let t of song.tracks.filter((t) => t.vst)) {
        let name = t.vst.plugin;
        const info = await plugin({
          action: "diagnose",
          state: t.vst.state,
          bank: name.startsWith("sf2:"),
        });
        let status = info.result.exists ? "状態あり" : "状態ファイルなし";
        if (!name.startsWith("sf2:"))
          status += !plugins
            ? " ／ ワーカーなし"
            : plugins.blocked.includes(name)
              ? " ／ 隔離中"
              : plugins.result.includes(name)
                ? " ／ インストール済み"
                : " ／ 音源なし";
        let line = document.createElement("p");
        line.textContent = t.name + "　" + name + "　" + status;
        report.append(line);
      }
    }
  });
  let db = await historyDB();
  let requestAll = db.transaction("edits").objectStore("edits").getAll();
  requestAll.onsuccess = () => {
    let holder = $("backups");
    if (!holder) return;
    for (let row of requestAll.result.reverse()) {
      let button = document.createElement("button");
      button.textContent =
        new Date(row.time).toLocaleString() + "　" + row.title;
      button.disabled = original !== null;
      button.onclick = () => {
        setSong(row.text, row.title);
        $("studio").close();
      };
      holder.append(button);
    }
  };
  db.close();
}

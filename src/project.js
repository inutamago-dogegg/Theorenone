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
  const backupOnly = !!globalThis.theoTakes;
  let db = await historyDB();
  let tx = db.transaction("edits", "readwrite");
  let table = tx.objectStore("edits");
  let last = table.openCursor(null, "prev");
  last.onsuccess = () => {
    if (last.result?.value.text !== text)
      table.add({ title, text, time: Date.now(), backupOnly });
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
async function contentId(data) {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
function stateRefs(song, includeStates = true, includeBanks = false) {
  return [
    ...Array.from(song.soundDefs?.values() ?? []),
    ...song.tracks.flatMap((t) => [
      t.voiceRef ? null : t.vst,
      ...(t.inserts ?? []),
    ]),
    ...Object.values(song.plan.outputFx ?? {}).flat(),
  ].filter(
    (v) =>
      v &&
      !v.native &&
      (v.plugin.startsWith("sf2:") ? includeBanks : includeStates),
  );
}
let packageAudio = null;
async function pack(
  song,
  includeStates = false,
  includeBanks = false,
  includeMix = false,
) {
  const files = dependencies(song),
    parts = [],
    manifest = { format: 1, source: song.lines.join("\n"), audio: [] };
  for (let id of files) {
    let data = await request("asset/" + id, {});
    manifest.audio.push({
      id,
      length: data.byteLength,
      sha256: await contentId(data),
    });
    parts.push(data);
  }
  if (includeStates || includeBanks) {
    manifest.includeStates = includeStates;
    manifest.includeBanks = includeBanks;
    manifest.format = 2;
    manifest.states = [];
    for (const [id, bank] of new Map(
      stateRefs(song, includeStates, includeBanks).map((v) => [
        v.state,
        v.plugin.startsWith("sf2:"),
      ]),
    )) {
      const data = await request((bank ? "sf2/" : "voice-state/") + id, {});
      if (data.byteLength > (bank ? 350000000 : 160000000))
        throw Error("設定ファイルが大きすぎます");
      manifest.states.push({
        bank,
        id,
        length: data.byteLength,
        sha256: await contentId(data),
      });
      parts.push(data);
    }
  }
  if (includeMix) {
    const wav = await request("wav", song.plan);
    manifest.mix = { length: wav.byteLength, sha256: await contentId(wav) };
    parts.push(wav);
  }
  manifest.sourceHash = await contentId(
    new TextEncoder().encode(manifest.source),
  );
  let body = new TextEncoder().encode(JSON.stringify(manifest));
  let prefix = new Uint8Array(8);
  prefix.set([84, 72, 69, 79]);
  new DataView(prefix.buffer).setUint32(4, body.length, true);
  return new Blob([prefix, body, ...parts]);
}
async function unpack(file, result = {}) {
  let prefix = new DataView(await file.slice(0, 8).arrayBuffer());
  if (prefix.getUint32(0) !== 0x5448454f)
    throw Error("パッケージを認識できません");
  let offset = 8 + prefix.getUint32(4, true);
  if (offset > 16000008 || offset > file.size)
    throw Error("曲のファイル形式を読み取れません。開くファイルを確認してください");
  let meta = JSON.parse(await file.slice(8, offset).text());
  result.options = [!!meta.includeStates, !!meta.includeBanks, !!meta.mix];
  if (![1, 2].includes(meta.format)) throw Error("この版には対応していません");
  if (
    meta.sourceHash != null &&
    meta.sourceHash !== (await contentId(new TextEncoder().encode(meta.source)))
  )
    throw Error("曲のテキストを読み取れません。別の保存ファイルを選んでください");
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
      throw Error("素材の情報を読み取れません。別の保存ファイルを試してください");
    size += item.length;
  }
  const states = meta.format === 2 ? meta.states : [],
    refs = stateRefs(
      song,
      meta.includeStates !== false,
      meta.includeBanks === true,
    );
  if (meta.format === 2) {
    const needed = new Set(refs.map((v) => v.state));
    if (!Array.isArray(states) || states.length !== needed.size)
      throw Error("設定数が一致しません");
    for (const item of states) {
      if (
        !needed.delete(item.id) ||
        refs.some(
          (v) =>
            v.state === item.id && v.plugin.startsWith("sf2:") !== !!item.bank,
        ) ||
        !Number.isInteger(item.length) ||
        item.length < 2 ||
        item.length > (item.bank ? 350000000 : 160000000) ||
        !item.sha256
      )
        throw Error("保存した設定を読み取れません。別の保存ファイルを試してください");
      size += item.length;
    }
  }
  if (meta.mix) {
    if (
      !Number.isInteger(meta.mix.length) ||
      meta.mix.length < 44 ||
      meta.mix.length > 160000000 ||
      !meta.mix.sha256
    )
      throw Error("試聴用音声の情報を読めません。別の保存ファイルを試してください");
    size += meta.mix.length;
  }
  if (size !== file.size) throw Error("素材の長さが一致しません");
  let cursor = offset;
  for (const item of [
    ...meta.audio,
    ...states,
    ...(meta.mix ? [meta.mix] : []),
  ]) {
    if (
      item.sha256 != null &&
      item.sha256 !==
        (await contentId(
          await file.slice(cursor, cursor + item.length).arrayBuffer(),
        ))
    )
      throw Error("音声素材の内容が一致しません　" + item.id);
    cursor += item.length;
  }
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
    for (const route of t.returns ?? [])
      if (map.has(route.frozen))
        song.lines[route.row] = song.lines[route.row].replace(
          route.frozen,
          map.get(route.frozen),
        );
    if (t.vst && map.has(t.vst.freeze))
      song.lines[t.vst.row] = song.lines[t.vst.row].replace(
        /([a-f0-9]{32})(\s*(?:\/\/.*)?)$/,
        (_, id, tail) => map.get(id) + tail,
      );
  }
  remapHints(song.lines, map);
  const remap = new Map();
  for (const { id, length, bank } of states) {
    const res = await fetch(bank ? "/sf2" : "/voice-state", {
      method: "POST",
      body: file.slice(offset, offset + length),
    });
    if (!res.ok) throw Error(await res.text());
    remap.set(id, bank ? (await res.json()).id : await res.text());
    offset += length;
  }
  for (const v of refs)
    if (remap.has(v.state)) {
      if (v.stateRow != null) {
        song.lines[v.stateRow] = song.lines[v.stateRow].replace(
          v.state,
          remap.get(v.state),
        );
        continue;
      }
      song.lines[v.row] = song.lines[v.row].replace(
        /((?:insert|vst)\s+\S+\s+)[a-f0-9]{32}/,
        (_, prefix) => prefix + remap.get(v.state),
      );
    }
  if (meta.mix) {
    const header = await file.slice(offset, offset + 12).arrayBuffer();
    const view = new DataView(header);
    if (view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645)
      throw Error("試聴用WAVを認識できません");
    result.audio = file.slice(offset, offset + meta.mix.length, "audio/wav");
  }
  return song.lines.join("\n");
}
async function recoveryPanel() {
  panel(
    "プロジェクト・復旧",
    `
 <section class="taskPane"><h3>保存</h3>
 <button id="pack" class="hot">素材を含めて保存</button>
 <p>パッケージには配置済み素材の全長と作成済みの音声を含みます。個人メモ、未使用の参考曲、プラグイン本体は含みません。</p>
 <label><input id="packStates" type="checkbox">再配布できるVST3の設定も含める</label>
 <label><input type="checkbox" id="packBanks">再配布できるSF2も含める</label>
 <label><input type="checkbox" id="packMix">音源なしで試聴できる現在のミックスも同梱</label>
 <p>設定内のパスやライセンスを確認してください。読み込んだ設定は有効化するまで実行されません。</p><div id="includedMix"></div>
 <details><summary>この曲で未使用の素材と定義</summary><p>素材ファイルは削除しません。</p><ul id="unusedInSong"></ul></details><details><summary>曲のテキストを分ける・まとめる（.music）</summary><p>project.music を含むフォルダーから、共有の clip・chords・pattern をまとめて読み込みます。書き出しでは共有定義を library に分けます。音声は別途梱包してください。</p><input id="musicFolder" type="file" webkitdirectory multiple><details><summary>分割対象と保存先を指定</summary><p>チェックした範囲を相対パスに分割します。指定がなければ共有定義を分けます。</p><div id="fileChoices"></div></details><button id="splitFiles">曲のテキストを分けてZIPに保存</button></details>
 </section><section class="taskPane"><h3>見つからない素材を探す</h3>
 <button id="checkFiles">不足素材を確認</button>
 <label>フォルダーから探す <input type="file" id="mediaFolder" webkitdirectory multiple></label><small>同じ内容の音声だけを再接続します。変更は一度で取り消せます。</small>
 <p id="fileReport"></p></section>
 <section class="taskPane"><h3>前の状態へ戻す</h3>
 <p>音声の復旧モード <select id="safeMode"><option value="normal">通常</option><option value="all">外部音源・サンプラーを無効化</option><option value="source">内蔵音源のみ（素材も除外）</option></select></p>
 <button id="rescue" hidden>読めない自動保存から曲のテキストを取り出す</button>
 <div id="legacyPoints">
 <p><input id="snapshotName" placeholder="復旧点の名前"><button id="makeSnapshot">復旧点を保存</button></p><div id="namedList"></div><h4>復旧点　・　直近60件</h4><div id="backups"></div></div></section>`,
  );
  let song = model;
  if (packageAudio) {
    const url = URL.createObjectURL(packageAudio),
      audio = document.createElement("audio");
    audio.controls = true;
    audio.src = url;
    audio.onplay = () => stop();
    $("includedMix").append("同梱ミックス（保存時点）", audio);
    $("studio").addEventListener(
      "close",
      () => {
        audio.pause();
        URL.revokeObjectURL(url);
      },
      { once: true },
    );
  }
  recoveryTools(song);
  modulePanel();
  $("mediaFolder").onchange = async (e) => {
    const base = model;
    try {
      const { text, report } = await resolveMedia(base, [...e.target.files]);
      if (model !== base) throw Error("曲が変更されました");
      if (text !== src && update(text)) await recoveryPanel();
      $("fileReport").textContent = report;
    } catch (err) {
      notice(err.message);
    } finally {
      e.target.value = "";
    }
  };
  click("pack", () => {
    if (song !== model) return notice("曲が変更されました。開き直してください");
    return saveSong(true, [$("packStates").checked,$("packBanks").checked,$("packMix").checked]);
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
    const external = song.tracks
      .filter((t) => t.vst)
      .map((t) => ({ name: t.name, vst: t.vst }));
    const addInserts = (label, chain) =>
      chain?.forEach((vst, i) => {
        if (!vst.native) external.push({ name: label + " FX " + (i + 1), vst });
      });
    song.tracks.forEach((t) => addInserts(t.name, t.inserts));
    for (const [bus, chain] of Object.entries(song.plan.outputFx ?? {}))
      addInserts(+bus ? "Bus " + bus : "Master", chain);
    if (external.length) {
      let report = $("fileReport");
      const plugins = await plugin({ action: "list" }).catch(() => null);
      for (let t of external) {
        let name = t.vst.plugin;
        const info = await plugin({
          action: "diagnose",
          state: t.vst.state,
          bank: name.startsWith("sf2:"),
        }).catch(() => null);
        if (!info) {
          report.append(
            document.createTextNode(
              t.name + " " + name + " 設定を確認できません",
            ),
          );
          continue;
        }
        let status = info.result.exists ? "状態あり" : "音源設定なし";
        if (!name.startsWith("sf2:"))
          status += !plugins
            ? " ／ 音源の実行環境がありません"
            : plugins.blocked.includes(name)
              ? " ／ 使用停止中"
              : plugins.result.includes(name)
                ? " ／ インストール済み"
                : " ／ 音源なし";
        let line = document.createElement("p");
        line.textContent = trackLabel(t) + "　" + name + "　" + status;
        if (
          info.result.version &&
          plugins?.result.includes(name) &&
          !plugins.blocked.includes(name)
        ) {
          const check = document.createElement("button");
          check.textContent = "バージョンを照合（別プロセス）";
          check.onclick = async () => {
            check.disabled = true;
            try {
              const probe = await plugin({ action: "version", plugin: name });
              line.append(
                "　保存時 " +
                  info.result.version +
                  " ／ 現在 " +
                  probe.result.version +
                  (probe.result.version === info.result.version
                    ? " 一致"
                    : " バージョンが異なります。元の状態を保管して試聴してください"),
              );
              check.remove();
            } catch (e) {
              notice(e.message);
              check.disabled = false;
            }
          };
          line.append(
            "　保存時 " +
              [
                info.result.manufacturer,
                info.result.version,
                info.result.classId,
              ]
                .filter(Boolean)
                .join(" / ") +
              " ",
            check,
          );
        }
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

// Resolve only user-selected files. Importing never fetches remote paths.
function mergeMusic(files, entry = "project.music") {
  const stack = [],
    cache = new Map();
  let budget = 8000000;
  function pathFrom(base, rel) {
    const parts = base.split("/").slice(0, -1);
    if (!rel.endsWith(".music") || /[:\\]/.test(rel) || rel.startsWith("/"))
      throw Error("相対 .music パスを指定してください");
    for (const s of rel.split("/")) {
      if (!s || s === ".") continue;
      if (s === "..") {
        if (!parts.length) throw Error("フォルダ外からは読み込めません");
        parts.pop();
      } else parts.push(s);
    }
    return parts.join("/");
  }
  function expandFiles(path, parents) {
    if (parents.length >= 32 || parents.includes(path))
      throw Error("include の循環または深すぎる入れ子 " + path);
    if (!files.has(path)) throw Error("指定したファイルがありません " + path);
    const text = files
      .get(path)
      .replace(/^\uFEFF/, "")
      .replaceAll("\r\n", "\n");
    budget -= text.length + 1;
    if (budget < 0) throw Error("展開後のファイルが大きすぎます");
    const result = [];
    let comment = false;
    for (const raw of text.split("\n")) {
      const link = !comment && /^\s*include "([^"]+)"\s*$/.exec(raw);
      if (link) {
        for (const child of expandFiles(pathFrom(path, link[1]), [
          ...parents,
          path,
        ]))
          result.push(child);
        continue;
      }
      let quoted = false;
      for (let i = 0; i < raw.length; i++) {
        if (comment) {
          if (raw.startsWith("*/", i)) {
            comment = false;
            i++;
          }
        } else if (quoted && raw[i] === "\\") i++;
        else if (raw[i] === '"') quoted = !quoted;
        else if (!quoted && raw.startsWith("//", i)) break;
        else if (!quoted && raw.startsWith("/*", i)) {
          comment = true;
          i++;
        }
      }
      result.push(raw);
    }
    return result;
  }
  function resolve(path) {
    if (stack.includes(path))
      throw Error("循環 import　" + [...stack, path].join(" → "));
    if (cache.has(path)) return cache.get(path);
    if (!files.has(path)) throw Error("指定したファイルがありません　" + path);
    if (stack.length >= 32) throw Error("import が深すぎます");
    stack.push(path);
    const lines = expandFiles(path, []);
    const aliases = new Map(),
      defs = new Map(),
      body = [];
    let block = null,
      depth = 0,
      inComment = false;
    function add(name, text) {
      if (defs.has(name)) throw Error(path + "　定義が重複しています　" + name);
      budget -= text.length;
      if (budget < 0) throw Error("展開後の定義が大きすぎます");
      defs.set(name, text);
    }
    for (let raw of lines) {
      let code = "",
        string = false;
      for (let i = 0; i < raw.length; i++) {
        const pair = raw.slice(i, i + 2);
        if (inComment) {
          if (pair === "*/") {
            inComment = false;
            i++;
          }
          continue;
        }
        if (!string && pair === "//") break;
        if (!string && pair === "/*") {
          inComment = true;
          i++;
          continue;
        }
        if (raw[i] === '"') string = !string;
        code += raw[i];
      }
      code = code.trim();
      const directive =
        /^import\s+(?:"([^"]+)"\s+as\s+(\w+)|\{\s*([\w,\s]+)\s*\}\s+from\s+"([^"]+)")$/.exec(
          code,
        );
      if (!depth && directive) {
        const [, rel, ns, pick, other] = directive;
        const child = resolve(pathFrom(path, rel ?? other));
        const keys = ns
          ? [...child.defs.keys()]
          : pick.split(",").map((x) => x.trim());
        if (ns && aliases.has(ns))
          throw Error("名前空間が重複しています　" + ns);
        if (ns) aliases.set(ns, new Set(keys));
        for (const k of keys) {
          if (!child.defs.has(k)) throw Error("定義がありません　" + k);
          const name = ns ? ns + "__" + k : k;
          const text = child.defs
            .get(k)
            .replace(
              /^(\s*(?:clip|chords|pattern)\s+)\w+/,
              (_, prefix) => prefix + name,
            );
          add(name, text);
          if (path === entry) body.push(text);
        }
        continue;
      }
      if (path !== entry && !depth) {
        if (!code || code === "language 1.0") continue;
        const m = /^(?:clip|chords|pattern)\s+(\w+)\s*\{/.exec(code);
        if (!m)
          throw Error(
            path + "　モジュールでは clip・chords・pattern を定義してください",
          );
        block = { name: m[1], lines: [] };
      }
      if (block) block.lines.push(raw);
      const clean = code.replace(/"[^"]*"/g, "");
      depth +=
        (clean.match(/\{/g)?.length ?? 0) - (clean.match(/\}/g)?.length ?? 0);
      if (depth < 0) throw Error(path + "　閉じ括弧が多すぎます");
      if (!depth && block) {
        add(block.name, block.lines.join("\n"));
        block = null;
      }
      if (path === entry) {
        const target = /(?:^|\s)(?:use|apply|follow)\s+(\w+)\.(\w+)/.exec(code);
        if (target) {
          if (!aliases.get(target[1])?.has(target[2]))
            throw Error("読み込むファイルを確認してください　" + target[0]);
          raw = raw.replace(
            target[1] + "." + target[2],
            () => target[1] + "__" + target[2],
          );
        }
        body.push(raw);
      }
    }
    if (depth || inComment) throw Error(path + "　閉じていない定義があります");
    stack.pop();
    const result = { body, defs };
    cache.set(path, result);
    return result;
  }
  const merged = resolve(entry).body.join("\n");
  parse(merged);
  return merged;
}
function splitMusic(song) {
  const files = new Map(),
    lines = song.lines.slice(),
    definitions = new Map();
  for (const item of [
    ...song.progressions,
    ...song.patterns,
    ...song.tracks.flatMap((t) => t.clips.filter((c) => c.shared)),
  ]) {
    if (!/^\w+$/.test(item.name)) continue;
    definitions.set(item.row, item);
  }
  for (const item of [...definitions.values()].sort((a, b) => b.row - a.row)) {
    const path = "library/part" + item.row + ".music";
    const body = lines.splice(
      item.row,
      item.end - item.row + 1,
      "import { " + item.name + ' } from "' + path + '"',
    );
    files.set(path, body.join("\n"));
  }
  files.set("project.music", lines.join("\n"));
  if (mergeMusic(files) !== song.lines.join("\n"))
    throw Error("まとめ直すと曲のテキストが変わるため、分割を中止しました。分けずに保存してください");
  return files;
}
function splitSelected(song, chosen) {
  const files = new Map(),
    paths = new Set(["project.music"]),
    nodes = [];
  for (const { item, path } of chosen) {
    const parts = path.split("/");
    if (
      !/\.music$/.test(path) ||
      paths.has(path.toLowerCase()) ||
      parts.some(
        (x) =>
          !x ||
          /[. ]$/.test(x) ||
          /[\\:*?"<>|\x00-\x1f]/.test(x) ||
          /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(x),
      )
    )
      throw Error("分割先が重複または無効です " + path);
    paths.add(path.toLowerCase());
    nodes.push({
      start: item.row,
      end: item.end ?? item.row,
      path,
      children: [],
    });
  }
  const root = {
      start: 0,
      end: song.lines.length - 1,
      path: "project.music",
      children: [],
    },
    stack = [root];
  for (const node of nodes.sort((a, b) => a.start - b.start || b.end - a.end)) {
    while (stack.length > 1 && node.start > stack.at(-1).end) stack.pop();
    const parent = stack.at(-1);
    if (node.end > parent.end || node.start > node.end)
      throw Error("分割範囲を確認してください");
    parent.children.push(node);
    stack.push(node);
  }
  function write(node) {
    const lines = song.lines.slice(node.start, node.end + 1);
    for (const child of node.children.reverse()) {
      write(child);
      const src = node.path.split("/").slice(0, -1),
        dest = child.path.split("/");
      while (src.length && src[0] === dest[0]) {
        src.shift();
        dest.shift();
      }
      lines.splice(
        child.start - node.start,
        child.end - child.start + 1,
        'include "' + "../".repeat(src.length) + dest.join("/") + '"',
      );
    }
    files.set(node.path, lines.join("\n"));
  }
  write(root);
  if (mergeMusic(files) !== song.lines.join("\n"))
    throw Error("まとめ直した曲のテキストが元と違います。分割前のファイルを確認してください");
  return files;
}
function modulePanel() {
  const parsed = model,
    unused = $("unusedInSong");
  const used = new Set(dependencies(parsed));
  const listUnused = (text) => {
    const li = document.createElement("li");
    li.textContent = text;
    unused.append(li);
  };
  for (const [id, hint] of mediaHints(parsed.lines))
    if (!used.has(id)) listUnused("音声 " + hint.name + " · " + id);
  const referenced = new Set(
    parsed.tracks.flatMap((t) => t.places.map((p) => p.clip?.row)),
  );
  for (const t of parsed.tracks)
    for (const clip of t.clips)
      if (!referenced.has(clip.row)) listUnused(t.name + " / " + clip.name);
  for (const name of parsed.soundDefs.keys())
    if (!parsed.tracks.some((t) => t.voiceRef === name))
      listUnused("音色 " + name);
  if (!unused.children.length) listUnused("該当なし");
  const options = [];
  const seen = new Set();
  function addFile(item, path) {
    if (seen.has(item.row) || item.row == null || item.end == null) return;
    seen.add(item.row);
    const label = document.createElement("label"),
      enabled = document.createElement("input"),
      field = document.createElement("input");
    enabled.type = "checkbox";
    field.value = path + ".music";
    field.style.width = "50%";
    label.append(enabled, item.name + " → ", field);
    label.style.display = "block";
    $("fileChoices").append(label);
    options.push({ item, field, enabled });
  }
  for (const t of model.tracks) {
    addFile(t, "tracks/" + t.name);
    for (const clip of t.clips)
      addFile(clip, "clips/" + (clip.shared ? "" : t.name + "/") + clip.name);
  }
  for (const d of [...model.progressions, ...model.patterns])
    addFile(d, "library/" + d.name);
  click("splitFiles", () => {
    try {
      const zip = {};
      if (model !== parsed)
        throw Error("曲が変更されました。分割範囲を選び直してください");
      const chosen = options
        .filter((x) => x.enabled.checked)
        .map((x) => ({ item: x.item, path: x.field.value.trim() }));
      for (const [path, body] of chosen.length
        ? splitSelected(model, chosen)
        : splitMusic(model))
        zip[path] = fflate.strToU8(body);
      zip["project.meta.toml"] = fflate.strToU8(
        projectMetadata(model, $("title").value),
      );
      download(fflate.zipSync(zip), "-source.zip");
    } catch (e) {
      notice(e.message);
    }
  });
  $("musicFolder").onchange = async (e) => {
    try {
      const files = new Map();
      let bytes = 0;
      const base = revision;
      for (const f of e.target.files) {
        if (!f.name.endsWith(".music") && f.name !== "project.meta.toml")
          continue;
        bytes += f.size;
        if (bytes > 8000000 || files.size >= 1024)
          throw Error("曲のテキストは8 MB、1024件までです。容量と件数を確認してください");
        const name = f.webkitRelativePath.split("/").slice(1).join("/");
        files.set(name, await f.text());
      }
      const [source, title] = mergeMetadata(
        mergeMusic(files),
        files.get("project.meta.toml"),
      );
      const resolved = await resolveMedia(parse(source), [...e.target.files]);
      if (base !== revision || original !== null)
        throw Error("曲を確認してから再度開いてください");
      setSong(resolved.text, title);
      $("studio").close();
      msg("プロジェクトを統合しました。" + resolved.report);
    } catch (e) {
      notice(e.message);
    } finally {
      e.target.value = "";
    }
  };
}

function writeMetadata(lines, track, value) {
  const row = "  // @track-meta " + JSON.stringify(value);
  if (track.metaRow == null) lines.splice(track.end, 0, row);
  else lines[track.metaRow] = row;
}
function metaPanel() {
  const target = tr;
  panel(
    "トラック情報　／　" + trackLabel(target),
    '<p>表示名 <input id="metaName" maxlength="80"> 色 <input type="color" id="metaColor"></p><p>役割 <input id="metaRole" maxlength="160"></p><label>制作メモ<textarea id="metaMemo" maxlength="4096" style="height:130px"></textarea></label><p><button id="saveMeta" class="hot">保存</button> <button id="clearMeta">初期化</button></p>',
  );
  $("metaName").value = target.meta?.display_name ?? "";
  $("metaRole").value = target.meta?.role ?? "";
  $("metaColor").value = color(ti);
  $("metaMemo").value = target.meta?.memo ?? "";
  click("saveMeta", () => {
    if (target !== tr) return notice("トラック情報を開き直してください");
    const value = {
      display_name: $("metaName").value,
      color: $("metaColor").value,
      role: $("metaRole").value,
      memo: $("metaMemo").value,
    };
    if (edit((l) => writeMetadata(l, target, value))) finishPanelEdit();
  });
  $("clearMeta").disabled = target.metaRow == null;
  click("clearMeta", () => {
    if (target === tr && edit((l) => l.splice(target.metaRow, 1)))
      $("studio").close();
  });
}
function projectMetadata(song, title) {
  const lines = ["[project]", "title = " + JSON.stringify(title)];
  for (const t of song.tracks)
    if (t.meta) {
      lines.push("", "[tracks." + JSON.stringify(t.name) + "]");
      for (const [k, v] of Object.entries(t.meta))
        lines.push(k + " = " + JSON.stringify(v));
    }
  return lines.join("\n") + "\n";
}
function mergeMetadata(source, toml) {
  if (!toml) return [source, "project"];
  const model = parse(source),
    values = new Map();
  let section,
    title = "project";
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "[project]") {
      section = null;
      continue;
    }
    const track = /^\[tracks\.("[^"]+"|[\w-]+)\]$/.exec(line);
    if (track) {
      const name = track[1].replaceAll('"', "");
      section = model.tracks.find((t) => t.name === name);
      if (!section) throw Error("該当するトラックがありません　" + name);
      values.set(section, { ...section.meta });
      continue;
    }
    const m =
      /^(title|display_name|color|role|memo)\s*=\s*("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/.exec(
        line,
      );
    if (!m) throw Error("未対応の project.meta.toml 行　" + line);
    if (!section && m[1] === "title") title = JSON.parse(m[2]);
    else if (section && m[1] !== "title")
      values.get(section)[m[1]] = JSON.parse(m[2]);
    else throw Error("メタデータの見出しを確認してください");
  }
  for (const [track, value] of [...values].sort(([a], [b]) => b.row - a.row))
    writeMetadata(model.lines, track, value);
  return [model.lines.join("\n"), title];
}

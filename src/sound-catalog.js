const soundCatalog = (() => {
  const windows = /^Win/i.test(navigator.platform);
  const id = /^[a-f0-9]{32}$/;
  const font = /^sf2:\d+:\d+$/;
  const failed = "音を読み込めませんでした。詳しい設定で音源を確認してください。曲は変わっていません。";
  const stopped = "試聴を中止しました。";
  const isolated = "前回の異常終了で使用を停止しています。詳しい設定で確認してください。";
  const missing = "音源が見つかりません。詳しい設定で確認してください。";
  let rows = new Map();
  const cache = new Map(), pending = new Map();
  function read(k, fallback) {
    if (cache.has(k)) return cache.get(k);
    try { return JSON.parse(localStorage.getItem("soundCatalog." + k)) ?? fallback; }
    catch { return fallback; }
  }
  function save(k, value) {
    cache.set(k, value);
    try { localStorage.setItem("soundCatalog." + k, JSON.stringify(value)); }
    catch { /* Keep the session copy when storage is full. */ }
  }
  const remembered = read("effects", []);
  const effects = new Set(Array.isArray(remembered) ? remembered : []);
  function identity({voice, vst, zones = []}) {
    const samples = zones.map(zoneText);
    if (!vst && !samples.length) return "built-in:" + voice;
    if (vst && font.test(vst.plugin) && !samples.length)
      return vst.plugin + ":" + vst.state;
    return "saved:" + JSON.stringify([vst ? [vst.plugin, vst.state] : voice, samples]);
  }
  function current(track) {
    if (!track) return null;
    const key = identity(track);
    if (rows.has(key)) return key;
    const origin = read("origin." + key, null);
    if (rows.has(origin)) return origin;
    if (!track.vst && !track.zones?.length && voices[track.voice]) return key;
    return null;
  }

  // Only metadata and disposal go around the editor's recovery-mode check.
  // All loads go through plugin(), including the host's quarantine check.
  async function metadata(action, candidate) {
    const res = await fetch("/plugin", {
      method: "POST", body: JSON.stringify({action, id: candidate}),
    });
    if (!res.ok) throw Error(failed);
    return res.json();
  }
  function refresh(name, load) {
    if (!pending.has(name))
      pending.set(name, Promise.resolve().then(load).then(data => {
        save(name, data);
        return data;
      }).finally(() => pending.delete(name)));
    return pending.get(name);
  }
  async function list(onBatch) {
    const listing = new Map();
    rows = listing;
    const previous = windows && read("plugins", null);
    function send(items) {
      const batch = [];
      for (const item of items) {
        const {key, name, source, kind, problem} = item;
        if (listing.has(key)) continue;
        listing.set(key, item);
        batch.push({key, name, source, kind, ...(kind === "built-in" && {voice:item.voice, english:voices[item.voice]}), ...(problem && {problem})});
      }
      if (batch.length) onBatch(batch);
    }
    const groups = ["ピアノ・鍵盤","ベル・マレット","オルガン","ギター","ベース","弦","合唱",
      "金管","木管","シンセのリード","パッド","民族楽器","打楽器","効果音","ドラム"];
    const order = [...groups].flatMap(group => recordedVoices.filter(v => v.group === group).map(v => v.voice));
    const fast = [...order, ...voices.slice(0,13).keys()].map(voice => ({
      key: identity({voice}), name:voiceLabel(voice), voice,
      source: recordedVoices[voice-13]?.group ?? "内蔵", kind: "built-in",
    }));
    let saved;
    try { saved = getList("voiceLibrary"); } catch {}
    for (const item of Array.isArray(saved) ? saved : []) {
      try {
        const {name, voice, vst, zones = []} = item;
        if (!Number.isInteger(voice) || !voices[voice] || typeof name !== "string" ||
            !name || !Array.isArray(zones)) continue;
        if (vst && (typeof vst.plugin !== "string" || !vst.plugin || !id.test(vst.state))) continue;
        let problem;
        if (vst && !font.test(vst.plugin)) {
          if (!windows || effects.has(vst.plugin) || previous?.result?.[vst.plugin]?.effect) continue;
          if (previous?.blocked?.includes(vst.plugin)) problem = isolated;
          else if (previous?.result && !Object.hasOwn(previous.result, vst.plugin)) problem = missing;
          else if (!enabledStates.has(stateKey(vst))) problem = "「音源・素材」で登録した音色を有効にしてください。";
        }
        fast.push({key: identity(item), name, voice, vst, zones, problem,
          source: vst ? (font.test(vst.plugin) ? "SoundFont" : vst.plugin) : "登録した音色",
          kind: "saved"});
      } catch { /* Skip a damaged registration without hiding other sounds. */ }
    }
    send(fast);
    function banks(data) {
      if (!Array.isArray(data)) return;
      for (const bank of data) {
        if (!id.test(bank?.id) || !Array.isArray(bank.presets)) continue;
        const sounds = [];
        for (const p of bank.presets) {
          const plugin = "sf2:" + p?.bank + ":" + p?.program;
          if (!font.test(plugin)) continue;
          const vst = {plugin, state: bank.id};
          sounds.push({key: identity({vst}), name: p.name || "SoundFont",
            source: bank.name || "SoundFont", kind: "soundfont", vst, voice: 0});
        }
        send(sounds);
      }
    }
    function plugins(data) {
      const sounds = [];
      for (const [plugin, info] of Object.entries(data?.result ?? {})) {
        if (!info || info.effect || effects.has(plugin)) continue;
        const body = {kind: "vst3", voice: 0, plugin, source: "VST3",
          name: plugin.replace(/\.vst3$/i, ""), key: "vst3:" + plugin,
          problem: data.blocked?.includes(plugin) ? isolated : undefined};
        sounds.push(body);
        for (const p of Array.isArray(info.sounds) ? info.sounds : [])
          if (p?.file && p.name) sounds.push({...body, name: p.name,
            source: body.name, file: p.file, key: JSON.stringify([plugin, p.file])});
      }
      send(sounds);
    }
    banks(read("banks", []));
    if (windows) plugins(previous);
    const jobs = [refresh("banks", soundBanks).then(banks)];
    if (windows) jobs.push(refresh("plugins", () => metadata("catalog")).then(plugins));
    await Promise.allSettled(jobs);
  }

  async function prepare(key, token = {}) {
    const row = rows.get(key);
    if (token.cancelled) throw Error(stopped);
    if (!row) throw Error(missing);
    const {voice, file} = row;
    const zones = structuredClone(row.zones ?? []);
    const lines = ['instrument "' + voices[voice] + '"', ...zones.map(zoneText)];
    if (lines.some(line => /[\r\n]/.test(line))) throw Error(failed);
    const name = row.plugin ?? row.vst?.plugin;
    let vst, candidate, finished;
    async function discard(value) {
      try { await metadata("discard", value); }
      catch { console.warn("試聴した音の設定を片付けられませんでした。", value); }
    }
    if (name) {
      if (row.vst && !id.test(row.vst.state)) throw Error(failed);
      if (["all", "source", String(ti)].includes(safeMode))
        throw Error("復旧モード中です。通常に戻してから試してください。");
      if (font.test(name)) {
        vst = {plugin: name, state: row.vst.state, freeze: "-"};
      } else {
        if (!windows || effects.has(name)) throw Error(missing);
        const latest = read("plugins", null);
        if (latest?.blocked?.includes(name)) throw Error(isolated);
        if (latest?.result && (!Object.hasOwn(latest.result, name) || latest.result[name].effect))
          throw Error(missing);
        if (row.vst && !enabledStates.has(stateKey(row.vst)))
          throw Error("「音源・素材」で登録した音色を有効にしてください。");
        const work = plugin({action: "candidate", plugin: name, file, state: row.vst?.state});
        let timer, reply;
        try {
          reply = await Promise.race([work, new Promise((_, reject) => {
            timer = setInterval(() => { if (token.cancelled) reject(Error(stopped)); }, 40);
          })]);
        } catch (e) {
          if (token.cancelled) {
            work.then(r => discard(r.id), () => {});
            throw Error(stopped);
          }
          throw Error(e.message?.includes("隔離") ? isolated : failed);
        } finally { clearInterval(timer); }
        candidate = reply.id;
        if (!id.test(candidate) || candidate === row.vst?.state) throw Error(failed);
        if (reply.result?.instrument === false) {
          effects.add(name);
          save("effects", [...effects]);
        }
        if (token.cancelled || reply.result?.instrument !== true) {
          await discard(candidate);
          throw Error(token.cancelled ? stopped : effects.has(name) ? "この音源は効果用です。" : failed);
        }
        vst = {plugin: name, state: candidate, freeze: "-"};
      }
      lines.push("vst " + encodeURIComponent(name) + " " + vst.state + " -");
    }
    function dispose() {
      if (finished) return;
      finished = true;
      if (candidate) return discard(candidate);
    }
    async function commit() {
      if (finished || token.cancelled) {
        await dispose();
        throw Error(stopped);
      }
      finished = true;
      if (candidate) {
        try { await metadata("adopt", candidate); }
        catch {
          await discard(candidate);
          throw Error("音の設定を残せませんでした。曲は変わっていません。");
        }
        const assigned = identity({voice, vst, zones});
        save("origin." + assigned, key);
      }
      return lines;
    }
    return {voice, vst, zones, commit, dispose};
  }
  return {list, prepare, current};
})();

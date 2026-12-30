// 返事を待って画面を止める保存は、音や絵の読み込みと接続を分け合わない入口へ送る。
function saveRequest(path) {
  const req = new XMLHttpRequest(), door = globalThis.document?.querySelector('meta[name="save-door"]')?.content || "";
  req.open("POST", door + path, false);
  if (!door) req.setRequestHeader("X-Theorenone", "1");
  return req;
}
// Keep the existing synchronous list API. Only the first use and commits
// cross the loopback connection. Large archived scores use async requests.
const personalRecords = (() => {
  const cache = new Map(), snapshots = new WeakMap(), voices = new WeakMap(), lastRead = new Map();
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("theo-records") : null;
  if (channel) channel.onmessage = e => cache.delete(e.data);
  const failure = "保存できませんでした。ディスクの空きを確かめてください";
  let notified = false;
  function receive(doc) {
    if (doc.restored && !notified) {
      notified = true;
      notice("記録が壊れていたため、最後の控えから戻しました");
    }
    return doc;
  }
  function send(kind, body = {}) {
    const req = saveRequest("/records/" + kind);
    req.send(JSON.stringify(body));
    if (req.status !== 200) throw Error(failure);
    return receive(JSON.parse(req.responseText));
  }
  function changed(kind, doc) {
    cache.set(kind, doc.rows);
    channel?.postMessage(kind);
    return doc.rows;
  }
  // A change detector only. The imported ids in the file survive deletions.
  function stamp(text) {
    let a = 1, b = 7;
    for (let i = 0; i < text.length; i++) {
      a = Math.imul(a ^ text.charCodeAt(i), 16777619);
      b = Math.imul(b ^ text.charCodeAt(i), 65599);
    }
    return text.length + ":" + a + ":" + b;
  }
  function identity(kind, v) {
    if (kind === "songDrafts") return v.key;
    if (kind === "preferences") return v?.uuid;
    if (kind === "scoreReferences") return v?.id;
    if (kind === "voiceLibrary") return voices.get(v) ?? crypto.randomUUID();
    if (kind === "insertChains" || kind === "presets") return v?.name;
    return v;
  }
  function legacyValues(raw) {
    try { return JSON.parse(raw); } catch {}
    // Recover independently delimited entries, including a complete prefix
    // before a truncated tail. Never guess at the content of a damaged item.
    const text = raw.trim(), values = [];
    if (!text.startsWith("[")) return values;
    let start = 1, depth = 0, quoted = false;
    for (let i = 1; i < text.length; i++) {
      const c = text[i];
      if (quoted && c === "\\") { i++; continue; }
      if (c === '"') quoted = !quoted;
      if (quoted) continue;
      if (!depth && (c === "," || c === "]")) {
        try { values.push(JSON.parse(text.slice(start, i))); } catch {}
        if (c === "]") break;
        start = i + 1;
      } else if (c === "{" || c === "[") depth++;
      else if (c === "}" || c === "]") depth--;
    }
    return values;
  }
  function legacyRows(kind, raw) {
    const values = legacyValues(raw);
    if (!Array.isArray(values)) return [];
    const counts = new Map(), rows = [];
    for (const value of values) {
      if (kind === "songDrafts") {
        const broken = !value || typeof value !== "object" || Array.isArray(value);
        const item = broken ? {unreadable:value} : value;
        const hash = stamp(JSON.stringify(broken ? value : [item.name,item.text,item.draft]));
        const n = counts.get(hash) ?? 0;
        counts.set(hash, n + 1);
        if (!item.key && !item.file && !broken && rows.some(r =>
          r.value.name === item.name && r.value.text === item.text && r.value.draft === item.draft)) continue;
        item.key ||= item.file?.id || "old:" + hash + ":" + (broken ? n : 0);
        rows.push({id:item.key, value:item});
        continue;
      }
      let id = identity(kind, value);
      if (kind === "voiceLibrary") {
        const hash = stamp(JSON.stringify(value)), n = counts.get(hash) ?? 0;
        counts.set(hash, n + 1);
        id = "old:" + hash + ":" + n;
      }
      if (typeof id === "string" && id) rows.push({id, value});
    }
    return rows;
  }
  function load(kind) {
    if (cache.has(kind) && kind !== "songDrafts") return cache.get(kind);
    const doc = send(kind);
    let raw;
    try { if (kind !== "tags") raw = localStorage.getItem(kind); } catch {}
    const source = raw && stamp(raw);
    if (source && doc.version === 1 && doc.source !== source) {
      return changed(kind, send(kind, {source, legacy:legacyRows(kind, raw)}));
    }
    cache.set(kind, doc.rows);
    return doc.rows;
  }
  function read(kind) {
    try {
      const rows = load(kind);
      const list = rows.map(({id, value}) => {
        const entry = structuredClone(value);
        if (kind === "voiceLibrary") voices.set(entry, id);
        return entry;
      });
      snapshots.set(list, rows);
      lastRead.set(kind, rows);
      return list;
    } catch {
      notice("記録を読み込めませんでした");
      const list = [];
      snapshots.set(list, null);
      lastRead.set(kind, null);
      return list;
    }
  }
  function save(kind, list, base = list) {
    try {
      const before = snapshots.has(base) ? snapshots.get(base)
        : lastRead.has(kind) ? lastRead.get(kind) : load(kind);
      if (!before) throw Error(failure);
      const old = new Map(before.map(r => [r.id, r])), put = [];
      for (const value of list) {
        const id = identity(kind, value), prior = old.get(id);
        old.delete(id);
        if (!prior || JSON.stringify(prior.value) !== JSON.stringify(value) ||
            (kind === "soundRecent" && value === list[0] && before[0]?.id !== id))
          put.push({id, value});
      }
      const remove = [...old.values()];
      if (put.length || remove.length)
        lastRead.set(kind, changed(kind, send(kind, {put, remove})));
      return true;
    } catch { notice(failure); return false; }
  }
  // Open existing stores read-only. Abort creation on a fresh profile.
  async function legacy(database, store, operation) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(database);
      open.onupgradeneeded = () => { open.transaction.abort(); resolve(undefined); };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        try {
          if (!db.objectStoreNames.contains(store)) return resolve(undefined);
          const request = operation(db.transaction(store).objectStore(store));
          request.transaction.oncomplete = () => resolve(request.result);
          request.transaction.onabort = () => reject(request.transaction.error);
          request.onerror = () => reject(request.error);
        } catch (e) { reject(e); }
        finally { db.close(); }
      };
    });
  }
  async function archived(kind, key, body = {}) {
    const res = await fetch("/records/" + kind, {method:"POST", headers:{"X-Theorenone":"1"},
      body:JSON.stringify({key, ...body})});
    if (!res.ok) throw Error(failure);
    return receive(await res.json());
  }
  const score = (key, body) => archived("scores", key, body);
  const oldScores = fn => legacy("theorenone-preference-scores", "named", fn);
  async function migrateScore(key, doc) {
    if (doc.source || doc.version !== 1) return doc;
    const value = await oldScores(s => s.get(key));
    if (value?.id !== key || typeof value.text !== "string" || !Number.isFinite(value.start)) return doc;
    return score(key, {source:key, legacy:[{id:key, value}]});
  }
  async function getScore(key) {
    return (await migrateScore(key, await score(key))).rows[0]?.value;
  }
  async function putScore(value) {
    await score(value.id, {source:value.id, put:[{id:value.id, value}]});
  }
  async function deleteScore(id) {
    const value = await getScore(id);
    if (value) await score(id, {source:id, remove:[{id, value}]});
  }
  let importing;
  async function migrateTags() {
    const read = fn => legacy("theorenone-sound-index", "analysis", fn);
    const keys = await read(store => store.getAllKeys());
    const doc = send("tags");
    // Check keys without reading the analysis values. Old versions can also
    // tag an existing key, so check that entry when opening its folder.
    const source = keys && stamp(JSON.stringify(keys));
    if (!keys?.length || doc.version !== 1 || doc.source === source) {
      cache.set("tags", doc.rows);
      return;
    }
    const rows = [];
    await read(store => {
      const req = store.openCursor();
      req.addEventListener("success", () => {
        const cursor = req.result;
        if (!cursor) return;
        if (typeof cursor.key === "string" && typeof cursor.value?.tags === "string")
          rows.push({id:cursor.key, value:cursor.value.tags});
        cursor.continue();
      });
      return req;
    });
    changed("tags", send("tags", {source, legacy:rows}));
  }
  async function tags() {
    await (importing ??= migrateTags().catch(e => { importing = null; throw e; }));
    return new Map(load("tags").map(r => [r.id, r.value]));
  }
  async function setTags(id, value) {
    await tags();
    changed("tags", send("tags", {put:[{id, value}]}));
  }
  async function clearTags(items) {
    // An empty tag masks the read-only legacy tag on later folder scans.
    const current = await tags(), put = [];
    for (const item of items) {
      if (item.tags && current.get(item.key) === item.tags) put.push({id:item.key, value:""});
    }
    if (put.length) changed("tags", send("tags", {put}));
  }
  function legacyTag(id, value) {
    const doc = send("tags");
    if (doc.version !== 1) return;
    const rows = changed("tags", send("tags", {source:doc.source, legacy:[{id,value}]}));
    return rows.find(r => r.id === id)?.value;
  }
  const pending = new Map();
  function oldCodex(key) {
    const legacy = [];
    for (const id of ["draft","reply"]) {
      const raw = localStorage.getItem("codex."+id+"."+key);
      if (raw == null) continue;
      try { legacy.push({id,value:id === "reply" ? JSON.parse(raw) : raw}); } catch {}
    }
    return legacy.length ? {key,legacy,source:key} : {key};
  }
  function rowsFor(kind, key) {
    const name = key ? kind+":"+key : kind;
    if (cache.has(name)) return cache.get(name);
    const body = kind === "codex" ? oldCodex(key) : key ? {key} : {};
    if (kind === "source") {
      const legacy = [];
      if (localStorage.draft != null)
        legacy.push({id:"active",value:{text:localStorage.draft,base:localStorage.base ?? src}});
      if (localStorage.retiredDraft) {
        try { legacy.push({id:"retired",value:JSON.parse(localStorage.retiredDraft)}); } catch {}
      }
      if (legacy.length) Object.assign(body,{legacy,source:"source"});
    }
    try {
      const doc = send(kind,body);
      cache.set(name,doc.rows);
      return doc.rows;
    } catch { notice(failure); return null; }
  }
  function value(kind,id,key) {
    const name = key ? kind+":"+key : kind;
    if (pending.get(name)?.has(id)) return pending.get(name).get(id);
    return rowsFor(kind,key)?.find(r=>r.id===id)?.value;
  }
  function write(kind,id,value,key) {
    const name = key ? kind+":"+key : kind;
    try {
      const rows = rowsFor(kind,key);
      if (!rows) throw Error(failure);
      const put = value == null ? [] : [{id,value}];
      const remove = value == null ? rows.filter(r=>r.id===id) : [];
      if (put.length || remove.length) changed(name,send(kind,{key,put,remove}));
      pending.get(name)?.delete(id);
      return true;
    } catch {
      if (!pending.has(name)) pending.set(name,new Map());
      pending.get(name).set(id,value);
      notice(failure);
      return false;
    }
  }
  // 曲名のように、書き終わりを画面が待たなくてよい物。
  async function writeSoon(kind,value) {
    const res = await fetch("/records/"+kind,{method:"POST",keepalive:true,headers:{"X-Theorenone":"1"},
      body:JSON.stringify({put:[{id:kind,value}]})});
    if (!res.ok) throw Error(failure);
    cache.set(kind,receive(await res.json()).rows);
  }
  function sendSourceOnExit(value,expected) {
    // Chromium may refuse synchronous XHR during page dismissal.
    fetch("/records/source",{method:"POST",keepalive:true,headers:{"X-Theorenone":"1"},
      body:JSON.stringify({expected,put:[{id:"active",value}]})}).catch(()=>notice(failure));
  }
  function session(key,title) {
    try {
      const doc = send("session",{...oldCodex(key),title});
      cache.set("codex:"+key,receive(doc.codex).rows);
      cache.set("title",receive(doc.title).rows);
      return doc.title.rows[0]?.value;
    } catch {
      // Do not retry the bootstrap synchronously for each field.
      cache.set("codex:"+key,null);
      setTimeout(()=>cache.delete("codex:"+key),0);
      notice(failure);
    }
  }
  const unsavedPoints = new Map();
  let importingPoints;
  async function importPoints() {
    const read = fn => legacy("theorenone-bookmarks","named",fn);
    for (const key of await read(s=>s.getAllKeys()) || []) {
      if ((await archived("bookmarks",key,{probe:true})).source) continue;
      const item = await read(s=>s.get(key));
      if (item) {
        try { await archived("bookmarks",key,{source:key,legacy:[{id:key,value:item}]}); }
        catch { notice(failure); }
      }
    }
  }
  async function points() {
    await (importingPoints ??= importPoints().catch(e=>{ importingPoints = null; throw e; }));
    const {items} = await archived("bookmarkList","");
    return [...items.filter(i=>!unsavedPoints.has(i.id)),...unsavedPoints.values()];
  }
  async function point(id) {
    return unsavedPoints.get(id) ?? (await archived("bookmarks",id)).rows[0]?.value;
  }
  async function savePoint(item) {
    const id = item.id;
    try { await archived("bookmarks",id,{source:id,put:[{id,value:item}]}); }
    catch { unsavedPoints.set(id,item); return false; }
    return true;
  }
  async function removePoint(id) {
    const value = await point(id);
    if (value) await archived("bookmarks",id,{source:id,remove:[{id,value}]});
    unsavedPoints.delete(id);
  }
  // Unchanged old records need no reading at startup. Using a kind still checks
  // its file, so a missing mark or a lost file only costs another import.
  function importOnce(kind, raw, work) {
    if (!raw) return;
    const mark = "records." + kind, now = stamp(raw);
    try {
      if (localStorage.getItem(mark) === now) return;
      if (work()) localStorage.setItem(mark, now);
    } catch {}
  }
  function migrateList(kind) {
    importOnce(kind, localStorage.getItem(kind), () => {
      try { load(kind); return true; } catch { notice(failure); }
    });
  }
  async function migrate() {
    migrateList("songDrafts");
    const {draft, base, retiredDraft} = localStorage;
    if (draft != null || retiredDraft)
      importOnce("source", JSON.stringify([draft, base, retiredDraft]), () => rowsFor("source"));
    for (const k of Object.keys(localStorage)) {
      const match = /^codex\.(?:draft|reply)\.(.+)$/.exec(k);
      if (match) importOnce(k, localStorage[k], () => rowsFor("codex",match[1]));
    }
    importingPoints ??= importPoints().catch(()=>{ importingPoints = null; notice(failure); });
    for (const kind of ["preferences","voiceLibrary","insertChains","presets","soundStars","soundRecent"])
      migrateList(kind);
    try { await tags(); } catch { notice(failure); }
    const keys = await oldScores(s => s.getAllKeys());
    if (!keys?.length) return;
    const marker = "records.scores.keys", source = stamp(JSON.stringify(keys));
    try { if (localStorage.getItem(marker) === source) return; } catch {}
    let complete = true;
    for (const key of keys) {
      if (typeof key !== "string" || !key) continue;
      try { await migrateScore(key, await score(key, {probe:true})); }
      catch { complete = false; notice(failure); }
    }
    if (complete) try { localStorage.setItem(marker, source); } catch {}
  }
  requestAnimationFrame(() => setTimeout(() => migrate().catch(() => notice(failure)), 0));
  return {read, save, getScore, putScore, deleteScore, tags, setTags, clearTags, legacyTag, failure,
    value, write, writeSoon, session, points, point, savePoint, removePoint, sendSourceOnExit};
})();

function getList(k) {
  return personalRecords.read(k);
}
function saveList(k, list, base) {
  return personalRecords.save(k, list, base);
}

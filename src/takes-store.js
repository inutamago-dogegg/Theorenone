// Keep encoding, downloading large scores and parsing the index off the audio UI.
if (typeof importScripts === "function") {
  self.onmessage = async ({data:[token, action, meta, text, target]}) => {
    try {
      const body = new Blob([text]);
      if (action === "restore") meta.length = body.size;
      const response = await fetch("/takes/"+action, {
        method:"POST", headers:{"X-Theorenone":"1"},
        body:new Blob([JSON.stringify(meta), "\n", body, target])
      });
      // Preserve a leading BOM in a score.
      const result = new TextDecoder("utf-8",{ignoreBOM:true}).decode(await response.arrayBuffer());
      if (!response.ok) throw Error(result);
      self.postMessage([token, action === "list" || action === "restore" ? JSON.parse(result) : result]);
    } catch (error) { self.postMessage([token, null, error.message]); }
  };
}

function takeTransport() {
  let worker, serial = 0;
  const pending = new Map();
  return (action, meta, text = "", target = "") => new Promise((resolve,reject) => {
    if (!worker) {
      worker = new Worker("/takes-store.js");
      worker.onmessage = ({data:[token, result, error]}) => {
        const task = pending.get(token);
        pending.delete(token);
        if (error) task.reject(Error(error));
        else task.resolve(result);
      };
      worker.onerror = () => {
        worker.terminate();
        worker = null;
        for (const task of pending.values()) task.reject(Error("前の形を開けませんでした"));
        pending.clear();
      };
    }
    worker.postMessage([++serial,action,meta,text,target]);
    pending.set(serial,{resolve,reject});
  });
}

function takeTitles(songs) {
  const titles = new Map();
  for (const [name,ref] of songs) {
    if (!name?.trim() || name.trim() === "Untitled") continue;
    const old = titles.get(name);
    if (!ref) titles.set(name,null);
    else if (!titles.has(name)) titles.set(name,ref);
    else if (old && (old.file !== ref.file || old.draftKey !== ref.draftKey)) titles.set(name,null);
  }
  return titles;
}

async function importTakePoints(send) {
  if (localStorage.takeMigration === "done") return;
  const db = await historyDB();
  try {
    const edits = fn => new Promise((resolve,reject) => {
      const tx = db.transaction("edits","readonly"), op = fn(tx.objectStore("edits"));
      tx.oncomplete = () => resolve(op.result);
      tx.onabort = () => reject(tx.error);
    });
    const named = fn => bookmarks("readonly",fn);
    let plan = JSON.parse(localStorage.takeMigration || "null");
    if (!plan) {
      const songs = (await songRequest("list",{}))
        .filter(f => /\.theo(pack)?$/i.test(f.name))
        .map(f => [f.name.replace(/\.[^.]+$/,""),f.missing ? null : {file:f.id}]);
      for (const d of songDrafts()) {
        if (d?.key) songs.push([d.name,d.file ? {file:d.file.id} : {draftKey:d.key}]);
      }
      songs.push([$("title").value,activeFile ? {file:activeFile.id} : {draftKey}]);
      plan = {titles:[...takeTitles(songs)], edits:await edits(s=>s.getAllKeys()),
        named:await named(s=>s.getAllKeys())};
      // Freeze both the owners and the cutoff before the first import.
      localStorage.takeMigration = JSON.stringify(plan);
    }
    const titles = new Map(plan.titles);
    for (const [kind,read] of [["edits",edits],["named",named]]) {
      for (const id of plan[kind]) {
        const item = await read(s=>s.get(id));
        const ref = titles.get(item?.title);
        if (!ref || item.backupOnly || typeof item?.text !== "string" || !Number.isSafeInteger(item.time)) continue;
        await send("import",{...ref,key:kind+":"+id,time:item.time,name:item.name},item.text);
      }
    }
    localStorage.takeMigration = "done";
  } finally { db.close(); }
}

function startTakeStore(send = takeTransport()) {
  let warned = false, tail = Promise.resolve(), timer, dirty = false, applied, session;
  const identity = () => activeFile ? {file:activeFile.id} : {draftKey};
  function warn() {
    if (warned) return;
    warned = true;
    const points = globalThis.document?.getElementById("legacyPoints");
    if (points) points.hidden = false;
    msg("前の形を残せませんでした。作業は続けられます");
  }
  function enqueue(work) {
    const result = tail.then(work);
    tail = result.catch(warn);
    return result;
  }
  async function retry(work) {
    for (let attempt = 1; ; attempt++) {
      try { return await work(); }
      catch (error) {
        if (error.message !== "Busy" || attempt >= 3) throw error;
        await new Promise(resolve => setTimeout(resolve,250));
      }
    }
  }
  function report(opened, result) {
    if (result !== "unreadable" || opened !== session || opened.notified) return;
    opened.notified = true;
    msg("読めない前の形がありますが、作業は続けられます");
  }
  // Theocore verifies older points in the background, after open returns.
  // Later writes report damage themselves, so stop asking after a minute.
  function watch(opened, ref, left = 12) {
    if (!left || opened !== session || opened.notified) return;
    setTimeout(async () => {
      if (opened !== session || opened.notified) return;
      try { report(opened, await send("warning",ref)); }
      catch { /* A failed poll says nothing about the last write. */ }
      watch(opened, ref, left-1);
    },5000);
  }
  function record(action, ref, score) {
    const opened = session;
    enqueue(async () => {
      const result = await retry(() => send(action,ref,score));
      report(opened, result);
      if (action === "open") watch(opened, ref);
    });
  }
  function capture(action, reason) {
    const ref = identity();
    if (action === "save") ref.reason = reason;
    record(action,ref,original ?? src);
  }
  function open() {
    session = {notified:false};
    clearInterval(timer);
    dirty = false;
    capture("open");
    timer = setInterval(() => {
      if (!dirty) return;
      dirty = false;
      capture("auto");
    },600000);
  }
  open();
  setTimeout(async () => {
    await tail;
    try { await navigator.locks.request("theorenone-takes",()=>importTakePoints((...args)=>retry(()=>send(...args)))); }
    catch { warn(); }
    try { await retry(()=>send("prune",{offset:-new Date().getTimezoneOffset()})); }
    catch { msg("前の形の整理を見送りました"); }
  },0);
  return {
    identity, open, capture,
    get failed() { return warned; },
    edit() { dirty = true; },
    saved(file, text) {
      if (file.takeWarning) warn();
      record("save",{file:file.id,reason:"Saved"},text);
    },
    async list() {
      const ref = identity();
      await tail;
      return send("list",ref);
    },
    read(id) { return send("read",{...identity(),id}); },
    name(id,name) { return send("name",{...identity(),id,name}); },
    async restore(id,before,target,partial=false) {
      const epoch = songIdentity, ref = identity(), base = diskVersion;
      await tail;
      if (rescueInPlace || epoch !== songIdentity || before !== src || original !== null ||
          base !== diskVersion || typeof target !== "string")
        throw Error("下書きを確認してから、もう一度お試しください");
      const version = Math.max(base,draftVersion)+1;
      let result;
      try { result = await send("restore",{...ref,id,partial,base,version},before,target); }
      catch (e) {
        if (e.message === "Busy") throw Error("前の形を記録中です。もう一度お試しください");
        throw e;
      }
      if (result.warning) warn();
      if (epoch !== songIdentity || before !== src || base !== diskVersion)
        throw Error("曲が変わりました。もう一度選んでください");
      diskVersion = draftVersion = result.version;
      try { mirrorDraft(target,null,result.version); } catch { msg("下書きの控えを更新できませんでした"); }
      applied = target;
      setTimeout(()=>{ applied = undefined; },0);
      return target;
    },
    committed(score,pending) {
      const match = applied === score && pending === null;
      applied = undefined;
      return match;
    }
  };
}

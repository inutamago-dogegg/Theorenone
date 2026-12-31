// The model may suggest mix parameters. Only this adapter creates a score edit.
const mixBounds = {
  gain: [0, 150],
  pan: [-100, 100],
  send: [0, 100],
  delay: [0, 100],
  drive: [0, 100],
  lowpass: [20, 22000],
};
function readMix(t) {
  return {
    gain: t.gain,
    pan: t.pan,
    send: t.fx?.send ?? 0,
    delay: t.fx?.delay ?? 0,
    drive: t.fx?.drive ?? 0,
    lowpass: t.fx?.lowpass ?? 22000,
  };
}
function directMix(prompt) {
  let values = {};
  for (let [field, pattern] of Object.entries({
    gain: /音量(?:を|は)?\s*(\d+)/,
    pan: /(?:定位|パン)(?:を|は)?\s*(-?\d+)/,
    send: /(?:残響|リバーブ)(?:を|は)?\s*(\d+)/,
    delay: /ディレイ(?:を|は)?\s*(\d+)/,
    drive: /ドライブ(?:を|は)?\s*(\d+)/,
    lowpass: /ローパス(?:を|は)?\s*(\d+)/,
  })) {
    let m = pattern.exec(prompt);
    if (m) values[field] = Number(m[1]);
  }
  return values;
}
async function localMix(prompt, current, port, modelName, choices) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !modelName)
    throw Error("ポートとモデル名を指定してください");
  let r = await fetch("http://127.0.0.1:" + port + "/v1/chat/completions", {
    method: "POST",
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(60000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: modelName,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            "Suggest only requested changes on this track. In addition to mixer values, an optional arrangement object may select keys follow, apply, voicing, instrument exclusively from choices, and transpose (-127..127), velocity (1..400), bar (1..10000) for the current placement. Use only existing material. Reply in JSON with values (integer fields) and explanation in Japanese. No audio or note data is available. If unclear, use empty values. When explicitly requested, include up to seven alternatives as an array of objects with name, values and optional arrangement. Allowed ranges: " +
            JSON.stringify(mixBounds),
        },
        { role: "user", content: JSON.stringify({ current, prompt, choices }) },
      ],
    }),
  }).catch(() => {
    throw Error("このパソコンのAIに接続できません。AIを起動し、ポートとモデル名を確認してください。");
  });
  if (!r.ok)
    throw Error("ローカルモデルの設定を確認してください　HTTP " + r.status);
  return JSON.parse((await r.json()).choices[0].message.content);
}
function mixProposal(t, values, reason) {
  let original = readMix(t),
    after = { ...original };
  for (let [k, v] of Object.entries(values)) {
    if (
      !Object.hasOwn(mixBounds, k) ||
      !Number.isInteger(v) ||
      v < mixBounds[k][0] ||
      v > mixBounds[k][1]
    )
      throw Error("許可範囲外の値です　" + k);
    after[k] = v;
  }
  let changes = [];
  function change(keys, row, line) {
    let edits = keys.filter((k) => after[k] !== original[k]);
    if (!edits.length) return;
    let before = row === undefined ? [] : [model.lines[row]],
      replacement;
    if (before.length) {
      let x = [...before];
      patch(x, 0, line);
      replacement = x[0];
    } else replacement = "  " + line;
    changes.push({
      purpose:
        reason +
        "　" +
        edits.map((k) => k + " " + original[k] + " → " + after[k]).join("、"),
      line: (row ?? t.end) + 1,
      before,
      after: [replacement],
    });
  }
  change(
    ["gain", "pan"],
    t.mix,
    ["mix", after.gain, after.pan, t.mute, t.solo].join(" "),
  );
  change(
    ["send", "drive", "delay", "lowpass"],
    t.fx?.row,
    [
      "fx",
      after.lowpass,
      after.drive,
      after.send,
      after.delay,
      Number(t.fx?.mono ?? false),
      Number(t.fx?.invert ?? false),
      ...(after.send && reverbSpace(t) ? [reverbSpace(t)] : t.fx?.space ? [t.fx.space] : []),
    ].join(" "),
  );
  return changes;
}
const assistantHistory = [];
let requestDraft = "";
// Voice typing was opened while an answer is on its way, so words may still arrive.
let requestVoice = false;
const excludedTracks = new Set(), chosenTracks = new Set();
const trackAliases = [
  ["melody","メロディ","メロディー","主旋律","旋律","メロ"],
  ["bass","ベース"], ["drums","drum","ドラム","ドラムス"],
  ["piano","ピアノ"], ["guitar","ギター"], ["vocal","vocals","ボーカル","ヴォーカル"],
  ["accompaniment","backing","伴奏"], ["strings","ストリングス"],
];
function requestedTracks(text, tracks, chosen = new Set()) {
  const names = new Map(), keep = new Set(), choices = new Set();
  const normalize = s => s.normalize("NFKC").toLowerCase();
  for (const t of tracks) {
    for (const label of [t.name,trackLabel(t)].filter(Boolean)) {
      const key = normalize(label).trim();
      if (!key) continue;
      const group = trackAliases.find(a => a.includes(key.replace(/[ _-]*\d+$/, "")));
      for (const word of [key,...(group ?? [])]) {
        if (!names.has(word)) names.set(word,new Set());
        names.get(word).add(t.name);
      }
    }
  }
  const words = [...names.keys()].sort((a,b)=>b.length-a.length)
    .map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"));
  if (!words.length) return {keep,choices};
  const token = new RegExp("(?<![a-z0-9_])(?:"+words.join("|")+")(?![a-z0-9_])","gu");
  for (const clause of normalize(text).split(/[。,.、!！?？\n]/)) {
    const matches = [...clause.matchAll(token)];
    let pending = [];
    for (const [i,m] of matches.entries()) {
      pending.push(m[0]);
      const tail = clause.slice(m.index+m[0].length,matches[i+1]?.index).trim();
      if (/^(?:と|や|も|・|&|及び)$/.test(tail)) continue;
      if (/^(?:(?:だけ|は|を|に|も|には|の|って)\s*)*(?:そのまま|変えない|変えず|残す|残して|触らない|触らず|変更しない|維持して|固定して)(?!で?は?な[いく]|じゃな|必要は?な|なくていい)/.test(tail)) {
        for (const word of pending) {
          const ids = names.get(word);
          const selected = [...ids].filter(id=>chosen.has(id));
          if (selected.length) selected.forEach(id=>keep.add(id));
          else for (const id of ids) (ids.size===1 ? keep : choices).add(id);
        }
      }
      pending = [];
    }
  }
  return {keep,choices};
}

function manualTracks(lock) {
  return lock?.manual ?? (lock?.name ? [lock.name] : []);
}
function setProtection(manual,keep) {
  protection = manual.length || keep.length ? {manual,keep} : null;
}
function updateExecute() {
  const codex = $("engine").selectedIndex && $("provider").value === "codex";
  const button = $("execute");
  button.disabled = !!(codex && (codexJob || (review?.codex &&
    review.options.length >= codexMaxIdeas && src === review.expected)));
  button.textContent = codex
    ? (codexJob ? (codexJob.stage === "held" ? "Codexに頼む" : "依頼中…") : "Codexに頼む")
    : automatic ? "すぐに適用" : "変更を確認";
}
function requestUsesAI(storage) {
  return storage.requestEngine !== "command" || !storage.requestEngineChosen;
}
async function attachSpeech(field) {
  if (!await speechInput.ready() || !field.isConnected) return;
  const mic = document.createElement("button");
  mic.id = "speakRequest";
  mic.title = "話して入力";
  mic.setAttribute("aria-label",mic.title);
  mic.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M9 22h6"/></svg>';
  field.after(mic);
  const note = document.createElement("div");
  field.parentElement.classList.add("speaks");
  note.id = "speechNotice";
  note.setAttribute("role","status");
  field.parentElement.after(note);
  async function begin() {
    note.replaceChildren();
    mic.disabled = true;
    // 開き終わる前に案が届いて欄を作り直しても、話した文が入る欄を保つ。
    requestVoice = !!codexJob;
    try {
      if (await speechInput.start(field)) return;
      requestVoice = false;
    } catch { requestVoice = false; } finally {
      mic.disabled = false;
    }
    note.textContent = speechInput.failure;
    note.scrollIntoView({block:"nearest"});
  }
  mic.onclick = () => {
    if (localStorage.speechAccepted) return begin();
    field.focus();
    field.setSelectionRange(field.value.length,field.value.length);
    const yes = document.createElement("button"), no = document.createElement("button");
    yes.textContent = "話す";
    no.textContent = "やめる";
    yes.onclick = () => {
      try { localStorage.speechAccepted = "1"; } catch {}
      begin();
    };
    no.onclick = () => { note.replaceChildren(); field.focus(); };
    note.replaceChildren(speechInput.disclosure,yes,no);
    note.scrollIntoView({block:"nearest"});
  };
}
function assistantUI() {
  watchCodexPanel();
  const box = document.createElement("div");
  box.innerHTML =
    '<small id="codexInfo" title="依頼文、変えてよい範囲と残すもの、曲の譜面と小節の名前。長い曲は選択箇所を中心に抜粋">送る物　依頼文・譜面・小節の名前</small><div id="requestTrack" role="group"></div><div class="requestLine"><textarea rows="1" id="prompt" aria-label="編集内容" style="resize:none;min-width:0;flex:1;max-height:35vh" title="'+shortcutLabel("Ctrl+Enterで変更案を作る")+'"></textarea><button class="hot" id="execute"></button><button id="suggest">聴いてから決める</button></div><details class="examples"><summary>入力例</summary><button></button> <button></button> <button></button></details><p id="answer" role="status"></p><div id="codexState"></div>';
  // 普段は変えない物。頼む欄と並べず、開いた時だけ見せる。
  const more = document.createElement("details");
  more.id = "aiMore";
  more.innerHTML =
    '<summary>詳しい設定</summary><p><select aria-label="頼み方" id="engine"><option>数値や名前で変える</option><option>文章でAIに頼む</option></select> <span id="modelSettings" hidden><select id="provider" aria-label="頼む先"><option value="codex">Codex</option><option value="local">このパソコンで動くAI</option></select></span></p><p id="localSettings"><label style="white-space:nowrap">モデル名 <input id="modelName"></label> <label style="white-space:nowrap">ポート <input type="number" id="port" value="1234"></label></p>';
  $("aiContent").append(more);
  more.append($("aiOptions"),$("scopeOptions"),$("handoff"),$("external"));
  const follow = review?.codex && localStorage.assistantProvider !== "local";
  box.hidden = !!review && !follow;
  box.classList.toggle("asking",!follow);
  $("changes").before(box);
  const selection = document.createElement("small");
  selection.syncTarget = () => {
    // Show one range, not "the whole song" beside "these bars only".
    const row = $("requestTrack"), limit = $("editScope");
    const range = repeatSelection.range();
    const codex = $("engine")?.selectedIndex && $("provider").value === "codex";
    $("prompt").placeholder = follow ? "もう少し静かに" : !$("engine")?.selectedIndex ? "音量を70、残響を20" :
      !model.plan.notes.length ? drumTrack(tr) ? "軽めの8ビートを4小節" : "夜っぽいコードを4小節、ピアノで" :
      !model.plan.notes.some(n=>n.track===ti) ? (drumTrack(tr) ? "このコードに合うドラム" :
        /ベース|bass/i.test(trackLabel(tr)) ? "このコードで動くベース" : "このコードに合う、口ずさめる旋律") :
      drumTrack(tr) ? "ハットを細かく、サビ前にフィルを入れて" :
      /ベース|bass/i.test(trackLabel(tr)) ? "サビ前で跳ねる感じのベース、キックに寄せて" : "サビの頭をもっと盛り上げて";
    if (codex && !follow) limit?.after(selection);
    else row.before(selection);
    if (limit) limit.hidden = !!(codex && range && !editScope);
    selection.classList.toggle("bars",!!(codex && range));
    limit?.querySelector("optgroup")?.remove();
    if (limit && codex) limit.options[0].after(barChoices());
    // Mixer values and the local model still act on the open part, not on the chosen bars.
    if (!codex) {
      const span = editScope?.range ?? [p.start,p.stop];
      selection.textContent = "今のパート　"+trackLabel(tr)+"　"+Math.floor(model.grid.number(span[0]))+"〜"+
        (Math.ceil(model.grid.number(span[1]))-1)+"小節";
      return;
    }
    if (!range) return selection.replaceChildren();
    const [first,end] = range;
    const bars = barSpan(first,end);
    const section = model.arrangement.barNames?.find(n => n.first === first && n.last === end) ??
      model.arrangement.sections.find(s => s.begin === model.grid.at(first) && s.stop === model.grid.at(end));
    const clear = document.createElement("button");
    clear.textContent = "×";
    clear.setAttribute("aria-label","小節の選択を外す");
    clear.onclick = e => { e.stopPropagation(); repeatSelection.clear(); };
    const where = section ? section.name+"("+bars+")" : bars;
    // 一つのパートに絞った小節では、ほかのパートは変わらない。
    selection.replaceChildren((range.part!=null ? trackLabel(model.tracks[range.part])+"の" : "")+where+"だけ ",clear);
  };
  $("requestTrack").innerHTML = '<span>範囲</span><div id="scopeCell"></div><span>残すもの</span><strong></strong>';
  // 小節番号を引いて選べることを知らなくても、頼む小節をここから選べる。
  function barChoices() {
    const group = document.createElement("optgroup"), grid = model.grid;
    group.label = "小節";
    const named = [...(model.arrangement.barNames ?? []).map(n => [n.name,n.first,n.last]),
      ...model.arrangement.sections.map(s => [s.name,Math.floor(grid.number(s.begin)),Math.ceil(grid.number(s.stop))])];
    const open = ["開いている所",Math.floor(grid.number(p.start)),Math.ceil(grid.number(p.stop))];
    const seen = new Set();
    for (const [name,first,end] of [...named,open]) {
      if (seen.has(first+"-"+end)) continue;
      seen.add(first+"-"+end);
      const option = new Option(name+"　"+barSpan(first,end),"bars"+first+"-"+end);
      option.bars = [first,end];
      group.append(option);
    }
    return group;
  }
  selection.id = "requestSelection";
  $("aiOptions").insertAdjacentHTML(
    "beforeend",
    ' <button id="explain">曲を変えずに答えだけ聞く</button>',
  );
  const kept = review ? [] : keptIdeas.list();
  if (assistantHistory.length || kept.length) {
    const log = document.createElement("details");
    log.id = "askLog";
    log.innerHTML = "<summary>この曲の依頼履歴</summary>";
    // 頼んだ言葉と案の名前だけを見せる。説明は、案を開いた札で読める。
    const line = (prompt,names) => {
      const entry = document.createElement("div"), text = document.createElement("span"), name = document.createElement("strong");
      entry.className = "historyEntry";
      name.textContent = names;
      text.append(prompt,name);
      entry.append(text);
      log.append(entry);
      return entry;
    };
    for (const row of kept) {
      const open = document.createElement("button");
      open.textContent = "案を開く";
      open.onclick = () => keptIdeas.open(row.id);
      line(row.prompt,row.ideas.map(o=>o.name).join(" / ")).append(open);
    }
    for (const text of assistantHistory) {
      const [prompt,names] = readAsk(text);
      if (!kept.some(row=>row.prompt === prompt && row.ideas.some(o=>names.split(" / ").includes(o.name)))) line(prompt,names);
    }
    more.before(log);
  }
  const field = $("prompt");
  if (!box.hidden) attachSpeech(field);
  if (follow) {
    for (const el of [...box.querySelectorAll("#requestTrack,.examples"),$("engine")]) el.style.display = "none";
    const label = document.createElement("label");
    label.htmlFor = "prompt";
    label.textContent = src !== review.expected ? "手で直した案の続きを頼む" :
      review.options.length >= codexMaxIdeas ? "案は"+codexMaxIdeas+"つまでです。採用するか元に戻すと、また頼めます。" :
      "選んだ案をもう少し変える";
    field.parentElement.before(label);
  }
  function showProtection() {
    if (review) return;
    const manual = manualTracks(protection);
    const {keep,choices} = requestedTracks(requestDraft,model.tracks,chosenTracks);
    for (const name of excludedTracks) keep.delete(name);
    setProtection(manual,[...keep]);
    const row = $("requestTrack").lastElementChild;
    row.replaceChildren();
    function add(name,choose) {
      const button = document.createElement("button");
      button.textContent = trackLabelFor(name) + (choose ? " ＋" : keep.has(name) ? " ×" : " の音符と時間 ×");
      button.title = trackLabelFor(name) + (choose ? "を残す" : "の固定を解除");
      button.onclick = e => {
        e.stopPropagation();
        if (choose) {
          chosenTracks.add(name);
          excludedTracks.delete(name);
        } else {
          chosenTracks.delete(name);
          excludedTracks.add(name);
        }
        setProtection(manual.filter(n=>choose || n!==name),[]);
        controlPanel();
      };
      row.append(button);
    }
    for (const name of new Set([...manual,...keep])) add(name,false);
    if (choices.size) {
      row.append("どのトラックか選んでください");
      for (const name of choices) add(name,true);
    }
    row.hidden = row.previousElementSibling.hidden = !row.childNodes.length;
  }
  field.value = requestDraft;
  field.oninput = () => {
    if (field.value !== requestDraft) {
      excludedTracks.clear();
      chosenTracks.clear();
    }
    requestDraft = field.value;
    clearTimeout(askTimer);
    askTimer = setTimeout(keepAsk,300);
    showProtection();
    field.style.height = "auto";
    if (field.value) field.style.height = field.scrollHeight + 2 + "px";
  };
  field.oninput();
  field.onkeydown = (e) => {
    if (e.key === "Enter" && primaryModifier(e) && !e.isComposing) {
      e.preventDefault();
      $("execute").click();
    }
  };
  for (const example of box.querySelectorAll(".examples button"))
    example.onclick = () => {
      if (field.value) return field.focus();
      field.value = example.textContent;
      field.oninput();
      field.focus();
      field.select();
    };
  const engine = $("engine");
  const provider = $("provider");
  provider.value = localStorage.assistantProvider === "local" ? "local" : "codex";
  const syncInfo = () => box.classList.toggle("codexVisible",
    !($("codexInfo").hidden = $("modelSettings").hidden || provider.value === "local"));
  provider.onchange = () => {
    $("localSettings").hidden = provider.value !== "local" || $("modelSettings").hidden;
    syncInfo();
    localStorage.assistantProvider = provider.value;
    selection.syncTarget();
    updateExecute();
  };
  provider.onchange();
  codexStatus();
  engine.selectedIndex = follow || requestUsesAI(localStorage) ? 1 : 0;
  function syncEngine() {
    const ai = !!engine.selectedIndex;
    $("modelSettings").hidden = follow || !ai;
    $("localSettings").hidden = $("modelSettings").hidden || provider.value !== "local";
    box.classList.toggle("inWords",ai);
    syncInfo();
    selection.syncTarget();
    updateExecute();
    const examples = ai ? ["サビ前で跳ねる感じのベース","この4小節にドラム","ここのコードをもっと切なく"] :
      ["音量を65","移調 +2","音色 Pad"];
    box.querySelectorAll(".examples button").forEach((button,i) => button.textContent = examples[i]);
    field.rows = ai ? 3 : 1;
    field.oninput();
  }
  engine.onchange = () => {
    try {
      localStorage.requestEngine = engine.selectedIndex ? "ai" : "command";
      localStorage.requestEngineChosen = "1";
    } catch {}
    syncEngine();
  };
  syncEngine();
  for (const key of ["modelName","port"]) {
    const input = $(key);
    input.value = localStorage["assistant."+key] ?? input.value;
    input.oninput = () => { localStorage["assistant."+key] = input.value; };
  }
  $("answer").textContent = lastExplanation;
  for (let action of ["explain", "suggest", "execute"])
    click(action, async () => {
      const base = revision,
        t = tr,
        mode = automatic,
        epoch = approvalEpoch,
        d = $("aiContent"),
        button = $(action);
      try {
        if (original !== null && !(follow && action === "execute" && engine.selectedIndex && provider.value === "codex"))
          throw Error("比較中の案を先に採用または破棄してください");
        let prompt = $("prompt").value.trim();
        if (!prompt) throw Error("依頼を入力してください");
        if (engine.selectedIndex && provider.value === "codex")
          return await askCodex(prompt, action);
        button.disabled = true;
        const lock = protection, current = readMix(t),
          target = p,
          local = !!$("engine").selectedIndex;
        let response = $("engine").selectedIndex
          ? await localMix(
              prompt,
              current,
              +$("port").value,
              $("modelName").value,
              arrangementChoices(),
            )
          : {
              values: directMix(prompt),
              explanation: "",
            };
        if (
          base !== revision || JSON.stringify(lock) !== JSON.stringify(protection) ||
          tr !== t ||
          p !== target ||
          local !== !!$("engine").selectedIndex ||
          (local && provider.value !== "local") ||
          !button.isConnected ||
          !d.isConnected ||
          original !== null
        )
          throw Error("対象が変わりました。再実行してください");
        function buildChanges(response) {
          let changes = mixProposal(t, response.values ?? {}, prompt);
          const arrangement = local
            ? (response.arrangement ?? {})
            : namedParts(prompt);
          changes.push(...partChanges(t, p, arrangement));
          if (!local) changes.push(...directArrangement(t, p, prompt));
          return changes;
        }
        const changes = buildChanges(response);
        const alternatives =
          local && Array.isArray(response.alternatives)
            ? response.alternatives
                .slice(0, 7)
                .map((opt) => ({ name: opt.name, summary: opt.summary || opt.explanation, changes: buildChanges(opt) }))
            : [];
        if (!changes.length && /伴奏/.test(prompt) && !local)
          throw Error(
            "使用する進行名、パターン名、またはボイシングを指定してください",
          );
        lastExplanation =
          String(response.explanation ?? "") +
          " " +
          changes.map((c) => c.purpose).join(" / ");
        $("answer").textContent = lastExplanation;
        if (!changes.length) {
          notice("変更はありません");
          return;
        }
        if (action === "explain" || /説明だけ|説明のみ|変更しない/.test(prompt))
          return;
        const preview =
          action === "suggest" ||
          epoch !== approvalEpoch ||
          !mode ||
          !automatic ||
          /比較|試聴/.test(prompt);
        operate({ method: "propose", changes, base, preview, alternatives,
          prompt, name: response.name, summary: response.summary || response.explanation });
        addAsk(prompt + "\n" + (response.name || trackLabel(t)));
        setAsk("");
        lastExplanation = "";
        controlPanel();
      } catch (e) {
        if ($("answer")) $("answer").textContent = e.message;
        notice(e.message);
      } finally {
        button.disabled = false;
      }
    });
}
let lastExplanation = "";
function protect(base, result, lock = protection) {
  if (!lock) return;
  const modelA = parse(base),
    modelB = parse(result);
  for (const name of new Set([...manualTracks(lock),...(lock.keep ?? [])]))
    checkTrack(modelA, modelB, name, lock.keep?.includes(name));
}
function checkTrack(modelA, modelB, name, whole) {
  const trackOf = (m) => m.tracks.find((t) => t.name === name);
  if (!trackOf(modelA) || !trackOf(modelB)) throw Error("保護対象がありません");
  const shape = (m) => {
    const track = trackOf(m);
    const notes = track.places.map((p) => [
      p.start,
      p.stop,
      p.scale,
      p.transpose,
      p.reverse,
      p.invert,
      p.velocity,
      p.quantize,
      p.tight,p.bounce,p.division,p.scatter,p.roll,p.borrow,p.feelMap,
      p.clip.notes.map((n) => [
        n.start,
        n.pitch,
        n.len,
        n.vel,
        n.offsetMs ?? 0,
        n.cents ?? 0,n.played ?? 0,
      ]),
    ]);
    return JSON.stringify([
      whole ? m.lines.slice(track.row,track.end+1) : null,
      notes,
      track.harmony ?? [],
      track.octave,
      track.apply ? m.patterns.find((x) => x.name === track.apply) : null,
      m.plan.meters,
      m.plan.bpm,
      m.plan.denominator,
      m.plan.beats,
      m.plan.tempos.map((t) => [t.tick, t.us]),
    ]);
  };
  if (shape(modelA) !== shape(modelB))
    throw Error(name + (whole ? " は保護されているため変更できません" : " の固定音符・時間に波及するため反映できません"));
}
let protection = null;

function directArrangement(track, place, prompt) {
  const changes = [];
  function line(row, text, purpose) {
    if (row == null) {
      changes.push({
        line: track.end + 1,
        before: [],
        after: ["  " + text],
        purpose,
      });
      return;
    }
    const before = model.lines.slice(
        row,
        row === place.row && place.blockEnd != null
          ? place.blockEnd + 1
          : row + 1,
      ),
      after = before.slice();
    patch(after, 0, text);
    if (before[0] !== after[0])
      changes.push({ line: row + 1, before, after, purpose });
  }
  const aliases = new Map(voices.map(name => [name.toLowerCase(), name]));
  for (const {label, name} of recordedVoices) aliases.set(label.toLowerCase(), name);
  aliases.set("ベース", "Finger Bass");
  aliases.set("ドラム", "Drum Kit");
  aliases.set("grand piano", "Keys");
  const voice = new RegExp(
    "音色(?:を|は)?\\s*(" + [...aliases.keys()].sort((a,b) => b.length-a.length).join("|") + ")",
    "i",
  ).exec(prompt);
  if (voice) {
    if (track.vst || track.zones?.length)
      throw Error("外部音源・サンプラーの設定を先に確認してください");
    const name = aliases.get(voice[1].toLowerCase());
    line(track.instrument, 'instrument "' + name + '"', "内蔵音色　" + voiceLabel(voices.indexOf(name)));
  }
  const pitch = /移調(?:を|は)?\s*([+-]?\d+)/.exec(prompt);
  const velocity = /強さ(?:を|は)?\s*(\d+)%?/.exec(prompt);
  const bar = /開始小節(?:を|は)?\s*(\d+)/.exec(prompt);
  if (pitch || velocity || bar) {
    if (place.section || place.implicit)
      throw Error("小節を指定した配置を選択してください");
    const next = { ...place };
    if (pitch) next.transpose = Number(pitch[1]);
    if (velocity) next.velocity = Number(velocity[1]);
    line(
      place.row,
      placeText(next, bar ? Number(bar[1]) : place.bar),
      "配置 " + trackLabel(track) + " / " + place.name + "　" + prompt,
    );
  }
  return changes;
}

function arrangementChoices() {
  return {
    follow: model.progressions.map((g) => g.name),
    apply: model.patterns.map((x) => x.name),
    voicing: ["root", "close", "open", "inversion", "drop2", "drop3"],
    instrument: voices,
  };
}
function namedParts(prompt) {
  const out = {};
  for (const [k, label] of Object.entries({
    follow: "進行",
    apply: "パターン",
    voicing: "ボイシング",
  })) {
    const m = new RegExp(label + "(?:を|は)?\\s*([A-Za-z0-9_]+)").exec(prompt);
    if (m) out[k] = m[1];
  }
  return out;
}
function partChanges(track, place, values) {
  if (!values || Array.isArray(values) || typeof values !== "object")
    throw Error("編曲案の形式を確認してください");
  const choices = arrangementChoices(),
    changes = [],
    next = { ...place };
  let move = false;
  function change(row, text, purpose) {
    const before =
      row == null
        ? []
        : model.lines.slice(
            row,
            row === place.row && place.blockEnd != null
              ? place.blockEnd + 1
              : row + 1,
          );
    const after = before.slice();
    if (!after.length) after.push("  " + text);
    else patch(after, 0, text);
    if (before[0] !== after[0])
      changes.push({
        line: (row ?? track.end) + 1,
        before,
        after,
        purpose,
        group: "arrangement",
      });
  }
  for (const [key, value] of Object.entries(values)) {
    if (Object.hasOwn(choices, key)) {
      if (!choices[key].includes(value))
        throw Error("候補にない指定です　" + key + " " + value);
      if (key === "instrument") {
        if (track.vst || track.zones?.length)
          throw Error("外部音源の設定を確認してください");
        change(track.instrument, 'instrument "' + value + '"', "音色 " + voiceLabel(voices.indexOf(value)));
      } else change(track[key + "Row"], key + " " + value, key + " " + value);
    } else {
      const bounds = {
        transpose: [-127, 127],
        velocity: [1, 400],
        bar: [1, 10000],
      };
      if (
        !Object.hasOwn(bounds, key) ||
        !Number.isInteger(value) ||
        value < bounds[key][0] ||
        value > bounds[key][1]
      )
        throw Error("編曲の許可範囲外です　" + key);
      if (place.section || place.implicit)
        throw Error("小節指定の配置を選んでください");
      next[key] = value;
      move = true;
    }
  }
  if (move)
    change(
      place.row,
      placeText(next, next.bar),
      "配置 " + trackLabel(track) + " / " + place.name,
    );
  return changes;
}

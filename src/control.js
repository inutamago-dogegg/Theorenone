let approvalEpoch = 0;
let revision = crypto.randomUUID(),
  token = null,
  automatic = false,
  review = null,
  connected = false;
const methods = [
  "inspect",
  "export",
  "export_status",
  "freeze",
  "unfreeze",
  "freeze_status",
  "export_cancel",
  "validate",
  "propose",
  "compare",
  "transport",
  "undo",
  "redo",
];
function applyScoreLines(base, changes, origins) {
  if (!Array.isArray(changes) || !changes.length || changes.length > 500)
    throw Error("変更を1〜500件指定してください");
  let lines = base.split("\n"),
    limit = lines.length + 1;
  for (let change of [...changes].sort((a, b) => b.line - a.line)) {
    let { line, before, after } = change;
    if (
      !Number.isInteger(line) ||
      line < 1 ||
      !Array.isArray(before) ||
      !Array.isArray(after) ||
      ![...before, ...after].every(
        (x) => typeof x === "string" && !/[\r\n]/.test(x),
      ) ||
      line + before.length > limit ||
      line > limit ||
      before.some((s, i) => s !== lines[line - 1 + i])
    )
      throw Error("対象行が重複するか、変更前の内容が一致しません");
    lines.splice(line - 1, before.length, ...after);
    if (origins && before.length !== after.length)
      origins.splice(line - 1, before.length, ...after.map(() => null));
    limit = line;
  }
  let result = lines.join("\n");
  if (result.length > 8000000) throw Error("変更が大きすぎます");
  return result;
}
function compileChanges(base, changes, scope = editScope, lock = protection) {
  const result = applyScoreLines(base, changes);
  let parsed = parse(result);
  enforceScope(parse(base), parsed, scope);
  protect(base, result, lock);
  return { result, count: parsed.plan.notes.length, parsed };
}
function commitControl(ticket, score, pending, result) {
  if (globalThis.theoTakes?.closing || rescueInPlace || showA)
    throw Error("下書きを確認してください");
  const version = Math.max(draftVersion, diskVersion) + 1;
  const draft = { base: diskVersion, version, score, pending };
  const reply = diskDraft(JSON.stringify({ token, id:ticket, draft, result }), "/control/commit");
  if (reply === "conflict") throw Error("別の画面で下書きが変わりました。内容を確認してから反映してください");
  if (reply) return JSON.parse(reply);
  draftVersion = diskVersion = version;
  try { mirrorDraft(score, pending, version); } catch { /* Disk is authoritative. */ }
  return null;
}
function operate(data, ticket = null) {
  const { method, base } = data;
  if (method === "inspect")
    return {
      methods,
      revision,
      approval: !automatic,
      scope: editScope,
      comparing: original !== null,
      playback: playbackInfo(),
      source: original ?? src,
      position: Math.floor(tick),
      selection: { track: tr.name, clip: c.name },
      notes: model.plan.notes.length,
    };
  if (method === "freeze_status")
    return freezeJob ? { ...freezeJob } : { state: "idle" };
  if (method === "export_status") return lastBounce ?? { state: "idle" };
  if (base !== revision)
    throw Error("基準版が変わりました。inspect を再実行してください");
  if (method === "export_cancel") {
    if (lastBounce?.state === "running" && lastBounce.id === data.id)
      lastBounce.cancelled = true;
    return { cancelled: !!lastBounce?.cancelled };
  }
  if (method === "export") {
    if (original !== null) throw Error("比較を終了してから書き出してください");
    return exportAudio(model, data);
  }
  if (method === "compare") {
    if (!review || !["A", "B"].includes(data.side))
      throw Error("比較対象がありません");
    compare(data.side === "A");
    return { side: data.side };
  }
  if (method === "transport") {
    if (data.tick != null && Number.isInteger(data.tick)) seek(data.tick);
    if (data.play === false) stop();
    if (data.play === true && ctx?.state === "running") start();
    return { playing, tick };
  }
  if (original !== null || document.querySelector("dialog[open]:not(.docked)"))
    throw Error("編集または比較中です");
  if (method === "freeze" || method === "unfreeze") return changeFreeze(data, ticket);
  if (method === "undo" || method === "redo") {
    if (!automatic)
      throw Error("承認ありでは画面の履歴ボタンを使用してください");
    const candidate = (method === "undo" ? past : future).at(-1);
    if (candidate) {
      protect(src, candidate);
      enforceScope(model, parse(candidate));
    }
    if (ticket) {
      const result = {revision: candidate && candidate !== src ? crypto.randomUUID() : revision};
      const prior = commitControl(ticket, candidate ?? src, null, result);
      if (prior) return prior;
      if (candidate) {
        const undo = method === "undo";
        (undo ? future : past).push(src);
        (undo ? past : future).pop();
        update(candidate, false, lastDrumEdit?.after === (undo ? src : candidate) &&
          lastDrumEdit.before === (undo ? candidate : src), result);
      }
      return result;
    }
    $(method).click();
    return { revision };
  }
  if (!["propose", "validate"].includes(method))
    throw Error("許可されていない操作です");
  const changes = clipProposal(src,data.changes);
  const next = compileChanges(src, changes);
  const others = data.alternatives ?? [];
  if (!Array.isArray(others) || others.length > 7)
    throw Error("追加候補は7件までです");
  const options = others.length || data.namedProposal === true
    ? [
        { name: String(data.name ?? "案 1"), summary: data.summary, changes },
        ...others.map((v, i) => {
          const changes = clipProposal(src,v.changes);
          compileChanges(src, changes);
          return {
            name: String(v.name ?? "案 " + (i + 2)).slice(0, 100),
            summary: v.summary,
            changes,
          };
        }),
      ]
    : null;
  if (method === "validate") return { valid: true, notes: next.count };
  const proposal = options || !automatic || data.preview === true ? {
      options,
      prompt: data.prompt,
      target: { track: tr.name, clip: p.name, bar: p.bar },
      choice: 0,
      changes,
      scope: editScope,
      protection,
      active: changes.map(() => true),
      expected: next.result,
    } : null;
  return applyControlProposal(next, proposal, ticket);
}
function applyControlProposal(next, proposal, ticket) {
  let committed = null;
  if (ticket) {
    const result = { pending: !!proposal,
      revision: proposal || next.result === src ? revision : crypto.randomUUID() };
    const pending = proposal && JSON.stringify({base:src, candidate:next.result, review:proposal});
    const prior = commitControl(ticket, proposal ? src : next.result, pending, result);
    if (prior) return prior;
    committed = {parsed:next.parsed, revision:result.revision};
  }
  if (proposal) {
    $("compare").click();
    review = proposal;
    update(next.result, true, false, committed);
    showProposed();
    msg("変更案が届きました");
    return { pending: true, revision };
  }
  lastAutomatic = { before: src, after: next.result };
  globalThis.theoTakes?.capture("save", "BeforeAi");
  if (!update(next.result, true, false, committed)) throw Error("反映できません");
  msg("外部編集を反映しました。Undo で取り消せます");
  return { revision, pending: false };
}
function controlTarget() {
  return JSON.stringify([ti, pi, tr.name, trackLabel(tr), p.name, p.bar, !!review, showA,
    review && src !== review.expected, selected, [...noteGroup]]);
}
let heldCaret = null;
function controlPanel(selectionOnly = false) {
  const host = $("aiContent");
  // Keep the request and settings mounted when only the placement changes.
  // A pending request must still lose its old button when its target changes.
  const simple = !review && original === null && !p.overrides && !c.generated &&
    selected === -1 && !noteGroup.size;
  if (selectionOnly === true && simple && host.simpleSong === model &&
      !["execute","suggest","explain"].some(id => $(id).disabled)) {
    host.dataset.target = controlTarget();
    host.syncTarget();
    return;
  }
  host.simpleSong = simple ? model : null;
  if (!!review !== !!host.querySelector(".proposalHeader")) $("aiRail").scrollTop = 0;
  host.dataset.target = controlTarget();
  const settings = ["port","modelName","operation"].map(id => [id, $(id)?.value]);
  const opened = [...host.querySelectorAll("details[open][id]")].map(e => e.id);
  const writing = document.activeElement?.id === "prompt" && document.activeElement;
  // The box is hidden for a moment while ideas open. Give the caret back once it returns.
  const caret = writing ? [writing.selectionStart,writing.selectionEnd] :
    document.activeElement === document.body ? heldCaret : null;
  heldCaret = null;
  host.innerHTML =
    `
<div id="changes"></div><div id="aiOptions"><button id="mode"></button> </div><details id="scopeOptions"><summary>小節や要素を絞る、パートを残す</summary></details><details id="handoff"><summary>曲の概要をコピー</summary><select id="shareLevel" aria-label="共有範囲"><option value="song">曲の概要</option><option value="track">選択トラックの設定</option><option value="clip">選択クリップの概要</option></select><button id="copyContext">コピー</button><textarea id="contextPreview" aria-label="共有するテキスト" readonly style="display:block;width:100%;height:100px"></textarea></details><details id="external"><summary>ほかのAIからこの曲を編集</summary><button id="bridge"></button> <code id="token"></code><p>渡す物　曲のテキスト全部</p><details><summary>命令を直接送る</summary><textarea id="operation" style="height:150px"></textarea><button id="submitOp">実行</button><pre style="white-space:pre-wrap" id="result"></pre></details></details>`;
  const level = $("shareLevel"),
    preview = $("contextPreview"),
    copy = $("copyContext");
  function context() {
    const side = original === null ? "" : showA ? " (A)" : " (B)";
    const title = "Theorenone" + side + " · " + model.displayBpm + " BPM";
    if (level.value === "clip")
      return (
        title +
        "\nトラック " +
        (ti + 1) +
        " · 配置 " +
        (pi + 1) +
        " · " +
        p.clip.notes.length +
        " 音"
      );
    if (level.value === "track")
      return (
        title +
        "\nトラック " +
        (ti + 1) +
        " · 音量 " +
        tr.gain +
        "% · パン " +
        tr.pan +
        " · " +
        (tr.vst
          ? tr.vst.plugin.startsWith("sf2:")
            ? "SoundFont 2"
            : "VST3"
          : "内蔵音源")
      );
    return (
      title +
      "\n" +
      model.tracks.length +
      " トラック · " +
      model.plan.notes.length +
      " 音"
    );
  }
  function refresh() {
    preview.value = context();
    copy.textContent = "コピー";
  }
  level.onchange = refresh;
  $("handoff").ontoggle = refresh;
  copy.onclick = async () => {
    if (context() !== preview.value) {
      refresh();
      copy.textContent = "最新の内容をコピー";
      return;
    }
    try {
      await navigator.clipboard.writeText(preview.value);
      copy.textContent = "コピー済み";
    } catch {
      preview.select();
      copy.textContent = shortcutLabel("Ctrl+C でコピー");
    }
  };
  assistantUI();
  for (const [id,value] of settings) if (value != null) $(id).value = value;
  for (const id of opened) if ($(id)) $(id).open = true;
  // The next request may be half spoken or typed when an answer rebuilds this panel.
  if (caret && (requestDraft || requestVoice)) {
    if ($("prompt").closest("[hidden]")) heldCaret = caret;
    else {
      $("prompt").focus({preventScroll:true});
      $("prompt").setSelectionRange(...caret);
    }
  }
  scopePanel();
  if (opened.includes("partialUse") && $("partialUse")) $("partialUse").open = true;
  proposalSummary();
  if (review?.target) {
    const target = review.target;
    const back = document.createElement("button");
    back.id = "proposalTarget";
    back.textContent = "依頼先へ　" + trackLabelFor(target.track) + " / " + target.clip + "　" + target.bar + "小節";
    back.onclick = () => {
      const i = model.tracks.findIndex(t => t.name === target.track);
      const j = model.tracks[i]?.places.findIndex(q => q.name === target.clip && q.bar === target.bar);
      if (i < 0 || j < 0) return notice("元の配置が見つかりません");
      select(i,j);
    };
    $("changes").before(back);
  }
  let lock = document.createElement("button");
  const syncLock = () => {
    lock.textContent = manualTracks(protection).includes(tr.name)
      ? trackLabel(tr) + " の固定を解除"
      : "このトラックの音符・時間を固定";
  };
  syncLock();
  host.syncTarget = () => {
    $("requestSelection").syncTarget();
    $("editScope").syncTarget();
    syncLock();
    level.value = "song";
    refresh();
    $("result").textContent = "";
  };
  lock.disabled = original !== null;
  lock.onclick = () => {
    const manual = manualTracks(protection);
    setProtection(manual.includes(tr.name) ? manual.filter(n=>n!==tr.name) : [...manual,tr.name],
      protection?.keep ?? []);
    controlPanel();
  };
  $("scopeOptions").append(lock);
  if (token) $("aiMore").open = $("external").open = true;
  function showMode() {
    $("mode").textContent = automatic ? "聴かずにすぐ曲へ入れる　オン" : "聴かずにすぐ曲へ入れる　オフ";
    $("mode").setAttribute("aria-pressed", String(automatic));
    updateExecute();
    $("suggest").hidden = !automatic || !!review?.codex;
    $("explain").hidden = !!review?.codex;
  }
  showMode();
  click("mode", () => {
    automatic = !automatic;
    approvalEpoch++;
    controlLabel();
    showMode();
  });
  $("bridge").title = token ? "接続キーを無効にします" : "接続キーを発行し、接続先から曲のテキスト全体を読めるようにします";
  $("bridge").textContent = token ? "切断" : "つなぐ";
  $("token").textContent = token ?? "";
  click("bridge", () => {
    if (token) disconnectControl();
    else {
      const key = crypto.randomUUID();
      try {
        diskDraft(JSON.stringify({token:key}), "/control/connect");
        token = key;
      } catch (e) { msg(e.message); return; }
    }
    if (token && !connected) poll();
    controlPanel();
  });
  $("operation").value ||= JSON.stringify(
    { method: "inspect", base: revision },
    null,
    2,
  );
  click("submitOp", () => {
    try {
      let data = JSON.parse($("operation").value);
      let output = operate(data);
      if (data.method === "inspect" || data.method === "validate") {
        controlPanel();
        $("result").closest("details").open = true;
        $("result").textContent = JSON.stringify(output, null, 2);
      }
    } catch (e) {
      if (!$("studio").open) controlPanel();
      notice(e.message);
    }
  });
  const description = optionSummary(review?.options?.[review.choice]);
  if (review)
    review.changes.forEach((change, i) => {
      let item = document.createElement("details"),
        summary = document.createElement("summary"),
        input = document.createElement("input"),
        pre = document.createElement("pre");
      input.type = "checkbox";
      input.checked = review.active[i];
      item.classList.toggle("uncheckedChange", !input.checked);
      input.disabled = src !== review.expected;
      input.onchange = () => {
        try {
          if (src !== review.expected) throw Error("手動編集後は項目を切り替えられません");
          let active = review.active.slice();
          active[i] = input.checked;
          if (change.group)
            review.changes.forEach((other, j) => {
              if (other.group === change.group) active[j] = input.checked;
            });
          let list = review.changes.filter((_, j) => active[j]);
          let next = list.length
            ? compileChanges(original, list).result
            : original;
          compare(false);
          update(next);
          review.active = active;
          review.expected = next;
          controlPanel();
          // controlPanel rebuilt every checkbox from review.active, including grouped changes.
          persist();
        } catch (e) {
          input.checked = !input.checked;
          item.classList.toggle("uncheckedChange", !input.checked);
          notice(e.message);
        }
      };
      summary.append(
        input,
        (change.group ? "まとめて　" : "") +
          (change.before.length ? (change.after.length ? "↔ " : "− ") : "＋ ") +
          (change.purpose === description ? "" : String(change.purpose ?? "変更")) +
          changePlace(change),
      );
      pre.textContent = change.before
        .map((s) => "− " + s)
        .concat(change.after.map((s) => "+ " + s))
        .join("\n");
      item.append(summary, pre);
      $("changes").append(item);
    });
}
function controlLabel() {
  $("control").textContent = automatic ? "AI編集・自動" : "AI編集";
  $("control").classList.toggle("hot", automatic);
}
function disconnectControl() {
  const key = token;
  token = null;
  if (key) {
    try { diskDraft(JSON.stringify({token:key}), "/control/disconnect"); } catch {}
  }
}
globalThis.addEventListener?.("pagehide", () => {
  const key = token;
  token = null;
  if (key) fetch("/control/disconnect", {
    method:"POST", keepalive:true, headers:{"X-Theorenone":"1"},
    body:JSON.stringify({token:key})
  }).catch(() => {});
});
function controlDelivery(key, request, epoch) {
  if (token !== key || globalThis.theoTakes?.closing) return;
  if (epoch !== approvalEpoch) return {error:"この操作は画面で行ってください"};
  if (!JSON.parse(diskDraft(JSON.stringify({token:key,id:request.id}), "/control/start"))) return;
  return operate(request.data, request.numbered ? request.id : null);
}
async function poll() {
  connected = true;
  while (token) {
    const key = token;
    const send = async (path, data) => {
      let r = await fetch("/control/" + path, {
        method: "POST",
        headers: { "X-Theorenone": "1" },
        body: JSON.stringify({ token: key, ...data }),
      });
      if (!r.ok) throw Error(await r.text());
      return r.json();
    };
    try {
      const epoch = approvalEpoch;
      let request = await send("poll", {});
      if (request && token === key) {
        let result;
        try {
          result = controlDelivery(key, request, epoch);
        } catch (e) {
          result = { error: e.message };
        }
        if (result !== undefined) {
          if (request.limited && new Blob([JSON.stringify(result)]).size > 15_900_000)
            result = {error:"依頼が大きすぎます。対象を絞ってください"};
          await send("reply", { id: request.id, result });
        }
      }
    } catch (e) {
      if (token === key && e.message === "接続キーを確認してください") {
        token = null;
        msg("別の画面で接続しました");
        // Leave the panel closed if it is closed.
        if ($("bridge")) {
          $("bridge").textContent = "CLI / MCPで接続";
          $("bridge").title = "接続キーを発行し、接続先から曲のテキスト全体を読めるようにします";
        }
        if ($("token")) $("token").textContent = "";
        break;
      }
      if (token === key) msg(e.message);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  connected = false;
}

let editScope = null,
  lastAutomatic = null;
function enforceScope(before, after, scope = editScope) {
  if (!scope) return;
  const outside = (m) => {
    const track = m.tracks.find((t) => t.name === scope.track);
    const target = scope.clip
      ? track?.clips.find((c) => c.name === scope.clip)
      : track;
    if (!target) throw Error("許可された編集対象を維持してください");
    const lines = m.lines.slice();
    if (scope.field) {
      const parts = [track.gain, track.pan, track.mute, track.solo];
      parts[scope.field === "gain" ? 0 : 1] = 0;
      if (track.mix == null)
        lines.splice(track.end, 0, "  mix " + parts.join(" "));
      else patch(lines, track.mix, "mix " + parts.join(" "));
    } else if (scope.rows || scope.range) {
      if (!scope.clip || target.generated)
        throw Error("独立した音符行が必要です");
      const byRow = new Map();
      for (const n of target.notes) {
        if (!byRow.has(n.row)) byRow.set(n.row, []);
        byRow.get(n.row).push(n);
      }
      const emitted = new Map();
      for (const n of m.plan.notes) {
        if (n.track !== m.tracks.indexOf(track)) continue;
        if (!emitted.has(n.row)) emitted.set(n.row, []);
        emitted.get(n.row).push(n);
      }
      for (const [row, ns] of byRow) {
        if (
          ns.length !== 1 ||
          !/^\s*at \d+\/\d+ [A-G][#b]?-?\d+:\d+\/\d+\(vel=\d+(?:,[+-]\d+(?:\.\d+)?c)?(?:,offset=[+-]?\d+ms)?(?:,played=[+-]?\d+)?\)\s*(?:\/\/.*)?$/.test(
            lines[row],
          )
        )
          continue;
        if (scope.rows && !scope.rows.includes(row + 1)) continue;
        if (scope.range) {
          const hits = emitted.get(row);
          if (
            !hits?.length ||
            hits.some(
              (n) =>
                n.start < scope.range[0] || n.start + n.len > scope.range[1],
            )
          )
            continue;
        }
        if (scope.noteField) {
          const masks = {
            velocity: /\bvel=\d+/,
            pitch: /[A-G][#b]?-?\d+(?=:)/,
            length: /:\d+\/\d+/,
            start: /at \d+\/\d+/,
          };
          if (!Object.hasOwn(masks, scope.noteField))
            throw Error("許可項目を確認してください");
          lines[row] = lines[row].replace(masks[scope.noteField], "<field>");
        } else patch(lines, row, "<note>");
      }
    } else lines.splice(target.row, target.end - target.row + 1);
    // A solo or a sidechain change can alter another track even when its source is unchanged.
    const related = m.tracks.filter(
      (t) => t !== track && t.route?.source === track.name,
    );
    return JSON.stringify([
      lines,
      m.tracks.map((t) => t.name),
      track.solo,
      related.length ? m.lines.slice(track.row, track.end + 1) : null,
      target.shared &&
      (related.length ||
        m.tracks.some((t) => t !== track && t.clips.includes(target)))
        ? m.lines.slice(target.row, target.end + 1)
        : null,
    ]);
  };
  if (outside(before) !== outside(after))
    throw Error("許可範囲外に影響します。対象内の変更だけで再試行してください");
}
function scopePanel() {
  const select = document.createElement("select");
  select.id = "editScope";
  select.add(new Option("曲全体", "all"));
  select.add(new Option("トラック　" + trackLabel(tr), "track"));
  select.add(new Option("共有クリップ　" + c.name, "clip"));
  select.add(new Option("音量のみ", "gain"));
  select.add(new Option("パンのみ", "pan"));
  const picked = selectedNotes();
  if (picked.length && !p.overrides && !c.generated)
    select.add(new Option("選んだ音符だけ", "rows"));
  if (!p.overrides && !c.generated) {
    select.add(new Option("このクリップの音符だけ", "range"));
    for (const [i, s] of model.arrangement.sections.entries())
      select.add(new Option("このクリップの" + s.name + "の音符だけ", "section" + i));
  }
  if (editScope)
    select.add(
      new Option(
        trackLabelFor(editScope.track) +
          " " +
          (editScope.clip ?? "") +
          " " +
          (editScope.label ?? ""),
        "fixed",
        true,
        true,
      ),
    );
  select.disabled = original !== null;
  select.onchange = () => {
    if (select.value === "fixed") return;
    const bars = select.selectedOptions[0].bars;
    if (bars) {
      editScope = null;
      // 選んだ小節を、曲の並びとマス目の両方で見せる。
      const a = model.grid.at(bars[0]), b = model.grid.at(bars[1]);
      if (p.start >= b || p.stop <= a) {
        const place = tr.places.findIndex(q=>q.start < b && q.stop > a);
        if (place >= 0) window.select(ti,place,true);
      }
      repeatSelection.choose(bars[0],bars[1],null,false);
      showSpan(a,b);
      $("roll").scrollLeft = p.start < b && p.stop > a ? Math.max(0,(a-p.start)/p.factor/960*zoom) : 0;
      return controlPanel();
    }
    editScope =
      select.value === "all"
        ? null
        : { track: tr.name, clip: select.value === "clip" ? c.name : null };
    const kind = select.value;
    if (kind === "gain" || kind === "pan") editScope.field = kind;
    if (kind === "rows" || kind === "range" || kind.startsWith("section")) {
      editScope.clip = c.name;
      if (kind === "rows") editScope.rows = picked.map((n) => n.row + 1);
      else {
        const section = model.arrangement.sections[+kind.slice(7)];
        editScope.range =
          kind === "range" ? [p.start, p.stop] : [section.begin, section.stop];
      }
    }
    if (editScope) editScope.label = select.selectedOptions[0].textContent;
    revision = crypto.randomUUID();
    controlPanel();
  };
  $("scopeCell").append(select);
  $("requestSelection").syncTarget();
  if (!p.overrides && !c.generated) {
    const controls = document.createElement("div");
    controls.innerHTML =
      '<label>小節 <input id="scopeStart" type="number" min="1" max="100000" style="width:65px"></label> 〜 <input id="scopeEnd" type="number" min="1" max="100000" style="width:65px"><select id="scopeField"><option value="velocity">強さだけ</option><option value="pitch">音高だけ</option><option value="length">長さだけ</option><option value="start">開始位置だけ</option></select><button id="scopeApply">このクリップに制限</button>';
    $("scopeOptions").append(controls);
    const start = $("scopeStart"),
      end = $("scopeEnd"),
      field = $("scopeField");
    select.syncTarget = () => {
      select.querySelector('[value="track"]').textContent = "トラック　" + trackLabel(tr);
      select.querySelector('[value="clip"]').textContent = "共有クリップ　" + c.name;
      start.value = Math.floor(model.grid.number(p.start));
      end.value = Math.max(+start.value, Math.ceil(model.grid.number(p.stop)) - 1);
      field.selectedIndex = 0;
    };
    select.syncTarget();
    $("scopeApply").disabled = original !== null;
    click("scopeApply", () => {
      if (
        !start.value ||
        !end.value ||
        !start.checkValidity() ||
        !end.checkValidity() ||
        +end.value < +start.value
      )
        return notice("小節範囲を確認してください");
      editScope = {
        track: tr.name,
        clip: c.name,
        range: [model.grid.at(+start.value), model.grid.at(+end.value + 1)],
        noteField: field.value,
        label:
          start.value +
          "〜" +
          end.value +
          "小節 " +
          field.selectedOptions[0].textContent,
      };
      revision = crypto.randomUUID();
      controlPanel();
    });
  }
  if (lastAutomatic && lastAutomatic.after === src && original === null) {
    let compareButton = document.createElement("button");
    compareButton.textContent = "直前の自動反映と比較";
    compareButton.onclick = () => {
      $("studio").close();
      $("compare").click();
      update(lastAutomatic.before);
      msg("A は現在の確定版、B は自動反映前です。B の採用で戻せます");
    };
    $("requestTrack").after(compareButton);
  }
  if (review) {
    const filter = document.createElement("input");
    filter.placeholder = "変更を検索";
    filter.hidden = review.changes.length < 8;
    filter.oninput = () => {
      for (const item of $("changes").children)
        item.hidden = !item.textContent
          .toLowerCase()
          .includes(filter.value.toLowerCase());
    };
    $("changes").before(filter);
    // 案の中身は、音で聴いて決める。一部だけ使いたい時に開く。
    const part = document.createElement("details");
    part.id = "partialUse";
    part.innerHTML = "<summary>一部だけ使う</summary>";
    part.open = !review.options;
    part.hidden = !!review.options && review.changes.length < 2;
    filter.before(part);
    part.append(filter,$("changes"));
  }
}

let freezeJob = null;
function changeFreeze({ method, track, base, preview }, ticket = null) {
  if (freezeJob?.state === "running") throw Error("フリーズ処理中です");
  const i = model.tracks.findIndex((t) => t.name === track),
    t = model.tracks[i],
    v = t?.vst;
  if (!v) throw Error("VST3 または SoundFont のトラック名を指定してください");
  if (
    editScope &&
    (track !== editScope.track || editScope.field || editScope.clip)
  )
    throw Error("許可範囲外です");
  const session = token,
    epoch = approvalEpoch,
    mode = automatic,
    source = src;
  function proposal(frozen, region) {
    if (
      base !== revision ||
      original !== null ||
      src !== source ||
      token !== session
    )
      throw Error("処理中に対象が変わりました。再取得してください");
    const lines = model.lines.slice();
    patch(
      lines,
      v.row,
      ["vst", encodeURIComponent(v.plugin), v.state, frozen].join(" "),
    );
    const first = {
      line: v.row + 1,
      before: [model.lines[v.row]],
      after: [lines[v.row]],
      group: "render",
      purpose: method,
    };
    const changes = [first];
    if (region)
      first.after.push("  region " + region.id + " 0 0 " + region.length);
    else
      for (const r of t.regions ?? [])
        if (r.id === v.freeze)
          changes.push({
            line: r.row + 1,
            before: [lines[r.row]],
            after: [],
            purpose: "保存音声を解除",
            group: "render",
          });
    return operate({
      method: "propose",
      changes,
      base,
      preview: preview === true || !mode || epoch !== approvalEpoch,
    }, ticket);
  }
  if (method === "unfreeze") {
    if (v.freeze === "-") throw Error("すでに解除されています");
    return proposal("-", null);
  }
  if (
    v.freeze !== "-" ||
    !enabledStates.has(stateKey(v)) ||
    safeMode !== "normal"
  )
    throw Error("フリーズ解除と音源の有効化を確認してください");
  const plan = model.plan,
    notes = plan.notes.filter((n) => n.track === i);
  if (!notes.length)
    throw Error("演奏対象がありません。ミュートとソロを確認してください");
  const job = (freezeJob = {
    id: crypto.randomUUID(),
    state: "running",
    track,
  });
  renderVoices({
    ...plan,
    regions: [],
    notes,
    instruments: plan.instruments.map((x, k) => (k === i ? x : null)),
  })
    .then((out) => {
      const region = out.regions[0];
      if (!region) throw Error("処理結果がありません");
      const result = proposal(region.id, region);
      Object.assign(job, result, { state: "done" });
    })
    .catch((e) => {
      job.state = "failed";
      job.error = e.message;
    });
  return { ...job };
}

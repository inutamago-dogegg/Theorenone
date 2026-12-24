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
  "export_cancel",
  "validate",
  "propose",
  "compare",
  "transport",
  "undo",
  "redo",
];
function compileChanges(base, changes) {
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
    limit = line;
  }
  let result = lines.join("\n");
  if (result.length > 8000000) throw Error("変更が大きすぎます");
  let parsed = parse(result);
  enforceScope(parse(base), parsed);
  protect(base, result);
  return { result, count: parsed.plan.notes.length };
}
function operate(data) {
  const { method, base, changes } = data;
  if (method === "inspect")
    return {
      methods,
      revision,
      approval: !automatic,
      scope: editScope,
      comparing: original !== null,
      source: original ?? src,
      position: Math.floor(tick),
      selection: { track: tr.name, clip: c.name },
      notes: model.plan.notes.length,
    };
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
  if (method === "undo" || method === "redo") {
    if (!automatic)
      throw Error("承認ありでは画面の履歴ボタンを使用してください");
    const candidate = (method === "undo" ? past : future).at(-1);
    if (candidate) {
      protect(src, candidate);
      enforceScope(model, parse(candidate));
    }
    $(method).click();
    return { revision };
  }
  if (!["propose", "validate"].includes(method))
    throw Error("許可されていない操作です");
  const next = compileChanges(src, changes);
  if (method === "validate") return { valid: true, notes: next.count };
  if (!automatic || data.preview === true) {
    $("compare").click();
    review = {
      changes,
      scope: editScope,
      protection,
      active: changes.map(() => true),
      expected: next.result,
    };
    update(next.result);
    msg("提案を比較中です。AI 操作から変更単位を選べます");
    return { pending: true, revision };
  }
  lastAutomatic = { before: src, after: next.result };
  if (!update(next.result)) throw Error("反映できません");
  msg("外部編集を反映しました。Undo で取り消せます");
  return { revision, pending: false };
}
function controlPanel() {
  panel(
    "AI 操作・外部連携",
    `
 <p>承認ありでは候補を B に表示します。承認なしでは有効な編集を直ちに反映します。</p>
 <button id="mode"></button> <button id="bridge"></button> <code id="token"></code>
 <p>接続キーを持つローカルツールは楽曲ソースを読み、変更を提案できます。切断・再読込で無効になります。</p>
 <div id="changes"></div><details><summary>操作 JSON</summary><textarea id="operation" style="height:150px"></textarea><button id="submitOp">実行</button><pre style="white-space:pre-wrap" id="result"></pre></details>`,
  );
  assistantUI();
  scopePanel();
  proposalSummary();
  let lock = document.createElement("button");
  lock.textContent = protection
    ? protection.name + " の固定を解除"
    : "このトラックの音符・時間を固定";
  lock.onclick = () => {
    protection = protection ? null : { name: tr.name };
    controlPanel();
  };
  $("mode").after(lock);
  $("mode").textContent = automatic
    ? "承認なし → 承認あり"
    : "承認あり → 承認なし";
  click("mode", () => {
    automatic = !automatic;
    approvalEpoch++;
    controlLabel();
    $("mode").textContent = automatic
      ? "承認なし → 承認あり"
      : "承認あり → 承認なし";
  });
  $("bridge").textContent = token ? "切断" : "CLI / MCP を接続";
  $("token").textContent = token ?? "";
  click("bridge", () => {
    token = token ? null : crypto.randomUUID();
    if (token && !connected) poll();
    controlPanel();
  });
  $("operation").value = JSON.stringify(
    { method: "inspect", base: revision },
    null,
    2,
  );
  click("submitOp", () => {
    try {
      let data = JSON.parse($("operation").value);
      $("studio").close();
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
  if (review)
    review.changes.forEach((change, i) => {
      let item = document.createElement("details"),
        summary = document.createElement("summary"),
        input = document.createElement("input"),
        pre = document.createElement("pre");
      input.type = "checkbox";
      input.checked = review.active[i];
      input.disabled = src !== review.expected;
      input.onchange = () => {
        try {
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
          document.querySelector(".proposalHeader")?.remove();
          proposalSummary();
          $("changes")
            .querySelectorAll("input")
            .forEach((el, j) => (el.checked = active[j]));
          persist();
        } catch (e) {
          input.checked = !input.checked;
          notice(e.message);
        }
      };
      summary.append(
        input,
        (change.group ? "[" + change.group + "] " : "") +
          (change.before.length ? (change.after.length ? "↔ " : "− ") : "＋ ") +
          String(change.purpose ?? "変更") +
          "　行 " +
          change.line,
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
  $("control").textContent = automatic ? "AI 承認なし" : "AI 承認あり";
  $("control").classList.toggle("hot", automatic);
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
      let request = await send("poll", {});
      if (request && token === key) {
        let result;
        try {
          result = operate(request.data);
        } catch (e) {
          result = { error: e.message };
        }
        await send("reply", { id: request.id, result });
      }
    } catch (e) {
      msg(e.message);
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
    lines.splice(target.row, target.end - target.row + 1);
    // A solo or a sidechain change can alter another track even when its source is unchanged.
    const related = m.tracks.filter(
      (t) => t !== track && t.route?.source === track.name,
    );
    return JSON.stringify([
      lines,
      m.tracks.map((t) => t.name),
      track.solo,
      related.length ? m.lines.slice(track.row, track.end + 1) : null,
    ]);
  };
  if (outside(before) !== outside(after))
    throw Error("許可範囲外に影響します。対象内の変更だけで再試行してください");
}
function scopePanel() {
  const select = document.createElement("select");
  select.id = "editScope";
  select.add(new Option("編集範囲　曲全体", "all"));
  select.add(new Option("トラック　" + tr.name, "track"));
  select.add(new Option("共有クリップ　" + c.name, "clip"));
  if (editScope)
    select.add(
      new Option(
        "固定中　" + editScope.track + " " + (editScope.clip ?? ""),
        "fixed",
        true,
        true,
      ),
    );
  select.disabled = original !== null;
  select.onchange = () => {
    if (select.value === "fixed") return;
    editScope =
      select.value === "all"
        ? null
        : { track: tr.name, clip: select.value === "clip" ? c.name : null };
    revision = crypto.randomUUID();
    controlPanel();
  };
  $("bridge").before(select);
  if (lastAutomatic && lastAutomatic.after === src && original === null) {
    let compareButton = document.createElement("button");
    compareButton.textContent = "直前の自動反映と比較";
    compareButton.onclick = () => {
      $("studio").close();
      $("compare").click();
      update(lastAutomatic.before);
      msg("A は現在の確定版、B は自動反映前です。B の採用で戻せます");
    };
    select.after(compareButton);
  }
  if (review) {
    const filter = document.createElement("input");
    filter.placeholder = "目的・グループ・変更行を検索";
    filter.oninput = () => {
      for (const item of $("changes").children)
        item.hidden = !item.textContent
          .toLowerCase()
          .includes(filter.value.toLowerCase());
    };
    $("changes").before(filter);
  }
}

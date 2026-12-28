// Editor commands work on the draft. Applying to the song remains a separate action.
function sourceTools() {
  const source = $("source"),
    error = $("error"),
    list = $("symbols"),
    links = $("symbolUses");
  let symbols = [],
    timer;
  function jump(row, end = row) {
    const lines = source.value.split("\n");
    if (row < 0 || row >= lines.length) return;
    const pos = lines.slice(0, row).reduce((n, x) => n + x.length + 1, 0);
    source.focus();
    source.setSelectionRange(
      pos,
      pos + lines.slice(row, end + 1).join("\n").length,
    );
    source.scrollTop = Math.max(
      0,
      (parseFloat(getComputedStyle(source).lineHeight) || 18) * (row - 2),
    );
  }
  const exportsWithScore = new Set([
    "wav",
    "midi",
    "bounce",
    "markers",
    "gameZip",
    "mpeExport",
    "midi0",
    "musicxml",
    "daw",
  ]);
  const warning = document.createElement("dialog");
  warning.innerHTML =
    '<h3>下書きの変更はまだ反映されていません</h3><p></p><button id="inspectDraft">下書きを確認</button> <button id="exportApplied">現在の正常版を書き出す</button> <button id="cancelExport">取消</button>';
  document.body.append(warning);
  let approved = null;
  document.addEventListener(
    "click",
    (event) => {
      const button = event.target.closest?.("button");
      if (!button || !exportsWithScore.has(button.id) || button === approved)
        return;
      const saved = sourceDraft(), draft = saved?.text;
      if (draft == null || draft === src || draft === saved.base) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      const before = src;
      let row = 0,
        message = "書き出しには反映済みの曲を使用します。下書きは残ります。";
      try {
        parse(draft);
      } catch (e) {
        row = Math.max(0, Number(e.message.match(/(\d+) 行目/)?.[1] ?? 1) - 1);
        message = e.message + "　" + message;
      }
      warning.querySelector("p").textContent = message;
      $("inspectDraft").onclick = () => {
        warning.close();
        if (!$("editor").open) $("code").click();
        error.textContent = message;
        jump(row);
      };
      $("exportApplied").onclick = () => {
        warning.close();
        if (
          !button.isConnected ||
          before !== src ||
          draft !== sourceDraft()?.text
        )
          return msg("内容が変更されました。書き出しを選び直してください");
        approved = button;
        try {
          button.click();
        } finally {
          approved = null;
        }
      };
      $("cancelExport").onclick = () => warning.close();
      warning.showModal();
    },
    true,
  );
  function fill() {
    links.replaceChildren(new Option("使っている箇所", ""));
    const symbol = symbols[list.value];
    if (!symbol) return;
    symbol.uses.forEach(([row, name], i) => {
      const option = new Option(name + " · " + (i + 1) + "か所目", row);
      option.title = "曲のテキストの" + (row + 1) + "行目";
      links.add(option);
    });
  }
  function index() {
    const parsed = parse(source.value),
      old = list.value;
    symbols = [];
    const clips = new Map();
    for (const t of parsed.tracks) {
      for (const clip of t.clips) {
        if (!clips.has(clip.row)) {
          const item = { type: "clip", def: clip, owner: t, uses: [] };
          symbols.push(item);
          clips.set(clip.row, item);
        }
        for (const place of t.places)
          if (!place.implicit && place.name === clip.name)
            clips.get(clip.row).uses.push([place.row, t.name]);
      }
    }
    for (const [type, items, prop] of [
      ["chords", parsed.progressions, "follow"],
      ["pattern", parsed.patterns, "apply"],
    ]) {
      for (const def of items ?? [])
        symbols.push({
          def,
          type,
          uses: parsed.tracks
            .filter((t) => t[prop] === def.name)
            .map((t) => [t[prop + "Row"], t.name]),
        });
    }
    list.replaceChildren();
    symbols.forEach(({ def, type, owner }, i) =>
      list.add(
        new Option(
          (owner && !def.shared ? owner.name + " / " : "") +
            type +
            " " +
            def.name,
          i,
        ),
      ),
    );
    const current = symbols.findIndex((x) => x.def.row === c.row);
    list.selectedIndex = old && symbols[old] ? +old : Math.max(0, current);
    fill();
    return parsed;
  }
  function show(e) {
    error.textContent =
      e.message + "　下書きは未反映です。最後の正常な版で再生します。";
    const at = /^(\d+) 行目/.exec(e.message);
    if (at) jump(+at[1] - 1);
  }
  function command(id, fn) {
    click(id, () => {
      try {
        const song = index();
        const sym = symbols[list.value];
        fn(song, sym);
      } catch (e) {
        show(e);
      }
    });
  }
  function write(lines) {
    const text = lines.join("\n");
    parse(text);
    source.value = text;
    source.oninput();
    index();
    error.textContent =
      "下書きを更新しました。曲を更新するには「曲に反映」を押してください。";
  }
  list.onchange = fill;
  links.onchange = () => {
    if (links.value) jump(+links.value);
  };
  command(
    "validateDraft",
    (song) =>
      (error.textContent = "書き方に問題なし　" + song.plan.notes.length + " 音"),
  );
  command("jumpDef", (_, s) => jump(s.def.row, s.def.end));
  command("findNote", (song) => {
    const clip = song.tracks[ti]?.clips.find((x) => x.name === c.name),
      note = clip?.notes.find((x) => (x.key ?? x.row) === selected);
    if (!note) throw Error("ピアノロールで音を選択してください");
    jump(note.row);
  });
  command("selectFromSource", (song) => {
    if (source.value !== src) throw Error("曲と同じ版を表示してください");
    const row =
      source.value.slice(0, source.selectionStart).split("\n").length - 1;
    for (const [i, t] of song.tracks.entries())
      for (const [j, q] of t.places.entries()) {
        const n = q.clip.notes.findIndex((x) => x.row === row);
        if (n < 0) continue;
        select(i, j);
        selected = q.clip.notes[n].key ?? q.clip.notes[n].row;
        draw();
        return;
      }
    throw Error("配置された音符行にカーソルを置いてください");
  });
  command("renameSymbol", ({ lines }, s) => {
    const name = $("newSymbol").value.trim();
    if (!/^[\wぁ-龥ー-]+$/.test(name)) throw Error("名前を確認してください");
    const rename = (row, key) => {
      const prefix = new RegExp(
        "(\\b" + key + "\\s+)" + s.def.name + "(?=\\s|$)",
      );
      const text = lines[row].replace(prefix, (_, head) => head + name);
      if (text === lines[row]) throw Error("置換できない行があります");
      lines[row] = text;
    };
    rename(s.def.row, s.type);
    for (const [row] of s.uses)
      rename(row, { clip: "use", pattern: "apply", chords: "follow" }[s.type]);
    write(lines);
  });
  command("expandDef", ({ lines }, s) => {
    if (s.type !== "clip" || s.def.shared)
      throw Error("トラック内クリップを選んでください");
    const def = s.def,
      old = lines.slice(def.row, def.end + 1);
    if (old.some((x) => /\/\*|\*\/|\/\//.test(x)))
      throw Error("コメントがあるため自動展開を保留しました");
    lines.splice(def.row, old.length, ...isolatedText(def, def.name));
    write(lines);
  });
  command("extractDef", ({ lines }, s) => {
    if (s.type !== "clip" || s.def.shared || s.def.generated || !s.uses.length)
      throw Error("配置済みの通常クリップを選んでください");
    const body = lines.splice(s.def.row, s.def.end - s.def.row + 1);
    lines.splice(s.owner.row, 0, ...body);
    write(lines);
  });
  command("simplifyDraft", ({ lines, tracks, plan }) => {
    const rows = new Set(
      tracks.flatMap((t) =>
        t.clips.flatMap((c) => Object.keys(c.sequences ?? {})),
      ),
    );
    for (const row of rows) {
      const line = lines[row],
        pos = line.indexOf("//"),
        end = pos < 0 ? line.length : pos;
      lines[row] =
        line
          .slice(0, end)
          .replace(/([:= ])(\d+)\/(\d+)/g, (token, p, a, b) => {
            let x = Number(a),
              y = Number(b);
            if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y))
              return token;
            while (y) [x, y] = [y, x % y];
            return x > 1 ? p + a / x + "/" + b / x : token;
          })
          .replace(/([A-GR][b#]?-?\d*)\*1(?=[\s(\]]|$)/g, "$1") +
        line.slice(end);
    }
    if (JSON.stringify(parse(lines.join("\n")).plan) !== JSON.stringify(plan))
      throw Error("演奏内容が変わるため簡略化を中止しました");
    write(lines);
  });
  command("formatDraft", ({ lines }) => {
    let depth = 0,
      comment = false;
    write(
      lines.map((line) => {
        if (comment || line.includes("/*")) {
          comment = !line.includes("*/");
          return line;
        }
        const text = line.trim(),
          code = text.split("//")[0].replace(/"[^"]*"/g, "");
        if (!text) return "";
        if (code.startsWith("}")) depth = Math.max(0, depth - 1);
        const formatted = "  ".repeat(Math.min(64, depth)) + text;
        if (code.trimEnd().endsWith("{")) depth++;
        return formatted;
      }),
    );
  });
  click("saveDraft", () => download(source.value, ".draft.theo"));
  $("sourceExtras").ontoggle = () => {
    if ($("sourceExtras").open)
      try {
        index();
      } catch (e) {
        show(e);
      }
  };
  $("editor").addEventListener("close", () => clearTimeout(timer));
  source.addEventListener("input", () => {
    clearTimeout(timer);
    const draft = source.value;
    timer = setTimeout(() => {
      if (!$("editor").open || source.value !== draft) return;
      // The song moved on under this draft. Keep saying so.
      if (draftBase !== src) return;
      try {
        parse(source.value);
        error.textContent =
          source.value === src ? "" : "編集中の変更はまだ鳴っていません";
      } catch (e) {
        error.textContent =
          e.message +
          "　編集中の変更はまだ鳴っていません。最後の正常な版を再生します";
      }
    }, 300);
  });
}
sourceTools();

// A file handle is read only for the lifetime of this editor window.
function followSourceFile() {
  const button = $("watchSource"),
    editor = $("editor"),
    text = $("source"),
    error = $("error");
  let session;
  function end() {
    if (session) clearTimeout(session.timer);
    session = null;
    button.textContent = "外部ファイルを監視";
  }
  editor.addEventListener("close", () => {
    if (!editor.open) end();
  });
  button.hidden = typeof window.showOpenFilePicker !== "function";
  button.onclick = async () => {
    if (session) {
      end();
      return;
    }
    if (original !== null || src !== draftBase || text.value !== src) {
      error.textContent =
        "比較中や未反映の下書きがある場合は監視を開始できません";
      return;
    }
    const watch = (session = { base: src, revision, shown: text.value });
    try {
      const [handle] = await window.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: "曲のテキスト",
            accept: { "text/plain": [".theo", ".music", ".txt"] },
          },
        ],
      });
      if (session !== watch) return;
      button.textContent = "監視停止 · " + handle.name;
      async function read() {
        if (session !== watch) return;
        try {
          const file = await handle.getFile();
          if (file.size > 8000000)
            throw Error("曲のテキストは8 MB以下のファイルを選んでください");
          const next = (await file.text()).replaceAll("\r\n", "\n");
          if (session !== watch || !editor.open) return;
          if (
            src !== watch.base ||
            revision !== watch.revision ||
            text.value !== watch.shown ||
            original !== null
          ) {
            end();
            error.textContent =
              "画面側で変更されたため、監視を停止しました。外部ファイルは変更していません。";
            return;
          }
          if (next !== watch.shown) {
            text.value = watch.shown = next;
            text.oninput();
            try {
              parse(next);
              if (!update(next)) throw Error("反映できません");
              draftBase = watch.base = next;
              watch.revision = revision;
              clearDraft();
              error.textContent = "外部ファイルを反映しました";
            } catch (e) {
              error.textContent =
                e.message + "　編集中の変更はまだ鳴っていません";
            }
          }
          watch.timer = setTimeout(read, 900);
        } catch (e) {
          if (watch === session) {
            end();
            error.textContent = e.message;
          }
        }
      }
      await read();
    } catch (e) {
      if (session === watch) {
        end();
        if (e.name !== "AbortError") error.textContent = e.message;
      }
    }
  };
}
followSourceFile();

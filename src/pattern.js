const drumKeys = {
  kick: 36,
  snare: 38,
  clap: 39,
  hat: 42,
  openhat: 46,
  tom: 45,
  crash: 49,
  ride: 51,
  shaker: 82,
};
function patternLine(pattern, line, row, check) {
  let [key, ...values] = line.split(/\s+/);
  if (key === "steps") {
    check(
      values.length === 1 &&
        Number.isInteger(+values[0]) &&
        +values[0] > 0 &&
        +values[0] <= 256,
    );
    pattern.steps = +values[0];
    pattern.stepsRow = row;
  } else if (Object.hasOwn(drumKeys, key)) {
    let text = values.join("");
    check(
      text.length === pattern.steps &&
        /^[.xXo-]+$/.test(text) &&
        !/^-/.test(text) &&
        !/\.-/.test(text),
      "ステップ数・継続位置を確認してください",
    );
    check(!pattern.lanes[key]);
    pattern.lanes[key] = { text, row };
  } else if (key === "unit") {
    pattern.unit = fraction(values[0]);
    check(pattern.unit >= 1);
  } else if (["degrees", "tones", "velocity", "offset", "gate"].includes(key)) {
    let body = values.join(" ");
    check(body.startsWith("[") && body.endsWith("]"));
    let numbers = body
      .slice(1, -1)
      .trim()
      .split(/\s+/)
      .map((v) => Number(v.replace(/(ms|%)$/, "")));
    check(
      numbers.length > 0 &&
        numbers.every(
          (n) =>
            (Number.isInteger(n) && n >= { offset: -1000 }[key]) ||
            (Number.isInteger(n) && n >= 1),
        ),
    );
    check(
      numbers.every(
        (n) =>
          n <=
          { velocity: 127, offset: 1000, gate: 400, tones: 12, degrees: 22 }[
            key
          ],
      ),
    );
    pattern[key] = numbers;
  } else check(false, "パターンの指定を確認してください");
}
function drumNotes(pattern, bar) {
  let notes = [];
  for (let [id, lane] of Object.entries(pattern.lanes)) {
    let last = null;
    for (let [i, ch] of [...lane.text].entries()) {
      let start = Math.round((i * bar) / pattern.steps),
        stop = Math.round(((i + 1) * bar) / pattern.steps);
      if (ch === ".") continue;
      if (ch === "-") {
        last.len = stop - last.start;
        continue;
      }
      last = {
        start,
        len: stop - start,
        vel: { X: 116, x: 88, o: 50 }[ch],
        pitch: drumKeys[id],
      };
      notes.push(last);
    }
  }
  return notes;
}
function* accompaniment(events, pattern, key, octave, tm, check) {
  for (let event of events) {
    if (!pattern) {
      for (let pitch of event.pitches)
        yield { start: event.start, len: event.len, pitch, vel: 80 };
      continue;
    }
    if (!event.pitches.length) continue;
    let list = pattern.degrees ?? pattern.tones;
    check(
      list && pattern.unit,
      "伴奏には unit と degrees または tones が必要です",
    );
    let close = chord(event.symbol.split("/")[0], key, "close");
    for (let j = 0; j * pattern.unit < event.len; j++) {
      let item = list[j % list.length],
        pitch;
      if (pattern.degrees) {
        let degree = (item - 1) % 7;
        let semitones = close.map((n) => n - close[0]);
        let index = { 0: 0, 2: 1, 4: 2, 6: 3 }[degree];
        check(
          index !== undefined && semitones[index] != null,
          "この度数は構成音にありません",
        );
        pitch = close[0] + semitones[index] + 12 * Math.floor((item - 1) / 7);
      } else pitch = event.pitches[item - 1];
      pitch += (octave - 3) * 12;
      check(pitch >= 0 && pitch <= 127, "伴奏の音域または構成音番号が不正です");
      let start = event.start + j * pattern.unit;
      let offset = pattern.offset?.[j % pattern.offset.length] ?? 0;
      if (offset)
        start = tm.tick(Math.max(0, tm.seconds(start) + offset / 1000));
      let len = Math.max(
        1,
        Math.round(
          (pattern.unit * (pattern.gate?.[j % pattern.gate.length] ?? 100)) /
            100,
        ),
      );
      yield {
        start: Math.round(start),
        len,
        pitch,
        vel: pattern.velocity?.[j % pattern.velocity.length] ?? 80,
      };
    }
  }
}
function stepPanel() {
  panel(
    "ステップ入力　/　" + trackLabel(tr),
    '<div class="panel">分割 <input id="divisions" type="number" min="1" max="128" value="16"><button id="clearSteps">クリア</button><button id="putSteps" class="hot">適用</button><button id="dropSteps">解除</button></div><div id="stepRows" title="クリックで通常 → 強 → 弱 → 空白" style="overflow:auto"></div>',
  );
  let current = model.patterns.find((x) => x.name === tr.apply && x.steps);
  let steps = current?.steps ?? 16,
    lanes = {};
  function grid(copy) {
    $("divisions").value = steps;
    $("stepRows").replaceChildren();
    for (let [key, pitch] of Object.entries(drumKeys)) {
      lanes[key] = [
        ...(copy
          ? (current?.lanes[key]?.text ?? ".".repeat(steps))
          : ".".repeat(steps)),
      ];
      let line = document.createElement("div");
      line.style.cssText = "display:flex;margin:4px 0;gap:3px";
      let button = document.createElement("button");
      button.textContent = key + " " + pitch;
      button.style.minWidth = "100px";
      button.onclick = () => preview(pitch);
      line.append(button);
      for (let i = 0; i < steps; i++) {
        let b = document.createElement("button");
        let paint = () => {
          b.textContent = b.dataset.step = lanes[key][i];
          b.title =
            key +
            " " +
            (i + 1) +
            " ・ " +
            { ".": "休符", x: "通常", X: "強", o: "弱", "-": "保持" }[
              b.textContent
            ];
          b.setAttribute("aria-label", b.title);
          b.className =
            b.textContent === "." ? "" : b.textContent === "X" ? "hot" : "dark";
        };
        paint();
        b.style.minWidth = "29px";
        b.onclick = () => {
          lanes[key][i] = { ".": "x", x: "X", X: "o", o: ".", "-": "." }[
            lanes[key][i]
          ];
          paint();
          if (lanes[key][i] !== ".")
            preview(pitch, { X: 116, x: 88, o: 50 }[lanes[key][i]]);
        };
        line.append(b);
      }
      $("stepRows").append(line);
    }
  }
  grid(true);
  click("clearSteps", () => {
    let n = +$("divisions").value;
    if (Number.isInteger(n) && n > 0 && n <= 128) {
      steps = n;
      grid(false);
    }
  });
  $("dropSteps").disabled = !tr.apply;
  click("dropSteps", () => {
    replace(tr.applyRow, "");
    finishPanelEdit();
  });
  click("putSteps", () => {
    let i = 1;
    while (model.patterns.some((x) => x.name === "beat" + i)) i++;
    let name = current?.name ?? "beat" + i;
    let body = [
      "  steps " + steps,
      ...Object.entries(lanes).map(([k, v]) => "  " + k + " " + v.join("")),
    ];
    let changes = [];
    if (current)
      changes.push([current.row + 1, current.end - current.row - 1, ...body]);
    else
      changes.push([
        model.lines.length,
        0,
        "pattern " + name + " {",
        ...body,
        "}",
      ]);
    changes.push([
      tr.applyRow ?? tr.end,
      tr.applyRow == null ? 0 : 1,
      "  apply " + name,
    ]);
    if (
      edit((l) => {
        for (let operation of changes.sort((a, b) => b[0] - a[0]))
          l.splice(...operation);
      })
    )
      finishPanelEdit();
    else notice($("status").textContent);
  });
}

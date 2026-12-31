function accidental(a) {
  return a === "#" ? 1 : a === "b" ? -1 : a === "##" ? 2 : a === "bb" ? -2 : 0;
}
function pitchClass(s) {
  const m = /^([A-G])(##|bb|[#b]?)$/.exec(s);
  if (!m) throw Error("音名を確認してください　" + s);
  return names.indexOf(m[1]) + accidental(m[2]);
}
function fraction(s) {
  let m = /^(\d+)\/(\d+)(\.?)$/.exec(s);
  if (!m || !+m[2]) throw Error("音価を確認してください");
  return ((3840 * m[1]) / m[2]) * (m[3] ? 1.5 : 1);
}
function normalizeChord(s) {
  return s
    .replaceAll("♭", "b")
    .replaceAll("♯", "#")
    .replaceAll("−", "m")
    .replace(/Δ7|M7/g, "maj7")
    .replaceAll("ø7", "m7b5")
    .replaceAll("°7", "dim7");
}
function chord(symbol, key, voicing) {
  if (symbol === "N.C.") return [];
  let match =
    /^([A-G][#b]?|[#b]?(?:VII|III|VI|IV|II|V|I|vii|iii|vi|iv|ii|v|i))([^/]*)(?:\/([A-G][#b]?))?$/.exec(
      normalizeChord(symbol),
    );
  if (!match) throw Error("コードを確認してください　" + symbol);
  let [, root, type, bass] = match,
    pc;
  if (/^[A-G]/.test(root)) pc = pitchClass(root);
  else {
    const numeral = root.replace(/^[#b]/, "");
    const d = ["I", "II", "III", "IV", "V", "VI", "VII"].indexOf(
      numeral.toUpperCase(),
    );
    pc = pitchClass(key) + [0, 2, 4, 5, 7, 9, 11][d] + accidental(root[0]);
    if (numeral === numeral.toLowerCase() && (!type || /^\d/.test(type)))
      type = "m" + type;
  }
  let intervals = {
    "": [0, 4, 7],
    m: [0, 3, 7],
    7: [0, 4, 7, 10],
    maj7: [0, 4, 7, 11],
    m7: [0, 3, 7, 10],
    m7b5: [0, 3, 6, 10],
    dim: [0, 3, 6],
    dim7: [0, 3, 6, 9],
    aug: [0, 4, 8],
    sus2: [0, 2, 7],
    sus4: [0, 5, 7],
    add9: [0, 4, 7, 14],
    6: [0, 4, 7, 9],
    9: [0, 4, 7, 10, 14],
    11: [0, 4, 7, 10, 14, 17],
    13: [0, 4, 7, 10, 14, 17, 21],
    "7(b9,#11)": [0, 4, 7, 10, 13, 18],
  }[type];
  if (!Array.isArray(intervals)) throw Error("未対応のコードです　" + symbol);
  let notes = intervals.map((i) => 48 + ((pc + 12) % 12) + i);
  if (voicing === "root") return [bass ? 36 + pitchClass(bass) : notes[0]];
  if (voicing === "open") notes[1] += 12;
  if (voicing === "inversion") notes[0] += 12;
  if (voicing === "drop2") notes[notes.length - 2] -= 12;
  if (voicing === "drop3") notes[notes.length - 3] -= 12;
  if (bass) notes.unshift(36 + pitchClass(bass));
  return notes.sort((a, b) => a - b);
}
function progression(text, key, voicing, bar) {
  let groups = text
    .trim()
    .replace(/\|\s*$/, "")
    .split("|");
  if (!text.includes("|")) groups = text.trim().split(/\s+/);
  let result = [];
  groups.forEach((group, i) => {
    let list = group
      .trim()
      .split(/\s+/)
      .map((x) => {
        let [symbol, duration, ...extra] = x.split(":");
        if (extra.length) throw Error("コードの長さを確認してください");
        return {
          symbol,
          len: duration ? fraction(duration) : null,
          pitches: chord(symbol, key, voicing),
        };
      });
    let remain = bar - list.reduce((s, x) => s + (x.len ?? 0), 0),
      free = list.filter((n) => n.len === null).length;
    if (remain < 0 || (free && remain === 0))
      throw Error(i + 1 + " 小節目のコードが長すぎます");
    let cursor = i * bar;
    for (let item of list) {
      let start = Math.round(cursor);
      cursor += item.len ?? remain / free;
      if (Math.round(cursor) <= start)
        throw Error("コードの長さが不足しています");
      result.push({ ...item, start, len: Math.round(cursor) - start });
    }
  });
  return result;
}
function sequence(c, line, row, bar, check) {
  c.cursor ??= 0;
  c.unit ??= 480;
  c.octave ??= 4;
  c.velocity ??= 96;
  c.measure ??= 0;
  let setting = /^(unit|velocity|octave) (\S+)$/.exec(line);
  if (setting) {
    let [, k, value] = setting;
    let v = k === "unit" ? fraction(value) : Number(value);
    check(
      k === "unit"
        ? v > 0
        : Number.isInteger(v) &&
            (k === "velocity" ? v > 0 && v < 128 : v >= -1 && v <= 9),
    );
    c[k] = v;
    return;
  }
  let explicit = /^at (\d+\/\d+|\d+:\d+(?::\d+)?|bar \d+) (.+)$/.exec(line);
  let cursor = c.cursor;
  if (explicit) {
    let pos = explicit[1];
    if (pos.includes("/")) cursor = fraction(pos);
    else {
      let [b, beat = 1, tick = 0] = pos
        .replace("bar ", "")
        .split(":")
        .map(Number);
      cursor = (b - 1) * bar + (beat - 1) * c.beat + tick;
    }
    line = explicit[2];
  }
  const group =
    /^(?:tuplet\((\d+):(\d+)\)|fit (\d+\/\d+))\s*\{([^{}]+)\}$/.exec(line);
  if (group) {
    const tmp = { ...c, notes: [], cursor: 0, measure: 0 };
    sequence(tmp, group[4].trim(), row, bar, check);
    const factor = group[3]
      ? fraction(group[3]) / tmp.cursor
      : +group[2] / +group[1];
    check(
      tmp.cursor > 0 &&
        factor > 0 &&
        Number.isFinite(factor) &&
        tmp.cursor * factor <= 20000000,
      "連符の比率を確認してください",
    );
    for (const n of tmp.notes) {
      let start = Math.round(cursor + n.start * factor),
        len = Math.round(cursor + (n.start + n.len) * factor) - start;
      check(len > 0, "連符が細かすぎます");
      c.notes.push({ ...n, start, len });
    }
    if (!explicit) c.cursor = cursor + tmp.cursor * factor;
    return;
  }
  let serial = 0;
  function add(token, at, duration) {
    let m =
      /^([A-G](?:##|bb|[b#]?)|R)(-?\d+)?(?::(\d+\/\d+\.?)|\*(\d+))?(?:\(([^()]+)\))?$/.exec(
        token,
      );
    check(m, "音符または休符を確認してください　" + token);
    let step = m[3]
      ? fraction(m[3])
      : m[4]
        ? c.unit * Number(m[4])
        : (duration ?? c.unit);
    let hold,
      gate,
      played,
      offsetMs = 0,
      cents = 0,
      vel = c.velocity;
    for (let option of m[5]?.split(",") ?? []) {
      if (/^vel=[+-]?\d+$/.test(option))
        vel = (/vel=[+-]/.test(option) ? vel : 0) + Number(option.slice(4));
      else if (/^[+-]\d+(?:\.\d+)?c$/.test(option)) {
        cents = Number(option.slice(0, -1));
        check(Math.abs(cents) <= 1200, "微調整は±1200セント以内です");
      } else if (/^played=[+-]?\d+$/.test(option)) {
        check(played == null, "弾いたずれが重複しています");
        played = Number(option.slice(7));
        check(Math.abs(played) <= 20000000, "弾いたずれが範囲外です");
      } else if (/^offset=[+-]?\d+ms$/.test(option)) {
        offsetMs = Number(option.slice(7, -2));
        check(Math.abs(offsetMs) <= 2000, "発音ずれは±2000ms以内です");
      } else if (/^hold=/.test(option)) hold = fraction(option.slice(5));
      else if (/^gate=\d+%$/.test(option))
        gate = Number(option.slice(5, -1)) / 100;
      else {
        vel =
          c.dynamics?.[option] ??
          { pp: 32, p: 48, mp: 64, mf: 80, f: 100, ff: 116 }[option];
        check(vel, "強弱指定を確認してください");
      }
    }
    check(!(hold != null && gate != null), "hold と gate は同時に使えません");
    let len = Math.round(at + (hold ?? step * (gate ?? 1))) - Math.round(at);
    check(
      at >= 0 &&
        step > 0 &&
        len >= 1 &&
        len <= 20000000 &&
        vel >= 1 &&
        vel <= 127,
    );
    if (m[1] !== "R") {
      let pitch = (Number(m[2] ?? c.octave) + 1) * 12 + pitchClass(m[1]);
      check(pitch >= 0 && pitch <= 127, "音域外です");
      c.notes.push({
        row,
        key: row + "." + serial++,
        spelling: m[1] + (m[2] ?? c.octave),
        writtenPitch: pitch,
        cents,
        ...(played ? { played } : {}),
        offsetMs,
        pitch,
        start: Math.round(at),
        len,
        vel,
      });
    }
    return step;
  }
  let pieces = line.match(/\[[^\]]+\](?::\d+\/\d+\.?)?|\||[^\s|]+/g);
  check(
    pieces && pieces.join("").replace(/\s/g, "") === line.replace(/\s/g, ""),
  );
  for (let piece of pieces) {
    if (piece === "|") {
      cursor = ++c.measure * bar;
      continue;
    }
    const call = /^chord\((.+)\)(?::(\d+\/\d+\.?))?$/.exec(piece);
    if (call) {
      const duration = call[2] ? fraction(call[2]) : c.unit;
      for (const pitch of chord(call[1], c.key ?? "C", "close"))
        add(label(pitch), cursor, duration);
      cursor += duration;
      continue;
    }
    if (piece.startsWith("[")) {
      let [inside, suffix] = piece.slice(1).split("]");
      let duration = suffix ? fraction(suffix.slice(1)) : null;
      let steps = inside
        .trim()
        .split(/\s+/)
        .map((t) => add(t, cursor, duration));
      cursor += Math.max(...steps);
    } else cursor += add(piece, cursor);
  }
  if (!explicit) c.cursor = cursor;
}
function detachClip(lines, notes, bars = c.bars) {
  patch(lines, c.row, "clip " + c.name + " {");
  lines.splice(
    c.row + 1,
    0,
    "    origin { " + c.generated + " }",
    "    bars " + bars,
    ...notes.map((x) => "    " + noteText(x)),
    "  }",
  );
  selected = -1;
  msg("手編集を保持するため関数との同期を解除しました");
}
function reviseNote(n, next) {
  if (onlyHere || p.overrides) return writeOverrides([n], () => next);
  if (c.generated)
    return edit((lines) =>
      detachClip(
        lines,
        c.notes.map((x) => (x === n ? next : x)).filter(Boolean),
      ),
    );
  if (!n.key) return replace(n.row, next ? noteText(next) : "");
  let changes = c.notes
    .filter((x) => x.row === n.row)
    .map((x) => (x === n ? next : x))
    .filter(Boolean);
  // Preserve the sequential cursor on this line so subsequent notes keep their starts.
  let commands = changes.map((x) => "    " + noteText(x));
  let prior = c.sequences[n.row];
  if (!prior.explicit) {
    let bars = "| ".repeat(prior.bars);
    let advance = Math.round(
      prior.end - (prior.bars ? prior.measure * model.bar : prior.start),
    );
    commands.unshift(
      "    " + bars + (advance > 0 ? "R:" + advance + "/3840" : ""),
    );
  }
  selected = -1;
  edit((lines) => {
    patch(lines, n.row, commands.join("\n").trimStart());
  });
}

function arrangementLine(song, text, row, check) {
  let m;
  if ((m = /^section (\w+) (\d+)bars$/.exec(text))) {
    check(
      !song.sections.some((s) => s.name === m[1]) &&
        +m[2] > 0 &&
        +m[2] <= 10000,
    );
    song.sections.push({ row, name: m[1], bars: +m[2], at: song.bars });
    song.bars += +m[2];
  } else if (
    (m = /^marker (\w+) at (\w+)(\.end)?(?: ([+-]) (\d+)bars)?$/.exec(text))
  ) {
    check(!song.markers.some((t) => t.name === m[1]));
    song.markers.push({
      name: m[1],
      target: m[2],
      end: !!m[3],
      offset: (m[4] === "-" ? -1 : 1) * Number(m[5] ?? 0),
      row,
    });
  } else if ((m = /^region (\w+) \{$/.exec(text)) && !song.current) {
    song.current = { row, name: m[1] };
    song.regions.push(song.current);
  } else if (song.current && (m = /^(from|to) (\w+)$/.exec(text)))
    song.current[m[1]] = m[2];
  else check(false, "構成の記法を確認してください");
}
function arrange(song, bar, check, grid) {
  for (let s of song.sections) {
    s.begin = grid.at(s.at + 1);
    s.stop = grid.at(s.at + s.bars + 1);
  }
  for (let marker of song.markers) {
    let s = song.sections.find((s) => s.name === marker.target);
    check(s, "マーカーの位置が見つかりません");
    marker.tick = grid.at(1 + s.at + (marker.end ? s.bars : 0) + marker.offset);
    check(
      marker.tick >= 0 && marker.tick <= grid.at(song.bars + 1),
      "マーカーの位置が構成範囲外です",
    );
  }
  for (let r of song.regions) {
    r.start = song.markers.find((m) => m.name === r.from)?.tick;
    r.stop = song.markers.find((m) => m.name === r.to)?.tick;
    check(r.start < r.stop, "区間の始点と終点を確認してください");
  }
}
function placement(p, sections, bar, check, grid) {
  let span = p.clip.span ?? p.clip.bars * bar;
  check(span <= p.clip.bars * bar, "span がクリップの長さを超えています");
  let s = p.section && sections.find((s) => s.name === p.section);
  if (p.section) {
    check(s, "セクションが見つかりません　" + p.section);
    p.start = s.begin + (p.offset ?? 0);
    check(p.start >= 0 && p.start < s.stop, "配置位置が範囲外です");
    p.bar = grid.number(p.start);
  } else {
    p.start = grid.at(p.bar) + (p.offset ?? 0);
    if (p.offset) p.bar = grid.number(p.start);
  }
  let available = s ? s.stop - p.start : span;
  let length =
    { trim: Math.min(span, available), stretch: available, loop: available }[
      p.fill
    ] ?? span;
  if (p.scale != null) length = Math.round((length * p.scale) / 100);
  check(length > 0 && p.start + length <= 20000000, "配置が長すぎます");
  p.stop = p.start + length;
  p.factor = p.fill === "stretch" || p.scale != null ? length / span : 1;
  if (p.fill === "loop")
    check(
      Math.ceil(length / span) * p.clip.notes.length <= 100000,
      "反復回数が多すぎます",
    );
}

function captureGroove(clip, bar) {
  const cells = Array.from(
    {
      length: Math.max(
        1,
        Math.min(96, Math.ceil((clip.span ?? clip.bars * bar) / 240)),
      ),
    },
    () => [0, 0],
  );
  for (const n of clip.notes) {
    const slot = Math.round(n.start / 240);
    const cell = cells[slot % cells.length];
    cell[0] += n.start - slot * 240;
    cell[1]++;
  }
  return cells.map(([sum, count]) => (count ? Math.round(sum / count) : 0));
}
function* placedNotes(p, bar, check, index) {
  const feel = typeof FeelModel !== "undefined" && FeelModel.active(p);
  // Stable v1 stream, also used when seeking or rendering individual stems.
  let state = (p.seed ?? 42) >>> 0;
  function jitter(amount) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.round((state / 2147483648 - 1) * amount);
  }
  let span = p.clip.span ?? p.clip.bars * bar;
  for (let n of p.clip.notes) check(n.start < span, "開始がクリップ外です");
  for (let at = p.start; at < p.stop; at += span) {
    for (let i = 0; i < p.clip.notes.length; i++) {
      const n = p.clip.notes[i];
      let local = p.reverse ? Math.max(0, span - n.start - n.len) : n.start;
      if (p.quantize)
        local = Math.min(span - 1, Math.round(local / p.quantize) * p.quantize);

      const g = local;
      if (p.groove && !p.feelMap) {
        const offset = p.groove[Math.round(local / 240) % p.groove.length];
        local = Math.max(
          0,
          Math.min(
            span - 1,
            local + Math.round((offset * (p.blend ?? 70)) / 100),
          ),
        );
      }
      if (!p.bounce && p.swing && p.swing !== 50) {
        const part = local % 960,
          mid = p.swing * 9.6;
        local =
          local -
          part +
          (part < 480
            ? (part * mid) / 480
            : mid + ((part - 480) * (960 - mid)) / 480);
      }
      if (feel) {
        if (at + Math.round(g * p.factor) >= p.stop) continue;
        local += FeelModel.shift(p, n, g, i);
      }
      let start = at + Math.round(local * p.factor);
      if (!feel && start >= p.stop) continue;
      let end = at + Math.round((local + n.len) * p.factor);
      if (!feel && (p.fill === "trim" || p.fill === "loop")) end = Math.min(end, p.stop);
      const pitch =
        (p.invert == null ? n.pitch : 2 * p.invert - n.pitch) +
        (p.transpose ?? 0);
      check(pitch >= 0 && pitch <= 127, "配置の変換で音域を超えました");
      let vel = Math.max(
        1,
        Math.min(127, Math.round((n.vel * (p.velocity ?? 100)) / 100)),
      );

      if (p.scatter) vel = Math.max(1, Math.min(127, vel + FeelModel.scatter(p, i, 1)));
      const adjusted = {
        ...n,
        start,
        pitch,
        vel,
        len: Math.max(1, end - start),
      };
      if (p.timing || p.strength || p.duration) {
        adjusted.offsetMs = (n.offsetMs ?? 0) + jitter(p.scatter ? 0 : p.timing ?? 0);
        adjusted.vel = Math.min(
          127,
          Math.max(1, vel + jitter(p.scatter ? 0 : p.strength ?? 0)),
        );
        adjusted.len = Math.max(
          1,
          Math.round((adjusted.len * (100 + jitter(p.duration ?? 0))) / 100),
        );
        if (!feel && (p.fill === "trim" || p.fill === "loop"))
          adjusted.len = Math.min(adjusted.len, p.stop - start);
      }
      if (feel) FeelModel.bound(adjusted, p, true);
      if (at === p.start) index?.(i, adjusted);
      yield adjusted;
    }
    if (p.fill !== "loop") break;
  }
}

function meterGrid(beats, den, changes) {
  const points = [{ tick: 0, bar: 1, width: (beats * 3840) / den, beats, den }];
  for (const [tick, n, d] of changes) {
    const p = points.at(-1);
    points.push({
      tick,
      bar: p.bar + Math.ceil((tick - p.tick) / p.width),
      width: (n * 3840) / d,
      beats: n,
      den: d,
    });
  }
  function find(k, v) {
    let lo = 0,
      hi = points.length;
    while (lo + 1 < hi) {
      let mid = (lo + hi) >> 1;
      if (points[mid][k] <= v) lo = mid;
      else hi = mid;
    }
    return points[lo];
  }
  function at(bar) {
    const p = find("bar", bar);
    return p.tick + (bar - p.bar) * p.width;
  }
  function number(tick) {
    let p = find("tick", tick);
    return p.bar + (tick - p.tick) / p.width;
  }
  function ruler(max, scale, inset = 275) {
    let labels = [];
    for (let bar = 1; at(bar) < max && bar <= 100000; bar++) {
      const x = at(bar),
        p = find("tick", x);
      const important = p.tick === x;
      if (!important && bar % Math.max(1, Math.ceil(38 / (scale * p.width))))
        continue;
      labels.push(
        '<span style="left:' +
          (inset + x * scale) +
          'px">' +
          bar +
          (important ? "　" + p.beats + "/" + p.den : "") +
          "</span>",
      );
    }
    return '<div class="ruler">' + labels.join("") + "</div>";
  }
  function position(tick) {
    let p = find("tick", tick),
      within = (tick - p.tick) % p.width,
      beat = 3840 / p.den;
    return {
      bar: Math.floor(number(tick)),
      beat: Math.floor(within / beat) + 1,
      tick: within % beat,
    };
  }

  // その小節の何拍目が、曲のどこで始まるか。
  function beatAt(bar, beat) {
    return at(bar) + ((beat - 1) * 3840) / find("bar", bar).den;
  }

  function* beatsBetween(from, to) {
    for (
      let i = points.indexOf(find("tick", from));
      i < points.length && points[i].tick < to;
      i++
    ) {
      const p = points[i],
        step = 3840 / p.den,
        end = Math.min(to, points[i + 1]?.tick ?? to);
      for (
        let n = Math.max(0, Math.ceil((from - p.tick) / step));
        p.tick + n * step < end;
        n++
      )
        yield [p.tick + n * step, n % p.beats === 0];
    }
  }
  return { at, number, ruler, position, beatAt, beatsBetween };
}
function renderTempoPoints(bpm, points, check) {
  const out = [];
  let previous = { tick: 0, us: Math.floor(60000000 / bpm) };
  for (const point of points) {
    if (point.shape && point.tick > previous.tick) {
      const span = point.tick - previous.tick;
      const steps = Math.min(1024, Math.ceil(span / 30));
      check(out.length + steps <= 10000, "テンポ変化が多すぎます");
      for (let i = 1; i < steps; i++) {
        const ratio = i / steps;
        const f =
          point.shape === "curve" ? ratio * ratio * (3 - 2 * ratio) : ratio;
        out.push({
          tick: previous.tick + Math.round(span * ratio),
          us: Math.round(1 / ((1 - f) / previous.us + f / point.us)),
        });
      }
    }
    out.push(point);
    previous = point;
  }
  check(out.length <= 10000, "テンポ変化が多すぎます");
  return out;
}

function localNotes(place, check) {
  const map = new Map(),
    ordinals = new Map();
  const original = place.clip;
  for (const n of original.notes) {
    const id = n.start + ":" + n.pitch;
    const order = ordinals.get(id) ?? 0;
    ordinals.set(id, order + 1);
    const localKey = id + ":" + order;
    map.set(localKey, { ...n, localKey });
  }
  const seen = new Set();
  for (const item of place.overrides ?? []) {
    const [id, value] = item.split("=");
    check(!seen.has(id), "個別変更が重複しています");
    seen.add(id);
    if (value === "-") {
      map.delete(id);
      continue;
    }
    const [
      start,
      pitch,
      len,
      vel,
      offsetMs = map.get(id)?.offsetMs ?? 0,
      cents = map.get(id)?.cents ?? 0,
      played = map.get(id)?.played ?? 0,
    ] = value.split(":").map(Number);
    check(
      Number.isInteger(played) && Math.abs(played) <= 20000000 &&
        start >= 0 &&
        start < 20000000 &&
        pitch >= 0 &&
        pitch <= 127 &&
        len > 0 &&
        len <= 20000000 &&
        vel > 0 &&
        vel <= 127,
      "配置の個別変更を確認してください",
    );
    map.set(id, {
      ...map.get(id),
      start,
      pitch,
      len,
      vel,
      offsetMs,
      cents,
      ...(played || map.get(id)?.played ? { played } : {}),
      key: "override." + id,
      row: place.row,
      localKey: id,
      overridden: true,
      orphaned: !map.has(id) && !id.startsWith("extra"),
    });
  }
  return { ...original, notes: [...map.values()] };
}
function isolatedText(clip, name) {
  return [
    "  clip " + name + " {",
    "    bars " + clip.bars,
    ...(clip.span ? ["    span " + clip.span] : []),
    ...(clip.automation ?? []).map(
      (x) =>
        "    " +
        [
          lanes[x.lane],
          x.tick,
          Math.round(x.value * (x.lane === 4 ? 1 : 100)),
          x.curve,
        ].join(" "),
    ),
    ...clip.notes.map((n) => "    " + noteText(n)),
    "  }",
  ];
}
function overrideText(items, transform, additions = [], place = p) {
  const map = new Map((place.overrides ?? []).map((x) => x.split("=")));
  const encode = (n) =>
    n
      ? [
          n.start,
          n.pitch,
          n.len,
          n.vel,
          n.offsetMs ?? 0,
          ...(n.played ? [n.cents ?? 0, n.played] : n.cents ? [n.cents] : []),
        ].join(":")
      : "-";
  for (const note of items) map.set(note.localKey, encode(transform(note)));
  let serial = 0;
  for (const n of additions) {
    while (map.has("extra" + serial)) serial++;
    map.set("extra" + serial++, encode(n));
  }
  const next = { ...place, overrides: [...map].map(([k, v]) => k + "=" + v) };
  return placeText(next, place.bar);
}
function writeOverrides(items, transform, additions = []) {
  selected = -1;
  return replace(p.row, overrideText(items, transform, additions));
}

function absolutePitch(name) {
  const m = /^([A-G][#b]?)(-?\d+)$/.exec(name);
  if (!m) throw Error("音名とオクターブを確認してください　" + name);
  const pitch = pitchClass(m[1]) + 12 * (+m[2] + 1);
  if (pitch < 0 || pitch > 127) throw Error("音域外です");
  return pitch;
}
function chordDisplay(event, key, mode) {
  if (!event.pitches.length) return "N.C.";
  if (mode === "tones") return event.pitches.map(label).join(" ");
  const symbol = normalizeChord(event.symbol);
  const [, root, rest] =
    /^([A-G][#b]?|[#b]?(?:VII|III|VI|IV|II|V|I|vii|iii|vi|iv|ii|v|i))(.*)$/.exec(
      symbol,
    );
  const pc = chord(symbol.split("/")[0], key, "root")[0] % 12;
  const delta = (pc - pitchClass(key) + 12) % 12;
  const minor =
    (rest.startsWith("m") && !rest.startsWith("maj")) ||
    /^[#b]?[iv]+$/.test(root);
  let suffix = minor ? rest.replace(/^m(?!aj)/, "") : rest;

  if (mode === "symbol") {
    const name = /^[A-G]/.test(root)
      ? root
      : "C Db D Eb E F Gb G Ab A Bb B".split(" ")[pc];
    return name + (minor ? "m" : "") + suffix;
  }
  if (mode === "number")
    return (
      ["1", "b2", "2", "b3", "3", "4", "#4", "5", "b6", "6", "b7", "7"][delta] +
      (minor ? "m" : "") +
      suffix
    );
  const roman = [
    "I",
    "bII",
    "II",
    "bIII",
    "III",
    "IV",
    "#IV",
    "V",
    "bVI",
    "VI",
    "bVII",
    "VII",
  ][delta];
  return (minor ? roman.toLowerCase() : roman) + suffix;
}
function voiceEvents(t, bar, check) {
  for (let event of t.harmony) {
    const override = t.manual?.get(1 + Math.floor(event.start / bar));
    if (override) event.pitches = override.slice();
    if (!t.range) continue;
    const [low, high] = t.range;
    event.pitches = event.pitches
      .map((n) => {
        if (!override) {
          while (n < low) n += 12;
          while (n > high) n -= 12;
        }
        check(n >= low && n <= high, "伴奏を指定音域に収められません");
        return n;
      })
      .sort((a, b) => a - b);
  }
}

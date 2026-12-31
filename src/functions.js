// Score expressions are evaluated in a bounded interpreter. No dynamic JS or host access.
function scoreFunctions(validate) {
  let diagnosticRow;
  function check(ok, msg) {
    validate(ok, msg, diagnosticRow);
  }
  const records = new Map(),
    defs = new Map(),
    globals = new Map();
  let fuel = 100000,
    depth = 0;

  let checking = false;
  const unknown = { type: "?" };
  function abstract(type) {
    if (!type) return unknown;
    if (type === "List" || type === "Chord")
      return [type === "Chord" ? abstract("Pitch") : unknown];
    return { type: ["Int", "Float"].includes(type) ? "Number" : type, n: 1 };
  }
  function staticCall(name, args, kw) {
    const def = defs.get(name),
      fields = records.get(name);
    if (def || fields) {
      const params = def?.params ?? fields;
      check(
        args.length + kw.size === params.length,
        "引数の数を確認してください　" + name,
      );
      params.forEach(([k, type], i) => {
        const value = args[i] ?? kw.get(k);
        check(
          value && compatible(value, type),
          "引数の型を確認してください　" + k,
        );
      });
      return abstract(def ? def.type : name);
    }
    if (["sequence", "parallel", "event", "rest"].includes(name)) {
      const value = args[0];
      if (name === "event")
        check(
          value && (compatible(value, "Pitch") || compatible(value, "Chord")),
          "event の音高を確認してください",
        );
      if (name === "rest")
        check(
          value && compatible(value, "Int"),
          "休符の時間単位を確認してください",
        );
      if (name === "event")
        for (const x of [...args.slice(1), ...kw.values()])
          check(compatible(x, "Int"), "音価と強さには整数を指定してください");
      return abstract("Clip");
    }
    if (name === "range") return [abstract("Number")];
    if (name === "map" || name === "filter") return [unknown];
    if (["random", "length"].includes(name)) return abstract("Number");
    check(
      ["min", "max", "clamp", "sin", "cos", "abs", "round"].includes(name),
      "関数が見つかりません　" + name,
    );
    const known = args.filter((v) => v !== unknown);
    check(
      known.every((v) => v.type === known[0].type),
      "引数の単位を確認してください",
    );
    return known[0] ?? unknown;
  }
  function verify() {
    if (current) return false;
    checking = true;
    try {
      for (const [name, def] of defs) {
        if (def.checked) continue;
        const env = new Map(globals);
        const valid = (t) =>
          !t ||
          [
            "Bool",
            "String",
            "Pitch",
            "Number",
            "Int",
            "Float",
            "List",
            "Chord",
            "Function",
            "Clip",
            "Interval",
            "Time",
            "Gain",
            "Frequency",
          ].includes(t) ||
          records.has(t) ||
          globals.get(t)?.type === "Enum";
        check(
          valid(def.type) &&
            def.params.every(
              ([k, t, ...extra]) => k && !extra.length && valid(t),
            ) &&
            new Set(def.params.map((x) => x[0])).size === def.params.length,
          "関数の引数または戻り値の型を確認してください　" + name,
        );
        for (const [k, type] of def.params) env.set(k, abstract(type));
        let returned = false;
        diagnosticRow = def.row;
        for (const [idx, line] of def.body.entries()) {
          diagnosticRow = def.rows[idx];
          if (line === "}") continue;
          if (line.startsWith("return ")) {
            returned = true;
            check(
              compatible(evaluate(line.slice(7), env), def.type),
              "戻り値の型を確認してください　" + name,
            );
            continue;
          }
          const assign = /^(?:let )?(\w+)\s*=\s*(.+)$/.exec(line);
          if (assign) {
            env.set(assign[1], evaluate(assign[2], env));
            continue;
          }
          const each = /^for (\w+) in (.+)\s*\{$/.exec(line);
          if (each) {
            const list = evaluate(each[2], env);
            check(
              Array.isArray(list) || list === unknown,
              "for にはリストが必要です",
            );
            env.set(each[1], list[0] ?? unknown);
            continue;
          }
          const condition = /^(?:if|while) (.+)\s*\{$/.exec(line);
          check(
            condition && compatible(evaluate(condition[1], env), "Bool"),
            "条件には真偽値が必要です",
          );
        }
        check(returned, "戻り値がありません　" + name);
        def.checked = true;
      }
      return true;
    } finally {
      checking = false;
      diagnosticRow = undefined;
    }
  }
  function spend() {
    check(--fuel >= 0, "関数の評価上限です。反復と再帰を確認してください");
  }
  function scalar(n, type = "Number") {
    check(Number.isFinite(n) && Math.abs(n) < 1e12, "計算結果が範囲外です");
    return { n, type };
  }
  function compatible(value, type) {
    if (
      checking &&
      (value === unknown ||
        (type === "Chord" &&
          Array.isArray(value) &&
          value.every((x) => x === unknown || x.type === "Pitch")))
    )
      return true;
    return (
      !type ||
      (type === "List" && Array.isArray(value)) ||
      type === value.type ||
      (type === "Float" && value.type === "Number") ||
      (type === "Int" &&
        Number.isInteger(value.n) &&
        value.type === "Number") ||
      (type === "Chord" &&
        Array.isArray(value) &&
        value.every((x) => x.type === "Pitch")) ||
      (type === "Clip" && Array.isArray(value))
    );
  }
  const ops = {
    "==": 1,
    "!=": 1,
    "<": 1,
    ">": 1,
    ">=": 1,
    "<=": 1,
    "+": 2,
    "-": 2,
    "*": 3,
    "/": 3,
    "%": 3,
  };
  function binary(a, op, b) {
    if (checking && (a === unknown || b === unknown)) return unknown;
    if (op === "+" && Array.isArray(a) && Array.isArray(b)) {
      check(a.length + b.length <= 4096, "リストが長すぎます");
      fuel -= a.length + b.length;
      spend();
      return a.concat(b);
    }
    check(a.type && b.type, "数値または単位付きの値が必要です");
    const x = checking ? 1 : a.n,
      y = checking ? 1 : b.n;
    if (ops[op] === 1) {
      check(a.type === b.type, "比較する単位が違います");
      return scalar(
        +{
          "==": x === y,
          "!=": x !== y,
          "<": x < y,
          ">": x > y,
          "<=": x <= y,
          ">=": x >= y,
        }[op],
        "Bool",
      );
    }
    if (op === "+" || op === "-") {
      let type = a.type;
      if (type === "Pitch" && b.type === "Pitch" && op === "-")
        type = "Interval";
      else
        check(
          (type === "Pitch" && b.type === "Interval") ||
            (type === b.type && type !== "Pitch"),
          "加減算の単位が一致しません",
        );
      return scalar(op === "+" ? x + y : x - y, type);
    }
    check(
      b.type === "Number" || (op === "*" && a.type === "Number"),
      "倍率は数値で指定してください",
    );
    return scalar(
      op === "*" ? x * y : op === "/" ? x / y : x % y,
      a.type === "Number" ? b.type : a.type,
    );
  }
  function evaluate(code, env = globals) {
    spend();
    check(
      code.length <= 8192 && ++depth <= 48,
      "式の長さまたは呼び出し階層が上限を超えています",
    );
    const tokens =
      code.match(
        /"(?:\\.|[^"\\])*"|[A-G][#b]?-?\d+\b|\d+(?:\.\d+)?(?:st|ms|Hz|dB)?|[A-Za-z_]\w*|==|!=|>=|<=|[^\s]/g,
      ) ?? [];
    let i = 0,
      nesting = 0;
    function take(c) {
      if (tokens[i] === c) {
        i++;
        return true;
      }
      return false;
    }
    function need(c) {
      check(take(c), c + " が必要です");
    }
    function args(end) {
      const values = [],
        kw = new Map();
      if (!take(end)) {
        do {
          if (tokens[i + 1] === "=") {
            const name = tokens[i];
            i += 2;
            check(!kw.has(name), "名前付き引数が重複しています　" + name);
            kw.set(name, expr());
          } else values.push(expr());
        } while (take(","));
        need(end);
      }
      return [values, kw];
    }
    function atom() {
      if (take("|")) {
        const param = tokens[i++];
        check(/^[a-zA-Z_]\w*$/.test(param));
        need("|");
        const begin = i;
        let level = 0;
        while (i < tokens.length) {
          const token = tokens[i];
          if (!level && [",", "]", ")"].includes(token)) break;
          if (token === "[" || token === "(") level++;
          if (token === "]" || token === ")") level--;
          i++;
        }
        check(begin < i);
        fuel -= env.size + i - begin;
        spend();
        return {
          type: "Function",
          param,
          body: tokens.slice(begin, i).join(" "),
          scope: new Map(env),
        };
      }
      if (take("(")) {
        const v = expr();
        need(")");
        return v;
      }
      if (take("[")) return args("]")[0];
      if (take("-")) {
        let v = expr(4);
        return checking ? v : scalar(-v.n, v.type);
      }
      const token = tokens[i++];
      check(token, "式が途中です");
      if (token.startsWith('"'))
        return { type: "String", n: JSON.parse(token) };
      const pitch = /^([A-G][#b]?)(-?\d+)$/.exec(token);
      if (pitch)
        return scalar((+pitch[2] + 1) * 12 + pitchClass(pitch[1]), "Pitch");
      const number = /^(\d+(?:\.\d+)?)(st|ms|Hz|dB)?$/.exec(token);
      if (number)
        return scalar(
          +number[1],
          { st: "Interval", ms: "Time", Hz: "Frequency", dB: "Gain" }[
            number[2]
          ],
        );
      if (token === "true" || token === "false")
        return scalar(Number(token === "true"), "Bool");
      if (take("(")) {
        const [a, k] = args(")");
        if (checking)
          return env.get(token)?.type === "Function"
            ? unknown
            : staticCall(token, a, k);
        return env.get(token)?.type === "Function"
          ? invoke(env.get(token), a, k)
          : call(token, a, k);
      }
      if (defs.has(token)) return { type: "Function", name: token };
      check(env.has(token), "未定義の変数　" + token);
      return env.get(token);
    }
    function expr(min = 1) {
      spend();
      check(++nesting <= 64, "式の入れ子が深すぎます");
      let x = atom();
      while (tokens[i] === "[" || tokens[i] === ".") {
        if (take(".")) {
          const key = tokens[i++];
          if (checking && x === unknown) continue;
          if (checking && records.has(x.type)) {
            const field = records.get(x.type).find(([k]) => k === key);
            check(field, "フィールドがありません　" + key);
            x = abstract(field[1]);
            continue;
          }
          check(x.fields?.has(key), "フィールドがありません　" + key);
          x = x.fields.get(key);
          continue;
        }
        need("[");
        let k = expr();
        need("]");
        if (checking) {
          check(Array.isArray(x) || x === unknown, "リストが必要です");
          x = x[0] ?? unknown;
          continue;
        }
        check(
          Array.isArray(x) &&
            Number.isInteger(k.n) &&
            k.n >= 0 &&
            k.n < x.length,
          "リストの範囲外です",
        );
        x = x[k.n];
      }
      while (Object.hasOwn(ops, tokens[i]) && ops[tokens[i]] >= min) {
        let op = tokens[i++];
        x = binary(x, op, expr(ops[op] + 1));
      }
      nesting--;
      return x;
    }
    const value = expr();
    check(i === tokens.length, "式を確認してください　" + code);
    depth--;
    return value;
  }
  function invoke(fn, args, kw) {
    if (!fn.scope) return call(fn.name, args, kw);
    check(args.length === 1 && !kw.size, "ラムダの引数は1個です");
    fuel -= fn.scope.size;
    spend();
    return evaluate(fn.body, new Map(fn.scope).set(fn.param, args[0]));
  }
  function call(name, args, kw) {
    if (records.has(name)) {
      const layout = records.get(name);
      check(args.length + kw.size === layout.length);
      const fields = new Map();
      layout.forEach(([k, type], i) => {
        const val = args[i] ?? kw.get(k);
        check(
          val && compatible(val, type),
          "フィールドの型を確認してください　" + k,
        );
        fields.set(k, val);
      });
      return { type: name, fields };
    }
    if (["event", "rest", "sequence", "parallel"].includes(name)) {
      const integer = (v, min, max) => {
        check(
          compatible(v, "Int") && v.n >= min && v.n <= max,
          "長さ・強さの範囲を確認してください",
        );
        return v.n;
      };
      if (name === "rest") {
        check(!kw.size && args.length === 1);
        return {
          type: "Clip",
          duration: integer(args[0], 1, 47185920),
          events: [],
        };
      }
      if (name === "event") {
        check(
          args.length >= 1 &&
            args.length <= 3 &&
            [...kw.keys()].every((k) => k === "ticks" || k === "velocity"),
        );
        const duration = integer(
            args[1] ?? kw.get("ticks") ?? scalar(480),
            1,
            47185920,
          ),
          vel = integer(args[2] ?? kw.get("velocity") ?? scalar(96), 1, 127);
        const chord = [].concat(args[0]);
        check(
          chord.length > 0 &&
            chord.length <= 1024 &&
            compatible(chord, "Chord"),
          "event は音高かコードを受け取ります",
        );
        fuel -= chord.length;
        spend();
        return {
          type: "Clip",
          duration,
          events: chord.map((p) => ({
            pitch: p.n,
            len: duration,
            start: 0,
            vel,
          })),
        };
      }
      check(!kw.size);
      const items =
        args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
      let duration = 0;
      const events = [];
      for (const item of items) {
        spend();
        const part =
          item.type === "Clip" ? item : call("event", [item], new Map());
        const offset = name === "parallel" ? 0 : duration;
        check(
          events.length + part.events.length <= 1024,
          "生成音は1024個までです",
        );
        for (const e of part.events) {
          spend();
          events.push({ ...e, start: e.start + offset });
        }
        duration = Math.max(duration, offset + part.duration);
        check(duration <= 47185920);
      }
      return { type: "Clip", duration, events };
    }
    if (name === "length") {
      check(Array.isArray(args[0]));
      return scalar(args[0].length);
    }
    if (name === "range") {
      const stop = args[0]?.n;
      check(
        Number.isInteger(stop) && stop >= 0 && stop <= 4096,
        "range の上限は4096です",
      );
      fuel -= stop;
      spend();
      return Array.from({ length: stop }, (_, i) => scalar(i));
    }
    if (name === "random") {
      let seed = kw.get("seed")?.n ?? args[0]?.n;
      check(Number.isInteger(seed), "乱数には整数の seed が必要です");
      let n = (seed + 0x6d2b79f5) | 0;
      n = Math.imul(n ^ (n >>> 15), n | 1);
      n ^= n + Math.imul(n ^ (n >>> 7), n | 61);
      return scalar(((n ^ (n >>> 14)) >>> 0) / 4294967296);
    }
    if (["map", "filter"].includes(name)) {
      const [items, fn] = args;
      check(
        Array.isArray(items) && fn?.type === "Function",
        "リストと関数名を指定してください",
      );
      return items[name]((x) => {
        spend();
        const value = invoke(fn, [x], new Map());
        if (name === "map") return value;
        check(value.type === "Bool", "filter の条件が真偽値ではありません");
        return !!value.n;
      });
    }
    if (["min", "max", "clamp", "sin", "cos", "abs", "round"].includes(name)) {
      check(
        args.length && args.every((v) => v.type === args[0].type),
        "引数の単位を確認してください",
      );
      const values = args.map((x) => x.n);
      return scalar(
        name === "clamp"
          ? Math.min(values[2], Math.max(values[1], values[0]))
          : Math[name](...values),
        args[0].type,
      );
    }
    const def = defs.get(name);
    check(def, "関数が見つかりません　" + name);
    const env = new Map(globals);
    check(
      args.length + kw.size === def.params.length,
      "引数の数を確認してください　" + name,
    );
    def.params.forEach(([k, type], i) => {
      const value = args[i] ?? kw.get(k);
      check(
        value && compatible(value, type),
        "引数の型を確認してください　" + k,
      );
      env.set(k, value);
    });
    function execute(start, end) {
      for (let i = start; i < end; i++) {
        spend();
        const line = def.body[i];
        if (line.startsWith("return ")) return evaluate(line.slice(7), env);
        let m = /^(?:let )?(\w+)\s*=\s*(.+)$/.exec(line);
        if (m) {
          env.set(m[1], evaluate(m[2], env));
          continue;
        }
        m = /^(if|while|for) (.+)\s*\{$/.exec(line);
        check(m, "関数内の文を確認してください　" + line);
        let close = i + 1,
          n = 1;
        for (; close < end; close++) {
          if (def.body[close].endsWith("{")) n++;
          if (def.body[close] === "}" && !--n) break;
        }
        check(close < end, "関数の閉じ括弧が不足しています");
        if (m[1] === "for") {
          const match = /^(\w+) in (.+)$/.exec(m[2]);
          check(match, "for の条件を確認してください");
          const values = evaluate(match[2], env);
          check(Array.isArray(values), "for にはリストが必要です");
          for (const row of values) {
            spend();
            env.set(match[1], row);
            const v = execute(i + 1, close);
            if (v) return v;
          }
        } else
          while (evaluate(m[2], env).n) {
            const v = execute(i + 1, close);
            if (v) return v;
            if (m[1] === "if") break;
          }
        i = close;
      }
    }
    const result = execute(0, def.body.length);
    check(
      result && compatible(result, def.type),
      "戻り値の型を確認してください　" + name,
    );
    return result;
  }
  let current = null,
    braces = 0;
  function consume(line, row) {
    if (current) {
      if (line.endsWith("{")) braces++;
      if (line === "}" && --braces === 0) current = null;
      else {
        current.body.push(line);
        current.rows.push(row);
      }
      return true;
    }
    const decl = /^(struct|enum) (\w+)\s*\{([^}]+)\}$/.exec(line);
    if (decl) {
      const [, kind, name, body] = decl;
      check(
        !records.has(name) &&
          !globals.has(name) &&
          !defs.has(name) &&
          ![
            "Bool",
            "String",
            "Pitch",
            "Int",
            "Float",
            "Number",
            "Function",
            "Clip",
            "List",
            "Chord",
          ].includes(name),
      );
      const fields = body.split(",").map((x) => x.trim().split(/\s*:\s*/));
      check(
        new Set(fields.map((x) => x[0])).size === fields.length &&
          fields.every(
            (x) =>
              x.length === (kind === "enum" ? 1 : 2) &&
              x.every((v) => /^[A-Za-z_]\w*$/.test(v)),
          ),
        "型の定義を確認してください",
      );
      if (kind === "struct") records.set(name, fields);
      else
        globals.set(name, {
          type: "Enum",
          fields: new Map(fields.map(([key], i) => [key, scalar(i, name)])),
        });
      return true;
    }
    let m = /^fn (\w+)\s*\(([^)]*)\)\s*(?:->\s*(\w+)\s*)?\{$/.exec(line);
    if (m) {
      check(
        !defs.has(m[1]) && !globals.has(m[1]) && !records.has(m[1]),
        "関数名が重複しています",
      );
      current = {
        params: m[2].trim()
          ? m[2].split(",").map((s) => s.trim().split(/\s*:\s*/))
          : [],
        type: m[3],
        body: [],
        row,
        rows: [],
      };
      defs.set(m[1], current);
      braces = 1;
      return true;
    }
    m = /^let (\w+)\s*=\s*(.+)$/.exec(line);
    if (m) {
      verify();
      check(
        !globals.has(m[1]) && !defs.has(m[1]) && !records.has(m[1]),
        "定義が重複しています　" + m[1],
      );
      globals.set(m[1], evaluate(m[2]));
      return true;
    }
    return false;
  }
  function expand(code) {
    verify();
    const result = evaluate(code);
    const notes = [];
    let duration = 0;
    function visit(v) {
      if (v.type === "Clip") {
        duration = Math.max(duration, v.duration);
        for (const e of v.events) {
          spend();
          notes.push(e);
        }
        return;
      }
      spend();
      if (Array.isArray(v)) {
        for (let x of v) visit(x);
        return;
      }
      check(
        v.type === "Pitch" && Number.isInteger(v.n) && v.n >= 0 && v.n < 128,
        "クリップの戻り値は音高または音高リストにしてください",
      );
      notes.push({ pitch: v.n, start: 0, len: 480, vel: 96 });
      duration = Math.max(duration, 480);
    }
    visit(result);
    check(
      notes.length > 0 && notes.length <= 1024,
      "クリップの音数を確認してください",
    );
    check(
      notes.every(
        (e) => Number.isInteger(e.pitch) && e.pitch >= 0 && e.pitch < 128,
      ),
      "生成音が音域外です",
    );
    return { notes, duration };
  }
  return { consume, expand, done: verify };
}

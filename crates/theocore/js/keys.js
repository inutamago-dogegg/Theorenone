const named = /^(Space|Enter|Tab|Escape|Delete|Backspace|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right)$/;
const fn = /^F(?:[1-9]|1\d|2[0-4])$/;
const editing = new Set(["Mod+A", "Mod+C", "Mod+V", "Mod+X", "Mod+Z", "Mod+Y", "Mod+Shift+Z"]);

// 日本語入力がオンの時は、変換していなくても 229 が届く。
export function chord(event, platform) {
  const { key = "", code = "", ctrlKey: ctrl, metaKey: meta, altKey: alt, shiftKey: shift } = event;
  const mac = platform === "Mac";
  const mod = mac ? meta : ctrl;
  if (event.isComposing || (event.keyCode === 229 && !mod) || (mac ? ctrl : meta)) return null;
  if (/^(Control|Meta|Alt|Shift|AltGraph|OS)$/.test(key)) return null;
  const letter = /^[a-zA-Z]$/.test(key);
  const digit = /^\d$/.test(key) && (code === "Digit" + key || code === "Numpad" + key);
  if (ctrl && alt && [...key].length === 1 && !letter && !digit) return null;
  let name = key;
  if (letter && !(mac && alt && code.startsWith("Key"))) name = key.toUpperCase();
  else if (/^Key[A-Z]$|^Digit\d$/.test(code)) name = code.slice(-1);
  else if (key === " ") name = "Space";
  else if (/^Arrow(Up|Down|Left|Right)$/.test(key)) name = key.slice(5);
  const symbol = [...name].length === 1 && !/[A-Za-z0-9\s\p{Cc}]/u.test(name);
  if (!symbol && !named.test(name) && !fn.test(name) && !/^[A-Z0-9]$/.test(name)) return null;
  return (mod ? "Mod+" : "") + (alt ? "Alt+" : "") + (shift && !symbol ? "Shift+" : "") + name;
}

// 渡された場面だけを手前から探す。
export function find(all, key, scopes, focus, platform, delegate = true) {
  if (!key) return null;
  if (focus === "control" && (key === "Backspace" || key === "Shift+Backspace")) return null;
  if (focus === "text") {
    if (key === "Shift+F10") return null;
    if (delegate && editing.has(key)) return null;
    if (!key.startsWith("Mod+") && !(platform !== "Mac" && key.startsWith("Alt+"))
        && !fn.test(key.split("+").at(-1))) return null;
  }
  for (const scope of scopes) {
    const row = all.find(r => (scope === "global" ? !r.scopes.length : r.scopes.includes(scope))
      && r.keys.some(k => k.key === key));
    if (row) return row.id;
  }
  return null;
}

// キーを受け取る場所を判定する。
export function focus(element) {
  if (!element) return "open";
  const tag = element.tagName?.toLowerCase();
  if (tag === "input" || tag === "textarea") {
    if (tag === "input" && !/^(text|search|email|password|tel|url|number|date|datetime-local|month|time|week)$/.test(element.type || "text"))
      return "control";
    return element.readOnly || element.disabled ? "open" : "text";
  }
  if (element.isContentEditable) return "text";
  if (tag === "button" || tag === "select" || element.closest?.("button, select")) return "control";
  return "open";
}

// 正規化したキーを画面用の表記にする。
export function label(key, platform) {
  if (platform !== "Mac") return key.replace("Mod+", "Ctrl+");
  const name = key.replace(/^(Mod\+)?(Alt\+)?(Shift\+)?/, "");
  return (key.includes("Alt+") ? "⌥" : "") + (key.includes("Shift+") ? "⇧" : "")
    + (key.includes("Mod+") ? "⌘" : "") + (name === "Backspace" ? "⌫" : name === "Delete" ? "⌦" : name);
}

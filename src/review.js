function mapPosition(before, after, at) {
  const region = before.arrangement.sections.find(
    (s) => at >= s.begin && at < s.stop,
  );
  if (!region) return Math.min(at, after.plan.end);
  const dest = after.arrangement.sections.find((s) => s.name === region.name);
  if (!dest) return Math.min(region.begin, after.plan.end);
  return dest.begin + Math.min(at - region.begin, dest.stop - dest.begin - 1);
}
function proposalSummary() {
  if (!review) return;
  const base = parse(original),
    candidate = parse(src);
  const display = $("changes");
  let heading = document.createElement("div");
  heading.className = "proposalHeader";
  const count = review.active.filter(Boolean).length;
  let total = document.createElement("strong");
  total.textContent = "変更 " + count + " / " + review.active.length + " 件　";
  heading.append(total);
  function button(name, fn) {
    let b = document.createElement("button");
    b.textContent = name;
    b.onclick = fn;
    heading.append(b);
    return b;
  }
  const dialog = $("studio");
  if (review.options) {
    const menu = document.createElement("select");
    menu.id = "variant";
    review.options.forEach((opt, i) => menu.add(new Option(opt.name, i)));
    menu.selectedIndex = review.choice;
    menu.disabled = src !== review.expected;
    menu.onchange = () => {
      try {
        const index = menu.selectedIndex,
          option = review.options[index];
        const active = option.active ?? option.changes.map(() => true);
        const edits = option.changes.filter((_, i) => active[i]);
        const next = edits.length
          ? compileChanges(original, edits).result
          : original;
        if (showA) compare(false);
        if (!update(next)) throw Error("候補を開けません");
        review.options[review.choice].active = review.active.slice();
        Object.assign(review, {
          choice: index,
          changes: option.changes,
          active: active.slice(),
          expected: next,
        });
        persist();
        controlPanel();
      } catch (e) {
        menu.selectedIndex = review.choice;
        notice(e.message);
      }
    };
    heading.append(menu);
  }
  if (review.changes.some((c) => c.group))
    heading.append("同じグループは依存するため一括で切り替えます。");
  button("全画面", () => dialog.classList.toggle("reviewWide"));
  button("A 原案", () => compare(true));
  button("B 選択案", () => compare(false));
  button("再生 / 停止", () => (playing ? stop() : start()));
  button("選択案を採用", () => {
    finish(true);
    if (original === null) dialog.close();
  });
  button("破棄", () => {
    finish(false);
    dialog.close();
  });
  for (const flag of [true, false]) {
    let b = button(flag ? "すべて含める" : "すべて除外", () => {
      try {
        const next = flag
          ? compileChanges(original, review.changes).result
          : original;
        if (showA) compare(false);
        if (update(next)) {
          review.active.fill(flag);
          review.expected = next;
          persist();
          controlPanel();
        }
      } catch (e) {
        notice(e.message);
      }
    });
    b.disabled = src !== review.expected;
  }
  const blocks = document.createElement("div");
  blocks.className = "sectionDiff";
  const all = new Set(
    [...base.arrangement.sections, ...candidate.arrangement.sections].map(
      (x) => x.name,
    ),
  );
  for (let name of all) {
    const a = base.arrangement.sections.find((s) => s.name === name),
      b = candidate.arrangement.sections.find((s) => s.name === name);
    const btn = document.createElement("button");
    btn.textContent =
      (a
        ? b
          ? a.at === b.at && a.bars === b.bars
            ? ""
            : "↔ "
          : "− "
        : "＋ ") +
      name +
      "　" +
      (a ? a.at + 1 : "—") +
      " → " +
      (b ? b.at + 1 : "—");
    btn.onclick = () => {
      if (!a) compare(false);
      if (!b) compare(true);
      seek((showA ? a : b).begin);
    };
    blocks.append(btn);
  }
  heading.append(blocks);
  const impacted = document.createElement("div");
  for (const [i, t] of candidate.tracks.entries()) {
    const old = base.tracks.find((x) => x.name === t.name);
    const different =
      !old ||
      base.lines.slice(old.row, old.end + 1).join("\n") !==
        candidate.lines.slice(t.row, t.end + 1).join("\n");
    const linked =
      old && JSON.stringify(t.harmony) !== JSON.stringify(old.harmony);
    if (!different && !linked) continue;
    let b = document.createElement("button");
    b.style.borderLeft = "5px solid " + color(i);
    b.textContent =
      (old ? (different ? "↔ " : "追従 ") : "＋ ") +
      t.name +
      (t.follow ? " ／ " + t.follow : "");
    b.onclick = () => {
      if (showA) compare(false);
      select(i, 0);
    };
    impacted.append(b);
  }
  heading.append(impacted);
  display.before(heading);
}

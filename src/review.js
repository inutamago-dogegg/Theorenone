function mapPosition(before, after, at) {
  const region = before.arrangement.sections.find(
    (s) => at >= s.begin && at < s.stop,
  );
  if (!region) return Math.min(at, after.plan.end);
  const dest = after.arrangement.sections.find((s) => s.name === region.name);
  if (!dest) return Math.min(region.begin, after.plan.end);
  return dest.begin + Math.min(at - region.begin, dest.stop - dest.begin - 1);
}
function optionSummary(option) {
  if (option?.summary) return String(option.summary);
  return [...new Set(option?.changes.map(c => c.purpose).filter(Boolean))].join("、");
}
// Say before accepting which existing parts change and how, apart from new ones.
// 案が触る所を、テキストの行番号ではなくパートとクリップの名前で示す。
function changePlace(change) {
  const added = change.after.join("\n").match(/^\s*track (\S+)/m);
  if (added) return trackLabelFor(added[1]);
  const base = parse(original), row = change.line-1;
  const track = base.tracks.find(t => row >= t.row && row <= t.end);
  const clip = track?.clips.find(c => row >= c.row && row <= c.end);
  return track ? trackLabel(track)+(clip ? "　"+clip.name : "") : "曲全体";
}
function changedBars(base, proposal, name) {
  const [before,after] = [base,proposal].map(song => {
    const i = song.tracks.findIndex(t => t.name === name);
    return new Map(song.plan.notes.filter(n => n.track === i)
      .map(n => [[n.start,n.len,n.pitch,n.vel,n.offsetMs].join(),Math.floor(song.grid.number(n.start))]));
  });
  const bars = new Set();
  for (const [a,b] of [[before,after],[after,before]])
    for (const [key,bar] of a) if (!b.has(key)) bars.add(bar);
  const runs = [];
  for (const bar of [...bars].sort((a,b)=>a-b))
    if (runs.at(-1)?.[1] === bar-1) runs.at(-1)[1] = bar;
    else runs.push([bar,bar]);
  return runs.length ? " "+runs.map(([a,b]) => a === b ? a : a+"〜"+b).join("、")+(bars.size === 1 ? "小節目" : "小節") : "";
}
function trackSound(song, t) {
  return [
    ["音色",[t.voice, t.vst, t.instrument == null ? null : song.lines[t.instrument]]],
    ["音量・効果",[t.gain, t.pan, t.mute, t.solo, t.fx && {...t.fx, row:0}, t.tone && {...t.tone, row:0}]],
  ];
}
function trackChanges(base, proposal) {
  const added = [], changed = [], gone = [], same = [];
  const tracks = new Map([...base.tracks, ...proposal.tracks].map(t => [t.name,t]));
  function content(song) {
    const notes = song.tracks.map(() => []);
    for (const n of song.plan.notes)
      notes[n.track].push([n.start, n.len, n.pitch, n.vel, n.offsetMs]);
    return new Map(song.tracks.map((t, i) => [t.name, [
      ["音符",[t.harmony, notes[i]]],
      ...trackSound(song,t),
      ["",song.lines.slice(t.row, t.end + 1)],
    ].map(([label,value]) => [label,JSON.stringify(value)])]));
  }
  const before = content(base), after = content(proposal);
  for (const [name,track] of tracks) {
    const old = before.get(name), next = after.get(name), label = trackLabel(track);
    if (!old) added.push(label+changedBars(base,proposal,name));
    else if (!next) gone.push(label);
    else {
      const parts = old.filter(([,value],i) => value !== next[i][1]).map(([kind]) => kind);
      const kinds = parts.filter(Boolean).join("と");
      if (parts.length) changed.push(label + (kinds && "（" + kinds + "）") + changedBars(base,proposal,name));
      else same.push(label);
    }
  }
  return [["足すパート",added],["変わるパート",changed],["消えるパート",gone],["そのまま",same]]
    .filter(([,names]) => names.length).map(([label,names]) => label + "　" + names.join("、")).join("\n");
}
// 案が動かしたつまみに、変わった音符と同じ枠を付ける。
function markMoved() {
  if (original !== null) comparisonPlace();
  const other = original !== null && comparisonCache.song.tracks.find(t => t.name === tr.name);
  const values = t => ({gain:t.gain,pan:t.pan,lowpass:t.fx?.lowpass ?? 22000,drive:t.fx?.drive ?? 0,send:t.fx?.send ?? 0,
    delay:t.fx?.delay ?? 0,space:t.fx?.space ?? "",
    ...Object.fromEntries(["eqLow","eqMid","eqHigh","compressThreshold","compressRatio","compressAttack","compressRelease","compressMakeup"]
      .map((id,i) => [id,(t.tone ? [...t.tone.eq,t.tone.threshold,t.tone.ratio,t.tone.attack,t.tone.release,t.tone.makeup] : [0,0,0,-18,1,10,120,0])[i]]))});
  const now = values(tr), then = other && values(other);
  for (const id of Object.keys(now))
    ($(id) ?? $(id+"Value"))?.closest(".effectRow,.fader")?.classList.toggle("moved",!!then && now[id] !== then[id]);
}
// 届いた案は、足したパートか変わった所を開いて見せる。すぐ聴いて、手でも直せるように。
function showProposed() {
  const prior = parse(original), before = new Map(prior.tracks.map(t => [t.name,t]));
  const sound = n => [n.start,n.len,n.pitch,n.vel,n.offsetMs].join();
  const news = model.tracks.flatMap((t,i) => {
    const old = new Set((before.get(t.name)?.performance ?? []).map(sound));
    const fresh = (t.performance ?? []).filter(n => !old.has(sound(n))), at = Math.min(...fresh.map(n => n.start));
    return Number.isFinite(at) ? [{i,at,fresh,added:!before.has(t.name)}] : [];
  });
  const found = news.find(x => x.i === ti) ?? news.find(x => x.added) ?? news[0];
  if (!found) {
    // 音色や効果だけの案は、位置はそのままで直したパートと効果を開く。
    const heard = (song,t) => JSON.stringify(trackSound(song,t));
    const shaped = t => JSON.stringify(trackSound(prior,before.get(t.name))[1][1].slice(4)) !== JSON.stringify(trackSound(model,t)[1][1].slice(4));
    const other = t => before.has(t.name) && heard(prior,before.get(t.name)) !== heard(model,t);
    const here = other(model.tracks[ti]), i = here ? ti : model.tracks.findIndex(other);
    if (i < 0) return;
    if (!here) {
      review.from ??= [tr.name,pi];
      select(i,Math.max(0,model.tracks[i].places.findIndex(q => q.start <= tick && tick < q.stop)),true);
    }
    // 動いたつまみを見せる。捨てたら、開く前の画面に戻る。
    if (shaped(model.tracks[i]) && !liveEffects.visible()) {
      review.effects = true;
      fxPanel();
    }
    return;
  }
  const j = model.tracks[found.i].places.findIndex(q => q.start <= found.at && found.at < q.stop);
  if (j < 0) return;
  if (review.effects) { liveEffects.close(); review.effects = false; }
  review.from ??= [tr.name,pi];
  select(found.i,j,true);
  $("roll").scrollLeft = Math.max(0,Math.floor((found.at-p.start)/model.bar)*model.bar/p.factor/960*zoom);
  followFreshNotes(found.fresh);
  // 止まっている時は、つながりを聴けるよう変わった小節の1小節前へ動かす。捨てたら元の位置に戻る。
  // 待つ間に位置を動かしたり曲を直したりしていたら、作る人の位置を優先する。
  const first = Math.floor(model.grid.number(found.at+model.bar/32)), at = model.grid.at(first);
  const lead = model.grid.at(Math.max(1,first-1)), end = model.grid.at(first+1);
  const still = !codexJob || codexJob.tick0 === tick && codexJob.base === original;
  if (!playing && still && (tick < lead || tick >= end)) {
    review.back ??= tick;
    seek(lead,false);
    review.lead = tick;
  }
  const line = $("timeline"), left = at/model.bar*barWidth;
  if (left < line.scrollLeft || left > line.scrollLeft+line.clientWidth-trackWidth-barWidth)
    line.scrollLeft = Math.max(0,left-barWidth);
}
function returnTo([name,place]) {
  const i = model.tracks.findIndex(t => t.name === name);
  if (i >= 0) select(i,place,true);
}
// 小節を選んでいる間は、ほかの案のその小節だけを、聴いている案に入れられる。
function syncIdeaBars() {
  const range = repeatSelection.range();
  for (const cell of document.querySelectorAll("#aiRail .ideaCell")) {
    cell.querySelector(".ideaBars")?.remove();
    const card = cell.firstElementChild, option = review?.options?.[cell.dataset.option];
    if (!range || !option || card.disabled || card.getAttribute("aria-pressed") === "true") continue;
    const button = document.createElement("button"), [first,last] = range;
    button.className = "ideaBars";
    button.textContent = barSpan(first,last)+"だけ使う";
    const text = applyScoreLines(original,option.changes);
    // もうその案の音になっている小節には、入れる物が無い。
    button.disabled = !canRevert(model,text,first,last);
    button.onclick = () => {
      repeatSelection.commit(()=>({source:revertNotes(src,text,first,last) ?? restoreBars(src,text,first,last).source,first,last,
        message:barSpan(first,last)+"を「"+option.name+"」にしました"}),"restore");
    };
    cell.append(button);
  }
}
const optionTracks = new WeakMap();
function chooseReviewOption(index) {
  const option = review.options[index], range = repeatSelection.range();
  const active = option.active ?? option.changes.map(() => true);
  const edits = option.changes.filter((_, i) => active[i]);
  const next = edits.length
    ? compileChanges(original, edits, review.scope, review.protection).result : original;
  if (showA) compare(false);
  const job = codexJob?.parent && codexJob;
  if (job) job.switching = true;
  try {
    if (!update(next,true,!!review.codex)) throw Error("候補を開けません");
    if (review.codex && playing) start(null,true);
    if (job) job.moved = true;
  } finally {
    if (job) job.switching = false;
  }
  review.options[review.choice].active = review.active.slice();
  Object.assign(review, {choice:index,changes:option.changes,active:active.slice(),expected:next});
  persist();
  showProposed();
  // 選んだ小節は、案を替えて聴き比べる間もそのままにする。
  if (range && model.grid.at(range[1]) <= model.plan.end) repeatSelection.choose(range[0],range[1]);
  controlPanel();
}
function proposalSummary() {
  if (!review) return;
  const base = parse(original),
    candidate = parse(src);
  const display = $("changes");
  let heading = document.createElement("div");
  heading.className = "proposalHeader";
  const count = review.active.filter(Boolean).length;
  const name = review.options?.[review.choice]?.name;
  $("accept").textContent = src === original ? "変更なし" : src !== review.expected ? "直した案を採用" : (name ? "「"+name+"」" : "") +
    (count < review.active.length ? "選んだ"+count+"件を採用" : name ? "を採用" : "採用");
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
  const dialog = $("aiRail");
  if (review.options) {
    const menu = document.createElement("select");
    menu.id = "variant";
    review.options.forEach((opt, i) => menu.add(new Option(opt.name, i)));
    menu.selectedIndex = review.choice;
    // AIの案は、手で直した後も札を押すと届いた形に戻る。直した形にはCtrl+Zで戻れる。
    const edited = src !== review.expected;
    menu.disabled = edited && !review.codex;
    menu.onchange = () => {
      try {
        chooseReviewOption(menu.selectedIndex);
      } catch (e) {
        menu.selectedIndex = review.choice;
        notice(e.message);
      }
    };
    menu.hidden = true;
    const list = document.createElement("div");
    list.className = "ideas";
    if (review.prompt) {
      const request = document.createElement("span");
      request.textContent = review.prompt;
      list.append(request);
    }
    review.options.forEach((option, i) => {
      const selected = i === review.choice && !edited;
      const card = document.createElement("button");
      card.disabled = menu.disabled;
      card.setAttribute("aria-pressed", String(selected));
      const title = document.createElement("strong");
      title.textContent = (selected ? "✓ " : "") + option.name;
      const tracks = document.createElement("span");
      if (!optionTracks.has(option)) {
        const full = selected && src === review.expected && review.active.every(Boolean)
          ? candidate : compileChanges(original, option.changes, review.scope, review.protection).parsed;
        optionTracks.set(option, trackChanges(base, full));
      }
      tracks.textContent = optionTracks.get(option);
      const summary = optionSummary(option);
      card.append(title, summary || option.changes.length + "件の変更", tracks);
      card.onclick = () => {
        if (selected) return;
        menu.selectedIndex = i;
        menu.onchange();
        dialog.querySelector('.ideas button[aria-pressed="true"]')?.focus();
      };
      const cell = document.createElement("div");
      cell.className = "ideaCell";
      cell.dataset.option = i;
      cell.append(card);
      list.append(cell);
    });
    list.append(menu);
    $("aiContent").prepend(list);
    syncIdeaBars();
  }
  button("全画面", () => dialog.classList.toggle("reviewWide"));
  for (const flag of [true, false]) {
    let b = button(flag ? "すべて使う" : "すべて外す", () => {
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
      trackLabel(t) +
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
